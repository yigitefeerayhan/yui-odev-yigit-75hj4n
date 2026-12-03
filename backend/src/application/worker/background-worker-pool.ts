import crypto from 'crypto';
import { Logger } from 'pino';
import { IImportJobRepository } from '../../domain/repositories/interfaces';
import { CsvProcessorService } from '../services/csv-processor.service';

export class BackgroundWorkerPool {
  private running = false;
  private activeCount = 0;
  private pollTimer: NodeJS.Timeout | null = null;
  private readonly inFlightPromises = new Set<Promise<void>>();
  private readonly instancePrefix = `worker-${crypto.randomBytes(3).toString('hex')}`;

  constructor(
    private readonly jobRepo: IImportJobRepository,
    private readonly processor: CsvProcessorService,
    private readonly concurrency: number,
    private readonly pollIntervalMs: number,
    private readonly staleTimeoutMinutes: number,
    private readonly logger: Logger,
  ) {}

  async start(): Promise<void> {
    if (this.running) {
      return;
    }

    this.running = true;

    const recovered = await this.jobRepo.recoverStaleJobs(this.staleTimeoutMinutes);
    if (recovered > 0) {
      this.logger.warn({ recovered }, 'Recovered stale PROCESSING jobs on startup');
    }

    this.logger.info(
      { concurrency: this.concurrency, pollIntervalMs: this.pollIntervalMs },
      'Background worker pool started',
    );

    this.pollTimer = setInterval(() => {
      void this.dispatchAvailableSlots();
    }, this.pollIntervalMs);

    // Don't block test process exit unnecessarily if unref'd after stop
    this.pollTimer.unref?.();

    void this.dispatchAvailableSlots();
  }

  /**
   * Immediately triggers workers when a new CSV upload is enqueued.
   */
  notifyNewJob(): void {
    if (!this.running) {
      return;
    }
    void this.dispatchAvailableSlots();
  }

  async stop(): Promise<void> {
    if (!this.running) {
      return;
    }

    this.running = false;

    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    if (this.inFlightPromises.size > 0) {
      this.logger.info(
        { activeJobs: this.inFlightPromises.size },
        'Waiting for in-flight import jobs to finish before shutdown',
      );
      await Promise.allSettled(Array.from(this.inFlightPromises));
    }

    this.logger.info('Background worker pool stopped cleanly');
  }

  private async dispatchAvailableSlots(): Promise<void> {
    if (!this.running) {
      return;
    }

    while (this.running && this.activeCount < this.concurrency) {
      const slotId = `${this.instancePrefix}-${this.activeCount + 1}`;
      let claimedJob;

      try {
        claimedJob = await this.jobRepo.claimNextPendingJob(slotId);
      } catch (err) {
        this.logger.error({ err }, 'Failed to poll pending import jobs');
        return;
      }

      if (!claimedJob) {
        return;
      }

      this.activeCount += 1;

      const taskPromise = this.processor
        .processJob(claimedJob)
        .catch((err) => {
          this.logger.error({ err, jobId: claimedJob.id }, 'Unhandled worker execution error');
        })
        .finally(() => {
          this.activeCount -= 1;
          this.inFlightPromises.delete(taskPromise);
          if (this.running) {
            void this.dispatchAvailableSlots();
          }
        });

      this.inFlightPromises.add(taskPromise);
    }
  }
}

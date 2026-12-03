import {
  CreateImportJobInput,
  ImportJobSummary,
  toImportJobSummary,
} from '../../domain/entities/import-job';
import { NotFoundError } from '../../domain/errors/app-error';
import {
  ICustomerRepository,
  IImportErrorRepository,
  IImportJobRepository,
  ListCustomersFilter,
  ListErrorsFilter,
  ListJobsFilter,
} from '../../domain/repositories/interfaces';

export class ImportApplicationService {
  constructor(
    private readonly jobRepo: IImportJobRepository,
    private readonly customerRepo: ICustomerRepository,
    private readonly errorRepo: IImportErrorRepository,
  ) {}

  async createImportJob(input: CreateImportJobInput): Promise<ImportJobSummary> {
    const job = await this.jobRepo.create(input);
    return toImportJobSummary(job);
  }

  async getJobWithBreakdown(jobId: string) {
    const job = await this.jobRepo.findById(jobId);
    if (!job) {
      throw new NotFoundError(`İşlem bulunamadı: ${jobId}`, 'JOB_NOT_FOUND');
    }

    const errorBreakdown = await this.errorRepo.getErrorBreakdownByJob(jobId);

    return {
      ...toImportJobSummary(job),
      errorBreakdown,
    };
  }

  async ensureJobExists(jobId: string): Promise<ImportJobSummary> {
    const job = await this.jobRepo.findById(jobId);
    if (!job) {
      throw new NotFoundError(`İşlem bulunamadı: ${jobId}`, 'JOB_NOT_FOUND');
    }
    return toImportJobSummary(job);
  }

  async listJobs(filter: ListJobsFilter) {
    const result = await this.jobRepo.list(filter);
    return {
      ...result,
      items: result.items.map(toImportJobSummary),
    };
  }

  async listJobErrors(jobId: string, filter: ListErrorsFilter) {
    await this.ensureJobExists(jobId);
    return this.errorRepo.listByJob(jobId, filter);
  }

  async listCustomers(filter: ListCustomersFilter) {
    return this.customerRepo.list(filter);
  }

  async getDashboardStats() {
    return this.jobRepo.getDashboardStats();
  }
}

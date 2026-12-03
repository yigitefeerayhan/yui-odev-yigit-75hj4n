import fs from 'fs';
import { parse } from 'csv-parse';
import { Logger } from 'pino';
import { ValidatedCustomerRow } from '../../domain/entities/customer';
import { CreateImportErrorInput, ImportErrorType } from '../../domain/entities/import-error';
import { determineFinalJobStatus, ImportJob } from '../../domain/entities/import-job';
import {
  ICustomerRepository,
  IFileStorage,
  IImportErrorRepository,
  IImportJobRepository,
  ITransactionManager,
  TransactionContext,
} from '../../domain/repositories/interfaces';
import {
  CanonicalColumnKey,
  resolveCsvHeaderMapping,
  sanitizeRawCell,
  validateCustomerRow,
} from '../../domain/validators/customer-row-validator';

interface ChunkBuffer {
  validRows: ValidatedCustomerRow[];
  errors: CreateImportErrorInput[];
  seenCustomerIds: Set<string>;
  seenNationalIds: Set<string>;
  seenEmails: Set<string>;
  processedCount: number;
  validationErrorCount: number;
  inChunkDuplicateCount: number;
}

function createEmptyChunk(): ChunkBuffer {
  return {
    validRows: [],
    errors: [],
    seenCustomerIds: new Set<string>(),
    seenNationalIds: new Set<string>(),
    seenEmails: new Set<string>(),
    processedCount: 0,
    validationErrorCount: 0,
    inChunkDuplicateCount: 0,
  };
}

/**
 * Lightweight 64KB streaming pre-scan to detect CSV delimiter (',' vs ';' for Turkish Excel)
 * and estimate data row count so live progress percentage is visible during PROCESSING.
 */
async function inspectCsvFileMetadata(
  filePath: string,
): Promise<{ delimiter: ',' | ';'; estimatedDataRows: number }> {
  return new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
    let firstLine = '';
    let firstLineDone = false;
    let newlineCount = 0;
    let totalBytes = 0;
    let lastByte = 0;

    stream.on('data', (chunk: string | Buffer) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (buf.length === 0) return;

      totalBytes += buf.length;
      lastByte = buf[buf.length - 1];

      for (let i = 0; i < buf.length; i++) {
        if (buf[i] === 0x0a) {
          newlineCount += 1;
          if (!firstLineDone) {
            firstLine += buf.subarray(0, i).toString('utf8');
            firstLineDone = true;
          }
        }
      }

      if (!firstLineDone && firstLine.length < 2048) {
        firstLine += buf.toString('utf8', 0, Math.min(buf.length, 2048 - firstLine.length));
      }
    });

    stream.on('error', reject);
    stream.on('end', () => {
      const commaCount = (firstLine.match(/,/g) ?? []).length;
      const semicolonCount = (firstLine.match(/;/g) ?? []).length;
      const delimiter: ',' | ';' = semicolonCount > commaCount ? ';' : ',';

      const totalLines = totalBytes === 0 ? 0 : newlineCount + (lastByte === 0x0a ? 0 : 1);
      const estimatedDataRows = Math.max(0, totalLines - 1);

      resolve({ delimiter, estimatedDataRows });
    });
  });
}

export class CsvProcessorService {
  constructor(
    private readonly jobRepo: IImportJobRepository,
    private readonly customerRepo: ICustomerRepository,
    private readonly errorRepo: IImportErrorRepository,
    private readonly fileStorage: IFileStorage,
    private readonly chunkSize: number,
    private readonly logger: Logger,
    private readonly cleanupAfterProcess: boolean = true,
    private readonly transactionManager?: ITransactionManager,
  ) {}

  async processJob(job: ImportJob): Promise<void> {
    const filePath = this.fileStorage.getFullPath(job.storedFilename);
    const startTime = Date.now();

    this.logger.info(
      { jobId: job.id, filename: job.originalFilename, fileSizeBytes: job.fileSizeBytes },
      'Starting streaming CSV import processing',
    );

    let totalRows = 0;
    let totalSuccessful = 0;
    let totalFailed = 0;
    let totalDuplicates = 0;

    try {
      await fs.promises.access(filePath, fs.constants.R_OK);

      const { delimiter, estimatedDataRows } = await inspectCsvFileMetadata(filePath);
      if (estimatedDataRows > 0) {
        await this.jobRepo.setTotalRows(job.id, estimatedDataRows);
      }

      const readStream = fs.createReadStream(filePath, {
        encoding: 'utf8',
        highWaterMark: 64 * 1024, // 64KB bounded read buffer
      });

      const parser = readStream.pipe(
        parse({
          bom: true,
          delimiter,
          relax_column_count: true,
          relax_quotes: true,
          skip_empty_lines: true,
          trim: false,
        }),
      );

      let headerMapping: Map<number, CanonicalColumnKey> | null = null;
      let csvLineNumber = 0;
      let chunk = createEmptyChunk();

      for await (const rawRecord of parser) {
        csvLineNumber += 1;
        const columns = rawRecord as string[];

        if (headerMapping === null) {
          const { mapping, missingColumns } = resolveCsvHeaderMapping(columns);
          if (missingColumns.length > 0) {
            const msg = `Eksik CSV başlık sütunları: ${missingColumns.join(', ')}`;
            await this.jobRepo.markFailed(job.id, msg, 0);
            this.logger.warn({ jobId: job.id, missingColumns }, 'CSV header validation failed');
            return;
          }
          headerMapping = mapping;
          continue;
        }

        totalRows += 1;
        chunk.processedCount += 1;

        const mappedFields: Record<CanonicalColumnKey, string> = {
          customerId: '',
          firstName: '',
          lastName: '',
          nationalId: '',
          email: '',
          phone: '',
          birthDate: '',
          createdDate: '',
        };

        for (const [colIdx, canonicalKey] of headerMapping.entries()) {
          mappedFields[canonicalKey] = sanitizeRawCell(columns[colIdx]);
        }

        const validation = validateCustomerRow(csvLineNumber, mappedFields);
        if (!validation.valid) {
          chunk.validationErrorCount += 1;
          chunk.errors.push({
            jobId: job.id,
            rowNumber: csvLineNumber,
            errorType: ImportErrorType.VALIDATION,
            errorCode: validation.errorCode,
            errorMessage: validation.errors.join(' '),
            rawData: mappedFields,
          });
        } else {
          const row = validation.data;
          const inChunkReasons: string[] = [];

          if (chunk.seenCustomerIds.has(row.customerId)) {
            inChunkReasons.push('Customer ID');
          }
          if (chunk.seenNationalIds.has(row.nationalId)) {
            inChunkReasons.push('T.C. Kimlik Numarası');
          }
          if (chunk.seenEmails.has(row.email)) {
            inChunkReasons.push('E-posta');
          }

          if (inChunkReasons.length > 0) {
            chunk.inChunkDuplicateCount += 1;
            chunk.errors.push({
              jobId: job.id,
              rowNumber: row.rowNumber,
              errorType: ImportErrorType.DUPLICATE,
              errorCode: 'DUPLICATE_IN_FILE',
              errorMessage: `Dosya içinde mükerrer kayıt tespit edildi (${inChunkReasons.join(', ')}).`,
              rawData: row.rawData,
            });
          } else {
            chunk.seenCustomerIds.add(row.customerId);
            chunk.seenNationalIds.add(row.nationalId);
            chunk.seenEmails.add(row.email);
            chunk.validRows.push(row);
          }
        }

        if (chunk.processedCount >= this.chunkSize) {
          const result = await this.flushChunk(job.id, chunk);
          totalSuccessful += result.successful;
          totalFailed += result.failed;
          totalDuplicates += result.duplicates;
          chunk = createEmptyChunk();
        }
      }

      if (headerMapping === null) {
        await this.jobRepo.markFailed(job.id, 'CSV dosyası boş veya başlık satırı içermiyor.', 0);
        return;
      }

      if (chunk.processedCount > 0) {
        const result = await this.flushChunk(job.id, chunk);
        totalSuccessful += result.successful;
        totalFailed += result.failed;
        totalDuplicates += result.duplicates;
      }

      if (totalRows === 0) {
        await this.jobRepo.markFailed(
          job.id,
          'CSV dosyasında işlenecek müşteri kaydı bulunamadı.',
          0,
        );
        return;
      }

      const finalStatus = determineFinalJobStatus(
        totalRows,
        totalSuccessful,
        totalFailed,
        totalDuplicates,
      );

      const summaryMessage =
        finalStatus === 'FAILED'
          ? 'Hiçbir kayıt geçerli/benzersiz olmadığı için aktarım başarısız tamamlandı.'
          : null;

      await this.jobRepo.markCompleted(job.id, finalStatus, totalRows, summaryMessage);

      this.logger.info(
        {
          jobId: job.id,
          status: finalStatus,
          delimiter,
          totalRows,
          totalSuccessful,
          totalFailed,
          totalDuplicates,
          durationMs: Date.now() - startTime,
          heapUsedMb: Math.round(process.memoryUsage().heapUsed / (1024 * 1024)),
        },
        'Completed CSV import processing',
      );
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Bilinmeyen işleme hatası';
      this.logger.error({ err, jobId: job.id }, 'CSV import processing failed unexpectedly');
      await this.jobRepo.markFailed(job.id, `Dosya işleme hatası: ${errorMessage}`, totalRows);
    } finally {
      if (this.cleanupAfterProcess) {
        try {
          await this.fileStorage.deleteFile(job.storedFilename);
        } catch (cleanupErr) {
          this.logger.warn(
            { err: cleanupErr, jobId: job.id, storedFilename: job.storedFilename },
            'Failed to clean up temporary CSV file',
          );
        }
      }
    }
  }

  private async flushChunk(
    jobId: string,
    chunk: ChunkBuffer,
  ): Promise<{ successful: number; failed: number; duplicates: number }> {
    const executeFlush = async (tx?: TransactionContext) => {
      let insertedCount = 0;
      let dbDuplicateCount = 0;
      const errorsToPersist: CreateImportErrorInput[] = [...chunk.errors];

      if (chunk.validRows.length > 0) {
        const { insertedCustomerIds } = await this.customerRepo.bulkInsertIgnoreConflicts(
          jobId,
          chunk.validRows,
          tx,
        );

        insertedCount = insertedCustomerIds.size;

        if (insertedCount < chunk.validRows.length) {
          const rejectedRows = chunk.validRows.filter(
            (row) => !insertedCustomerIds.has(row.customerId),
          );
          dbDuplicateCount = rejectedRows.length;

          const existingConflicts = await this.customerRepo.findConflictsForKeys(
            rejectedRows.map((r) => r.customerId),
            rejectedRows.map((r) => r.nationalId),
            rejectedRows.map((r) => r.email),
            tx,
          );

          const existingCustomerIds = new Set(existingConflicts.map((c) => c.customerId));
          const existingNationalIds = new Set(existingConflicts.map((c) => c.nationalId));
          const existingEmails = new Set(existingConflicts.map((c) => c.email));

          for (const rejected of rejectedRows) {
            const matchedFields: string[] = [];
            if (existingCustomerIds.has(rejected.customerId)) {
              matchedFields.push('Customer ID');
            }
            if (existingNationalIds.has(rejected.nationalId)) {
              matchedFields.push('T.C. Kimlik Numarası');
            }
            if (existingEmails.has(rejected.email)) {
              matchedFields.push('E-posta');
            }

            const detail =
              matchedFields.length > 0
                ? `Sistemde zaten mevcut (${matchedFields.join(', ')}).`
                : 'Eşzamanlı veya önceki bir kayıtla benzersizlik çakışması oluştu.';

            errorsToPersist.push({
              jobId,
              rowNumber: rejected.rowNumber,
              errorType: ImportErrorType.DUPLICATE,
              errorCode: 'DUPLICATE_IN_DATABASE',
              errorMessage: `Mükerrer müşteri kaydı: ${detail}`,
              rawData: rejected.rawData,
            });
          }
        }
      }

      if (errorsToPersist.length > 0) {
        await this.errorRepo.bulkInsert(errorsToPersist, tx);
      }

      const totalDuplicatesInChunk = chunk.inChunkDuplicateCount + dbDuplicateCount;

      await this.jobRepo.updateProgress(
        jobId,
        {
          processedDelta: chunk.processedCount,
          successfulDelta: insertedCount,
          failedDelta: chunk.validationErrorCount,
          duplicateDelta: totalDuplicatesInChunk,
        },
        tx,
      );

      return {
        successful: insertedCount,
        failed: chunk.validationErrorCount,
        duplicates: totalDuplicatesInChunk,
      };
    };

    if (this.transactionManager) {
      return this.transactionManager.runInTransaction((tx) => executeFlush(tx));
    }

    return executeFlush();
  }
}

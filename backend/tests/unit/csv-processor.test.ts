import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CsvProcessorService } from '../../src/application/services/csv-processor.service';
import { CreateImportErrorInput } from '../../src/domain/entities/import-error';
import { ImportJob, ImportJobStatus } from '../../src/domain/entities/import-job';
import {
  ICustomerRepository,
  IImportErrorRepository,
  IImportJobRepository,
} from '../../src/domain/repositories/interfaces';
import { generateValidTckn } from '../../src/domain/validators/tckn-validator';
import { LocalDiskFileStorage } from '../../src/infrastructure/storage/local-file-storage';

describe('CsvProcessorService (Unit)', () => {
  let tempDir: string;
  let storage: LocalDiskFileStorage;
  const logger = pino({ level: 'silent' });

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'yui-csv-test-'));
    storage = new LocalDiskFileStorage(tempDir);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('streams chunks, detects in-file & DB duplicates, logs validation errors, and marks PARTIALLY_COMPLETED', async () => {
    const tckn1 = generateValidTckn(111_222_333);
    const tckn2 = generateValidTckn(222_333_444);
    const tckn3 = generateValidTckn(333_444_555);

    const csvContent = [
      'Customer ID,First Name,Last Name,National ID,Email,Phone,Birth Date,Created Date',
      `C-1,Ali,Yılmaz,${tckn1},ali@test.com,+905321112233,1990-01-15,2024-05-01T10:00:00Z`,
      `C-1,Ali,Yılmaz,${tckn1},ali@test.com,+905321112233,1990-01-15,2024-05-01T10:00:00Z`, // in-chunk dup
      `C-2,Veli,Kaya,12345678901,veli@test.com,+905321112244,1991-02-20,2024-05-01T10:00:00Z`, // invalid TCKN
      `C-3,Zeynep,Demir,${tckn2},zeynep@test.com,+905321112255,1992-03-10,2024-05-01T10:00:00Z`, // valid
      `C-4,Ayşe,Arslan,${tckn3},ayse@test.com,+905321112266,1993-04-12,2024-05-01T10:00:00Z`, // simulated DB conflict
    ].join('\n');

    await fs.writeFile(path.join(tempDir, 'job-1.csv'), csvContent, 'utf8');

    const recordedErrors: CreateImportErrorInput[] = [];
    const jobRepo: IImportJobRepository = {
      create: vi.fn(),
      findById: vi.fn(),
      list: vi.fn(),
      claimNextPendingJob: vi.fn(),
      recoverStaleJobs: vi.fn(),
      setTotalRows: vi.fn().mockResolvedValue(undefined),
      updateProgress: vi.fn().mockResolvedValue(undefined),
      markCompleted: vi.fn().mockResolvedValue(undefined),
      markFailed: vi.fn().mockResolvedValue(undefined),
      getDashboardStats: vi.fn(),
    };

    const customerRepo: ICustomerRepository = {
      bulkInsertIgnoreConflicts: vi.fn().mockImplementation(async (_jobId, rows) => {
        const inserted = new Set<string>();
        for (const r of rows) {
          if (r.customerId !== 'C-4') {
            inserted.add(r.customerId);
          }
        }
        return { insertedCustomerIds: inserted };
      }),
      findConflictsForKeys: vi.fn().mockResolvedValue([
        { customerId: 'C-4', nationalId: tckn3, email: 'ayse@test.com' },
      ]),
      list: vi.fn(),
    };

    const errorRepo: IImportErrorRepository = {
      bulkInsert: vi.fn().mockImplementation(async (errs: CreateImportErrorInput[]) => {
        recordedErrors.push(...errs);
      }),
      listByJob: vi.fn(),
      fetchBatchAfterId: vi.fn(),
      getErrorBreakdownByJob: vi.fn(),
    };

    const processor = new CsvProcessorService(
      jobRepo,
      customerRepo,
      errorRepo,
      storage,
      3, // small chunk size to test multi-chunk streaming
      logger,
      true,
    );

    const job: ImportJob = {
      id: '00000000-0000-0000-0000-000000000001',
      originalFilename: 'test.csv',
      storedFilename: 'job-1.csv',
      fileSizeBytes: Buffer.byteLength(csvContent),
      mimeType: 'text/csv',
      status: ImportJobStatus.PROCESSING,
      totalRows: 0,
      processedRows: 0,
      successfulRows: 0,
      failedRows: 0,
      duplicateRows: 0,
      errorSummary: null,
      workerId: 'w-1',
      heartbeatAt: new Date(),
      uploadedAt: new Date(),
      startedAt: new Date(),
      completedAt: null,
      updatedAt: new Date(),
    };

    await processor.processJob(job);

    expect(jobRepo.markCompleted).toHaveBeenCalledWith(
      job.id,
      ImportJobStatus.PARTIALLY_COMPLETED,
      5,
      null,
    );
    expect(recordedErrors).toHaveLength(3);
    expect(recordedErrors.map((e) => e.rowNumber)).toEqual([3, 4, 6]);
    expect(recordedErrors.map((e) => e.errorCode)).toEqual([
      'DUPLICATE_IN_FILE',
      'INVALID_NATIONAL_ID',
      'DUPLICATE_IN_DATABASE',
    ]);
  });

  it('marks job FAILED when required CSV headers are missing', async () => {
    await fs.writeFile(path.join(tempDir, 'bad-header.csv'), 'Customer ID,First Name\nC1,Ali\n', 'utf8');

    const jobRepo: IImportJobRepository = {
      create: vi.fn(),
      findById: vi.fn(),
      list: vi.fn(),
      claimNextPendingJob: vi.fn(),
      recoverStaleJobs: vi.fn(),
      setTotalRows: vi.fn().mockResolvedValue(undefined),
      updateProgress: vi.fn(),
      markCompleted: vi.fn(),
      markFailed: vi.fn().mockResolvedValue(undefined),
      getDashboardStats: vi.fn(),
    };

    const processor = new CsvProcessorService(
      jobRepo,
      { bulkInsertIgnoreConflicts: vi.fn(), findConflictsForKeys: vi.fn(), list: vi.fn() },
      { bulkInsert: vi.fn(), listByJob: vi.fn(), fetchBatchAfterId: vi.fn(), getErrorBreakdownByJob: vi.fn() },
      storage,
      100,
      logger,
      true,
    );

    const job: ImportJob = {
      id: '00000000-0000-0000-0000-000000000002',
      originalFilename: 'bad-header.csv',
      storedFilename: 'bad-header.csv',
      fileSizeBytes: 30,
      mimeType: 'text/csv',
      status: ImportJobStatus.PROCESSING,
      totalRows: 0,
      processedRows: 0,
      successfulRows: 0,
      failedRows: 0,
      duplicateRows: 0,
      errorSummary: null,
      workerId: 'w-1',
      heartbeatAt: new Date(),
      uploadedAt: new Date(),
      startedAt: new Date(),
      completedAt: null,
      updatedAt: new Date(),
    };

    await processor.processJob(job);

    expect(jobRepo.markFailed).toHaveBeenCalledTimes(1);
    expect(jobRepo.markCompleted).not.toHaveBeenCalled();
  });

  it('auto-detects semicolon delimiter (Turkish Excel CSV) and estimates total rows upfront', async () => {
    const tckn1 = generateValidTckn(444_555_666);
    const csvContent = [
      'Customer ID;First Name;Last Name;National ID;Email;Phone;Birth Date;Created Date',
      `SC-1;Murat;Öztürk;${tckn1};murat@test.com;05351112233;1989-08-14;2024-06-10T09:00:00Z`,
    ].join('\n');

    await fs.writeFile(path.join(tempDir, 'semi.csv'), csvContent, 'utf8');

    const jobRepo: IImportJobRepository = {
      create: vi.fn(),
      findById: vi.fn(),
      list: vi.fn(),
      claimNextPendingJob: vi.fn(),
      recoverStaleJobs: vi.fn(),
      setTotalRows: vi.fn().mockResolvedValue(undefined),
      updateProgress: vi.fn().mockResolvedValue(undefined),
      markCompleted: vi.fn().mockResolvedValue(undefined),
      markFailed: vi.fn().mockResolvedValue(undefined),
      getDashboardStats: vi.fn(),
    };

    const customerRepo: ICustomerRepository = {
      bulkInsertIgnoreConflicts: vi.fn().mockResolvedValue({
        insertedCustomerIds: new Set(['SC-1']),
      }),
      findConflictsForKeys: vi.fn(),
      list: vi.fn(),
    };

    const errorRepo: IImportErrorRepository = {
      bulkInsert: vi.fn(),
      listByJob: vi.fn(),
      fetchBatchAfterId: vi.fn(),
      getErrorBreakdownByJob: vi.fn(),
    };

    const processor = new CsvProcessorService(
      jobRepo,
      customerRepo,
      errorRepo,
      storage,
      100,
      logger,
      true,
    );

    const job: ImportJob = {
      id: '00000000-0000-0000-0000-000000000003',
      originalFilename: 'semi.csv',
      storedFilename: 'semi.csv',
      fileSizeBytes: Buffer.byteLength(csvContent),
      mimeType: 'text/csv',
      status: ImportJobStatus.PROCESSING,
      totalRows: 0,
      processedRows: 0,
      successfulRows: 0,
      failedRows: 0,
      duplicateRows: 0,
      errorSummary: null,
      workerId: 'w-1',
      heartbeatAt: new Date(),
      uploadedAt: new Date(),
      startedAt: new Date(),
      completedAt: null,
      updatedAt: new Date(),
    };

    await processor.processJob(job);

    expect(jobRepo.setTotalRows).toHaveBeenCalledWith(job.id, 1);
    expect(jobRepo.markCompleted).toHaveBeenCalledWith(job.id, ImportJobStatus.COMPLETED, 1, null);
  });
});

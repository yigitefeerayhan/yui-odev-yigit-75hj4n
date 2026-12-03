import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { Pool } from 'pg';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CsvProcessorService } from '../../src/application/services/csv-processor.service';
import { ImportApplicationService } from '../../src/application/services/import-application.service';
import { BackgroundWorkerPool } from '../../src/application/worker/background-worker-pool';
import { loadEnv } from '../../src/config/env';
import { Customer, ValidatedCustomerRow } from '../../src/domain/entities/customer';
import {
  CreateImportErrorInput,
  ImportErrorRecord,
  ImportErrorTypeValue,
} from '../../src/domain/entities/import-error';
import {
  CreateImportJobInput,
  ImportJob,
  ImportJobStatus,
  ImportJobStatusType,
  JobProgressDelta,
} from '../../src/domain/entities/import-job';
import {
  BulkInsertResult,
  ExistingCustomerConflict,
  ICustomerRepository,
  IImportErrorRepository,
  IImportJobRepository,
  ListCustomersFilter,
  ListErrorsFilter,
  ListJobsFilter,
  PaginatedResult,
} from '../../src/domain/repositories/interfaces';
import { generateValidTckn } from '../../src/domain/validators/tckn-validator';
import { LocalDiskFileStorage } from '../../src/infrastructure/storage/local-file-storage';
import { CustomerController } from '../../src/presentation/controllers/customer.controller';
import { ImportController } from '../../src/presentation/controllers/import.controller';
import { createApiKeyAuthMiddleware } from '../../src/presentation/middlewares/auth.middleware';
import { correlationIdMiddleware } from '../../src/presentation/middlewares/correlation-id.middleware';
import { createErrorHandler } from '../../src/presentation/middlewares/error-handler.middleware';
import { createApiRoutes } from '../../src/presentation/routes/api.routes';
import express, { Express } from 'express';

class InMemoryStore implements IImportJobRepository, ICustomerRepository, IImportErrorRepository {
  jobs = new Map<string, ImportJob>();
  customers: Customer[] = [];
  errors: ImportErrorRecord[] = [];
  private customerSeq = 1;
  private errorSeq = 1;

  reset() {
    this.jobs.clear();
    this.customers = [];
    this.errors = [];
    this.customerSeq = 1;
    this.errorSeq = 1;
  }

  async create(input: CreateImportJobInput): Promise<ImportJob> {
    const now = new Date();
    const job: ImportJob = {
      ...input,
      status: ImportJobStatus.PENDING,
      totalRows: 0,
      processedRows: 0,
      successfulRows: 0,
      failedRows: 0,
      duplicateRows: 0,
      errorSummary: null,
      workerId: null,
      heartbeatAt: null,
      uploadedAt: now,
      startedAt: null,
      completedAt: null,
      updatedAt: now,
    };
    this.jobs.set(job.id, job);
    return job;
  }

  async findById(id: string): Promise<ImportJob | null> {
    return this.jobs.get(id) ?? null;
  }

  async list(filter: ListJobsFilter): Promise<PaginatedResult<ImportJob>> {
    let items = Array.from(this.jobs.values()).sort(
      (a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime(),
    );
    if (filter.status) items = items.filter((j) => j.status === filter.status);
    if (filter.search) {
      const q = filter.search.toLowerCase();
      items = items.filter((j) => j.originalFilename.toLowerCase().includes(q) || j.id.includes(q));
    }
    const total = items.length;
    const start = (filter.page - 1) * filter.limit;
    return {
      items: items.slice(start, start + filter.limit),
      total,
      page: filter.page,
      limit: filter.limit,
      totalPages: Math.max(1, Math.ceil(total / filter.limit)),
    };
  }

  async claimNextPendingJob(workerId: string): Promise<ImportJob | null> {
    const pending = Array.from(this.jobs.values())
      .filter((j) => j.status === ImportJobStatus.PENDING)
      .sort((a, b) => a.uploadedAt.getTime() - b.uploadedAt.getTime())[0];
    if (!pending) return null;
    pending.status = ImportJobStatus.PROCESSING;
    pending.workerId = workerId;
    pending.startedAt = new Date();
    pending.heartbeatAt = new Date();
    return pending;
  }

  async recoverStaleJobs(): Promise<number> {
    return 0;
  }

  async setTotalRows(jobId: string, totalRows: number): Promise<void> {
    const job = this.jobs.get(jobId);
    if (job) job.totalRows = totalRows;
  }

  async updateProgress(jobId: string, delta: JobProgressDelta): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job) return;
    job.processedRows += delta.processedDelta;
    job.successfulRows += delta.successfulDelta;
    job.failedRows += delta.failedDelta;
    job.duplicateRows += delta.duplicateDelta;
    job.heartbeatAt = new Date();
  }

  async markCompleted(
    jobId: string,
    status: ImportJobStatusType,
    totalRows: number,
    errorSummary: string | null = null,
  ): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job) return;
    job.status = status;
    job.totalRows = totalRows;
    job.errorSummary = errorSummary;
    job.completedAt = new Date();
  }

  async markFailed(jobId: string, errorSummary: string, totalRows?: number): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job) return;
    job.status = ImportJobStatus.FAILED;
    job.errorSummary = errorSummary;
    if (totalRows !== undefined) job.totalRows = totalRows;
    job.completedAt = new Date();
  }

  async getDashboardStats() {
    const allJobs = Array.from(this.jobs.values());
    return {
      totalJobs: allJobs.length,
      activeJobs: allJobs.filter((j) => j.status === 'PENDING' || j.status === 'PROCESSING').length,
      totalCustomers: this.customers.length,
      totalErrors: this.errors.length,
    };
  }

  async bulkInsertIgnoreConflicts(
    jobId: string,
    rows: ValidatedCustomerRow[],
  ): Promise<BulkInsertResult> {
    const insertedCustomerIds = new Set<string>();
    for (const r of rows) {
      const conflict = this.customers.some(
        (c) =>
          c.customerId === r.customerId ||
          c.nationalId === r.nationalId ||
          c.email === r.email,
      );
      if (!conflict) {
        this.customers.push({
          id: this.customerSeq++,
          customerId: r.customerId,
          firstName: r.firstName,
          lastName: r.lastName,
          nationalId: r.nationalId,
          email: r.email,
          phone: r.phone,
          birthDate: r.birthDate,
          createdDate: new Date(r.createdDate),
          sourceJobId: jobId,
          importedAt: new Date(),
        });
        insertedCustomerIds.add(r.customerId);
      }
    }
    return { insertedCustomerIds };
  }

  async findConflictsForKeys(
    customerIds: string[],
    nationalIds: string[],
    emails: string[],
  ): Promise<ExistingCustomerConflict[]> {
    const cidSet = new Set(customerIds);
    const nidSet = new Set(nationalIds);
    const emailSet = new Set(emails);
    return this.customers
      .filter((c) => cidSet.has(c.customerId) || nidSet.has(c.nationalId) || emailSet.has(c.email))
      .map((c) => ({ customerId: c.customerId, nationalId: c.nationalId, email: c.email }));
  }

  async listCustomersByFilter(filter: ListCustomersFilter): Promise<PaginatedResult<Customer>> {
    let items = [...this.customers];
    if (filter.jobId) items = items.filter((c) => c.sourceJobId === filter.jobId);
    if (filter.search) {
      const q = filter.search.toLowerCase();
      items = items.filter(
        (c) =>
          c.customerId.toLowerCase().includes(q) ||
          c.firstName.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q),
      );
    }
    const total = items.length;
    const start = (filter.page - 1) * filter.limit;
    return {
      items: items.slice(start, start + filter.limit),
      total,
      page: filter.page,
      limit: filter.limit,
      totalPages: Math.max(1, Math.ceil(total / filter.limit)),
    };
  }

  async bulkInsert(errors: CreateImportErrorInput[]): Promise<void> {
    for (const e of errors) {
      this.errors.push({
        id: this.errorSeq++,
        ...e,
        createdAt: new Date(),
      });
    }
  }

  async listByJob(jobId: string, filter: ListErrorsFilter): Promise<PaginatedResult<ImportErrorRecord>> {
    let items = this.errors.filter((e) => e.jobId === jobId);
    if (filter.errorType) items = items.filter((e) => e.errorType === filter.errorType);
    const total = items.length;
    const start = (filter.page - 1) * filter.limit;
    return {
      items: items.slice(start, start + filter.limit),
      total,
      page: filter.page,
      limit: filter.limit,
      totalPages: Math.max(1, Math.ceil(total / filter.limit)),
    };
  }

  async fetchBatchAfterId(
    jobId: string,
    lastId: number,
    batchSize: number,
    errorType?: ImportErrorTypeValue,
  ): Promise<ImportErrorRecord[]> {
    return this.errors
      .filter((e) => e.jobId === jobId && e.id > lastId && (!errorType || e.errorType === errorType))
      .slice(0, batchSize);
  }

  async getErrorBreakdownByJob(jobId: string) {
    const counts = new Map<string, { errorType: string; errorCode: string; count: number }>();
    for (const e of this.errors) {
      if (e.jobId !== jobId) continue;
      const key = `${e.errorType}:${e.errorCode}`;
      const existing = counts.get(key);
      if (existing) existing.count += 1;
      else counts.set(key, { errorType: e.errorType, errorCode: e.errorCode, count: 1 });
    }
    return Array.from(counts.values());
  }
}

describe('HTTP REST API & Worker Flow (In-Memory E2E)', () => {
  const API_KEY = 'http-test-api-key';
  let app: Express;
  let workerPool: BackgroundWorkerPool;
  let store: InMemoryStore;
  let tempDir: string;

  beforeAll(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'yui-http-test-'));
    store = new InMemoryStore();
    const logger = pino({ level: 'silent' });
    const storage = new LocalDiskFileStorage(tempDir);
    const env = loadEnv({ NODE_ENV: 'test', API_KEY, MAX_FILE_SIZE_MB: 1 });

    // Adapter for overloaded list method between IImportJobRepository and ICustomerRepository
    const customerRepoAdapter: ICustomerRepository = {
      bulkInsertIgnoreConflicts: store.bulkInsertIgnoreConflicts.bind(store),
      findConflictsForKeys: store.findConflictsForKeys.bind(store),
      list: store.listCustomersByFilter.bind(store),
    };

    const processor = new CsvProcessorService(
      store,
      customerRepoAdapter,
      store,
      storage,
      50,
      logger,
      true,
    );
    workerPool = new BackgroundWorkerPool(store, processor, 2, 50, 15, logger);
    await workerPool.start();

    const service = new ImportApplicationService(store, customerRepoAdapter, store);
    const importController = new ImportController(
      service,
      store,
      storage,
      workerPool,
      env.MAX_FILE_SIZE_MB,
    );
    const customerController = new CustomerController(service);

    const fakePool = { query: async () => ({ rows: [{ '?column?': 1 }] }) } as unknown as Pool;

    app = express();
    app.use(correlationIdMiddleware);
    app.use(express.json());
    app.use(
      '/api/v1',
      createApiRoutes(fakePool, importController, customerController, createApiKeyAuthMiddleware(API_KEY)),
    );
    app.use(createErrorHandler(logger));
  });

  beforeEach(() => {
    store.reset();
  });

  afterAll(async () => {
    await workerPool.stop();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('returns 200 on public /health without API key', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.headers['x-correlation-id']).toBeTruthy();
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await request(app).get('/api/v1/imports');
    expect(res.status).toBe(401);
  });

  it('rejects empty CSV files with 400 and non-CSV files with 415', async () => {
    const emptyRes = await request(app)
      .post('/api/v1/imports')
      .set('X-API-Key', API_KEY)
      .attach('file', Buffer.from(''), { filename: 'empty.csv', contentType: 'text/csv' });
    expect(emptyRes.status).toBe(400);

    const wrongTypeRes = await request(app)
      .post('/api/v1/imports')
      .set('X-API-Key', API_KEY)
      .attach('file', Buffer.from('hello'), { filename: 'notes.txt', contentType: 'text/plain' });
    expect(wrongTypeRes.status).toBe(415);

    const oversizedBuffer = Buffer.alloc(1024 * 1024 + 512, 'a');
    const tooLargeRes = await request(app)
      .post('/api/v1/imports')
      .set('X-API-Key', API_KEY)
      .attach('file', oversizedBuffer, { filename: 'huge.csv', contentType: 'text/csv' });
    expect(tooLargeRes.status).toBe(413);
    expect(tooLargeRes.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('uploads CSV, processes asynchronously, exposes stats, errors, CSV export, and customers', async () => {
    const t1 = generateValidTckn(700_000_001);
    const t2 = generateValidTckn(700_000_002);

    const csv = [
      'Customer ID,First Name,Last Name,National ID,Email,Phone,Birth Date,Created Date',
      `H-1,Deniz,Kara,${t1},deniz@test.com,05331234567,1992-07-07,2024-04-01T10:00:00Z`,
      `H-2,Ece,Şahin,${t2},ece@test.com,+905339876543,1994-11-12,2024-04-02T10:00:00Z`,
      `H-3,Bozuk,Kayıt,12345678901,invalid-mail,123,1999-02-31,2024-04-03T10:00:00Z`,
    ].join('\n');

    const upload = await request(app)
      .post('/api/v1/imports')
      .set('X-API-Key', API_KEY)
      .attach('file', Buffer.from(csv, 'utf8'), { filename: 'customers.csv', contentType: 'text/csv' });

    expect(upload.status).toBe(202);
    const jobId = upload.body.data.id as string;

    // Poll until background worker completes
    let finalStatus = '';
    for (let i = 0; i < 40; i++) {
      const detail = await request(app)
        .get(`/api/v1/imports/${jobId}`)
        .set('X-API-Key', API_KEY);
      finalStatus = detail.body.data.status;
      if (finalStatus !== 'PENDING' && finalStatus !== 'PROCESSING') {
        expect(detail.body.data.successfulRows).toBe(2);
        expect(detail.body.data.failedRows).toBe(1);
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }

    expect(finalStatus).toBe('PARTIALLY_COMPLETED');

    const statsRes = await request(app).get('/api/v1/imports/stats').set('X-API-Key', API_KEY);
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.data.totalCustomers).toBe(2);
    expect(statsRes.body.data.totalErrors).toBe(1);

    const exportRes = await request(app)
      .get(`/api/v1/imports/${jobId}/errors/export`)
      .set('X-API-Key', API_KEY);
    expect(exportRes.status).toBe(200);
    expect(exportRes.text).toContain('MULTIPLE_VALIDATION_ERRORS');

    const customersRes = await request(app)
      .get('/api/v1/customers?search=Deniz')
      .set('X-API-Key', API_KEY);
    expect(customersRes.status).toBe(200);
    expect(customersRes.body.data.total).toBe(1);
  });
});

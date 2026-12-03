import { Customer, ValidatedCustomerRow } from '../entities/customer';
import {
  CreateImportErrorInput,
  ImportErrorRecord,
  ImportErrorTypeValue,
} from '../entities/import-error';
import {
  CreateImportJobInput,
  ImportJob,
  ImportJobStatusType,
  JobProgressDelta,
} from '../entities/import-job';

export interface PaginationParams {
  page: number;
  limit: number;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ListJobsFilter extends PaginationParams {
  status?: ImportJobStatusType;
  search?: string;
}

export interface ListErrorsFilter extends PaginationParams {
  errorType?: ImportErrorTypeValue;
}

export interface ListCustomersFilter extends PaginationParams {
  jobId?: string;
  search?: string;
}

export interface ExistingCustomerConflict {
  customerId: string;
  nationalId: string;
  email: string;
}

export interface BulkInsertResult {
  insertedCustomerIds: Set<string>;
}

export interface IImportJobRepository {
  create(input: CreateImportJobInput): Promise<ImportJob>;
  findById(id: string): Promise<ImportJob | null>;
  list(filter: ListJobsFilter): Promise<PaginatedResult<ImportJob>>;
  claimNextPendingJob(workerId: string): Promise<ImportJob | null>;
  recoverStaleJobs(timeoutMinutes: number): Promise<number>;
  updateProgress(jobId: string, delta: JobProgressDelta): Promise<void>;
  markCompleted(
    jobId: string,
    status: ImportJobStatusType,
    totalRows: number,
    errorSummary?: string | null,
  ): Promise<void>;
  markFailed(jobId: string, errorSummary: string, totalRows?: number): Promise<void>;
  getDashboardStats(): Promise<{
    totalJobs: number;
    activeJobs: number;
    totalCustomers: number;
    totalErrors: number;
  }>;
}

export interface ICustomerRepository {
  bulkInsertIgnoreConflicts(
    jobId: string,
    rows: ValidatedCustomerRow[],
  ): Promise<BulkInsertResult>;
  findConflictsForKeys(
    customerIds: string[],
    nationalIds: string[],
    emails: string[],
  ): Promise<ExistingCustomerConflict[]>;
  list(filter: ListCustomersFilter): Promise<PaginatedResult<Customer>>;
}

export interface IImportErrorRepository {
  bulkInsert(errors: CreateImportErrorInput[]): Promise<void>;
  listByJob(jobId: string, filter: ListErrorsFilter): Promise<PaginatedResult<ImportErrorRecord>>;
  fetchBatchAfterId(
    jobId: string,
    lastId: number,
    batchSize: number,
    errorType?: ImportErrorTypeValue,
  ): Promise<ImportErrorRecord[]>;
  getErrorBreakdownByJob(jobId: string): Promise<Array<{ errorType: string; errorCode: string; count: number }>>;
}

export interface IFileStorage {
  ensureDirectory(): Promise<void>;
  getFullPath(storedFilename: string): string;
  deleteFile(storedFilename: string): Promise<void>;
}

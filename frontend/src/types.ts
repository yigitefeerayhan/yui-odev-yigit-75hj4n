export type ImportJobStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'FAILED'
  | 'PARTIALLY_COMPLETED';

export type ImportErrorType = 'VALIDATION' | 'DUPLICATE' | 'SYSTEM';

export interface ImportJobSummary {
  id: string;
  originalFilename: string;
  fileSizeBytes: number;
  status: ImportJobStatus;
  totalRows: number;
  processedRows: number;
  successfulRows: number;
  failedRows: number;
  duplicateRows: number;
  progressPercent: number;
  successRatePercent: number;
  durationMs: number | null;
  errorSummary: string | null;
  uploadedAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface ImportJobDetail extends ImportJobSummary {
  errorBreakdown: Array<{
    errorType: string;
    errorCode: string;
    count: number;
  }>;
}

export interface ImportErrorRecord {
  id: number;
  jobId: string;
  rowNumber: number;
  errorType: ImportErrorType;
  errorCode: string;
  errorMessage: string;
  rawData: Record<string, string> | null;
  createdAt: string;
}

export interface CustomerRecord {
  id: number;
  customerId: string;
  firstName: string;
  lastName: string;
  nationalId: string;
  email: string;
  phone: string;
  birthDate: string;
  createdDate: string;
  sourceJobId: string;
  importedAt: string;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface DashboardStats {
  totalJobs: number;
  activeJobs: number;
  totalCustomers: number;
  totalErrors: number;
}

export interface HealthResponse {
  status: string;
  database: string;
  uptimeSeconds?: number;
  memoryMb?: { rss: number; heapUsed: number };
}

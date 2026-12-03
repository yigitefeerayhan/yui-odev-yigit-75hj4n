export const ImportJobStatus = {
  PENDING: 'PENDING',
  PROCESSING: 'PROCESSING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  PARTIALLY_COMPLETED: 'PARTIALLY_COMPLETED',
} as const;

export type ImportJobStatusType = (typeof ImportJobStatus)[keyof typeof ImportJobStatus];

export interface ImportJob {
  id: string;
  originalFilename: string;
  storedFilename: string;
  fileSizeBytes: number;
  mimeType: string;
  status: ImportJobStatusType;
  totalRows: number;
  processedRows: number;
  successfulRows: number;
  failedRows: number;
  duplicateRows: number;
  errorSummary: string | null;
  workerId: string | null;
  heartbeatAt: Date | null;
  uploadedAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  updatedAt: Date;
}

export interface CreateImportJobInput {
  id: string;
  originalFilename: string;
  storedFilename: string;
  fileSizeBytes: number;
  mimeType: string;
}

export interface JobProgressDelta {
  processedDelta: number;
  successfulDelta: number;
  failedDelta: number;
  duplicateDelta: number;
}

export interface ImportJobSummary {
  id: string;
  originalFilename: string;
  fileSizeBytes: number;
  status: ImportJobStatusType;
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

export function determineFinalJobStatus(
  totalRows: number,
  successfulRows: number,
  failedRows: number,
  duplicateRows: number,
): ImportJobStatusType {
  if (totalRows === 0) {
    return ImportJobStatus.FAILED;
  }
  if (successfulRows === 0) {
    return ImportJobStatus.FAILED;
  }
  if (failedRows > 0 || duplicateRows > 0) {
    return ImportJobStatus.PARTIALLY_COMPLETED;
  }
  return ImportJobStatus.COMPLETED;
}

export function toImportJobSummary(job: ImportJob): ImportJobSummary {
  const denominator = job.totalRows > 0 ? job.totalRows : job.processedRows;
  const successRatePercent =
    denominator > 0 ? Number(((job.successfulRows / denominator) * 100).toFixed(2)) : 0;

  let progressPercent = 0;
  if (
    job.status === ImportJobStatus.COMPLETED ||
    job.status === ImportJobStatus.PARTIALLY_COMPLETED
  ) {
    progressPercent = 100;
  } else if (job.totalRows > 0) {
    progressPercent = Math.min(100, Number(((job.processedRows / job.totalRows) * 100).toFixed(1)));
  }

  let durationMs: number | null = null;
  if (job.startedAt && job.completedAt) {
    durationMs = Math.max(0, job.completedAt.getTime() - job.startedAt.getTime());
  } else if (job.startedAt && job.status === ImportJobStatus.PROCESSING) {
    durationMs = Math.max(0, Date.now() - job.startedAt.getTime());
  }

  return {
    id: job.id,
    originalFilename: job.originalFilename,
    fileSizeBytes: job.fileSizeBytes,
    status: job.status,
    totalRows: job.totalRows,
    processedRows: job.processedRows,
    successfulRows: job.successfulRows,
    failedRows: job.failedRows,
    duplicateRows: job.duplicateRows,
    progressPercent,
    successRatePercent,
    durationMs,
    errorSummary: job.errorSummary,
    uploadedAt: job.uploadedAt.toISOString(),
    startedAt: job.startedAt ? job.startedAt.toISOString() : null,
    completedAt: job.completedAt ? job.completedAt.toISOString() : null,
  };
}

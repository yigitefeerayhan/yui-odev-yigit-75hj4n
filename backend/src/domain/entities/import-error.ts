export const ImportErrorType = {
  VALIDATION: 'VALIDATION',
  DUPLICATE: 'DUPLICATE',
  SYSTEM: 'SYSTEM',
} as const;

export type ImportErrorTypeValue = (typeof ImportErrorType)[keyof typeof ImportErrorType];

export interface ImportErrorRecord {
  id: number;
  jobId: string;
  rowNumber: number;
  errorType: ImportErrorTypeValue;
  errorCode: string;
  errorMessage: string;
  rawData: Record<string, string> | null;
  createdAt: Date;
}

export interface CreateImportErrorInput {
  jobId: string;
  rowNumber: number;
  errorType: ImportErrorTypeValue;
  errorCode: string;
  errorMessage: string;
  rawData: Record<string, string> | null;
}

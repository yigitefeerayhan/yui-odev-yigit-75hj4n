import { Pool, PoolClient } from 'pg';
import {
  CreateImportJobInput,
  ImportJob,
  ImportJobStatus,
  ImportJobStatusType,
  JobProgressDelta,
} from '../../domain/entities/import-job';
import {
  IImportJobRepository,
  ListJobsFilter,
  PaginatedResult,
  TransactionContext,
} from '../../domain/repositories/interfaces';

interface ImportJobRow {
  id: string;
  original_filename: string;
  stored_filename: string;
  file_size_bytes: string;
  mime_type: string;
  status: ImportJobStatusType;
  total_rows: string;
  processed_rows: string;
  successful_rows: string;
  failed_rows: string;
  duplicate_rows: string;
  error_summary: string | null;
  worker_id: string | null;
  heartbeat_at: Date | null;
  uploaded_at: Date;
  started_at: Date | null;
  completed_at: Date | null;
  updated_at: Date;
}

function mapRow(row: ImportJobRow): ImportJob {
  return {
    id: row.id,
    originalFilename: row.original_filename,
    storedFilename: row.stored_filename,
    fileSizeBytes: Number(row.file_size_bytes),
    mimeType: row.mime_type,
    status: row.status,
    totalRows: Number(row.total_rows),
    processedRows: Number(row.processed_rows),
    successfulRows: Number(row.successful_rows),
    failedRows: Number(row.failed_rows),
    duplicateRows: Number(row.duplicate_rows),
    errorSummary: row.error_summary,
    workerId: row.worker_id,
    heartbeatAt: row.heartbeat_at,
    uploadedAt: row.uploaded_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    updatedAt: row.updated_at,
  };
}

export class PostgresImportJobRepository implements IImportJobRepository {
  constructor(private readonly pool: Pool) {}

  async create(input: CreateImportJobInput): Promise<ImportJob> {
    const result = await this.pool.query<ImportJobRow>(
      `
      INSERT INTO import_jobs (
        id, original_filename, stored_filename, file_size_bytes, mime_type, status
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
      `,
      [
        input.id,
        input.originalFilename,
        input.storedFilename,
        input.fileSizeBytes,
        input.mimeType,
        ImportJobStatus.PENDING,
      ],
    );

    return mapRow(result.rows[0]);
  }

  async findById(id: string): Promise<ImportJob | null> {
    const result = await this.pool.query<ImportJobRow>(
      'SELECT * FROM import_jobs WHERE id = $1',
      [id],
    );

    if (result.rows.length === 0) {
      return null;
    }

    return mapRow(result.rows[0]);
  }

  async list(filter: ListJobsFilter): Promise<PaginatedResult<ImportJob>> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filter.status) {
      params.push(filter.status);
      conditions.push(`status = $${params.length}`);
    }

    if (filter.search && filter.search.trim().length > 0) {
      params.push(`%${filter.search.trim()}%`);
      conditions.push(`(original_filename ILIKE $${params.length} OR id::text ILIKE $${params.length})`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const offset = (filter.page - 1) * filter.limit;

    const countResult = await this.pool.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM import_jobs ${whereClause}`,
      params,
    );
    const total = Number(countResult.rows[0]?.total ?? 0);

    const dataParams = [...params, filter.limit, offset];
    const dataResult = await this.pool.query<ImportJobRow>(
      `
      SELECT *
      FROM import_jobs
      ${whereClause}
      ORDER BY uploaded_at DESC
      LIMIT $${dataParams.length - 1}
      OFFSET $${dataParams.length}
      `,
      dataParams,
    );

    return {
      items: dataResult.rows.map(mapRow),
      total,
      page: filter.page,
      limit: filter.limit,
      totalPages: Math.max(1, Math.ceil(total / filter.limit)),
    };
  }

  /**
   * Atomically claims the oldest PENDING job using FOR UPDATE SKIP LOCKED.
   * Multiple concurrent workers can call this safely without claiming the same job.
   */
  async claimNextPendingJob(workerId: string): Promise<ImportJob | null> {
    const result = await this.pool.query<ImportJobRow>(
      `
      UPDATE import_jobs
      SET
        status = 'PROCESSING',
        worker_id = $1,
        started_at = COALESCE(started_at, NOW()),
        heartbeat_at = NOW(),
        updated_at = NOW()
      WHERE id = (
        SELECT id
        FROM import_jobs
        WHERE status = 'PENDING'
        ORDER BY uploaded_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING *
      `,
      [workerId],
    );

    if (result.rows.length === 0) {
      return null;
    }

    return mapRow(result.rows[0]);
  }

  async recoverStaleJobs(timeoutMinutes: number): Promise<number> {
    const result = await this.pool.query(
      `
      UPDATE import_jobs
      SET
        status = 'FAILED',
        error_summary = COALESCE(
          error_summary,
          'İşlem zaman aşımına uğradı veya worker beklenmedik şekilde sonlandı.'
        ),
        completed_at = NOW(),
        updated_at = NOW()
      WHERE status = 'PROCESSING'
        AND COALESCE(heartbeat_at, started_at, uploaded_at) < NOW() - ($1::int * INTERVAL '1 minute')
      `,
      [timeoutMinutes],
    );

    return result.rowCount ?? 0;
  }

  async setTotalRows(jobId: string, totalRows: number): Promise<void> {
    await this.pool.query(
      `
      UPDATE import_jobs
      SET total_rows = $2, updated_at = NOW()
      WHERE id = $1
      `,
      [jobId, totalRows],
    );
  }

  async updateProgress(
    jobId: string,
    delta: JobProgressDelta,
    tx?: TransactionContext,
  ): Promise<void> {
    const executor = (tx as PoolClient | undefined) ?? this.pool;
    await executor.query(
      `
      UPDATE import_jobs
      SET
        processed_rows  = processed_rows  + $2,
        successful_rows = successful_rows + $3,
        failed_rows     = failed_rows     + $4,
        duplicate_rows  = duplicate_rows  + $5,
        heartbeat_at    = NOW(),
        updated_at      = NOW()
      WHERE id = $1
      `,
      [
        jobId,
        delta.processedDelta,
        delta.successfulDelta,
        delta.failedDelta,
        delta.duplicateDelta,
      ],
    );
  }

  async markCompleted(
    jobId: string,
    status: ImportJobStatusType,
    totalRows: number,
    errorSummary: string | null = null,
  ): Promise<void> {
    await this.pool.query(
      `
      UPDATE import_jobs
      SET
        status = $2,
        total_rows = $3,
        error_summary = $4,
        completed_at = NOW(),
        heartbeat_at = NOW(),
        updated_at = NOW()
      WHERE id = $1
      `,
      [jobId, status, totalRows, errorSummary],
    );
  }

  async markFailed(jobId: string, errorSummary: string, totalRows?: number): Promise<void> {
    await this.pool.query(
      `
      UPDATE import_jobs
      SET
        status = 'FAILED',
        error_summary = $2,
        total_rows = COALESCE($3, total_rows),
        completed_at = NOW(),
        heartbeat_at = NOW(),
        updated_at = NOW()
      WHERE id = $1
      `,
      [jobId, errorSummary, totalRows ?? null],
    );
  }

  async getDashboardStats(): Promise<{
    totalJobs: number;
    activeJobs: number;
    totalCustomers: number;
    totalErrors: number;
  }> {
    const result = await this.pool.query<{
      total_jobs: string;
      active_jobs: string;
      total_customers: string;
      total_errors: string;
    }>(`
      SELECT
        (SELECT COUNT(*)::text FROM import_jobs) AS total_jobs,
        (SELECT COUNT(*)::text FROM import_jobs WHERE status IN ('PENDING', 'PROCESSING')) AS active_jobs,
        (SELECT COUNT(*)::text FROM customers) AS total_customers,
        (SELECT COUNT(*)::text FROM import_errors) AS total_errors
    `);

    const row = result.rows[0];
    return {
      totalJobs: Number(row?.total_jobs ?? 0),
      activeJobs: Number(row?.active_jobs ?? 0),
      totalCustomers: Number(row?.total_customers ?? 0),
      totalErrors: Number(row?.total_errors ?? 0),
    };
  }
}

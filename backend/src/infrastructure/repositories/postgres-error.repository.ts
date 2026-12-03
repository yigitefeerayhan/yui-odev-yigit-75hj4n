import { Pool, PoolClient } from 'pg';
import {
  CreateImportErrorInput,
  ImportErrorRecord,
  ImportErrorTypeValue,
} from '../../domain/entities/import-error';
import {
  IImportErrorRepository,
  ListErrorsFilter,
  PaginatedResult,
  TransactionContext,
} from '../../domain/repositories/interfaces';

interface ImportErrorDbRow {
  id: string;
  job_id: string;
  row_number: string;
  error_type: ImportErrorTypeValue;
  error_code: string;
  error_message: string;
  raw_data: Record<string, string> | null;
  created_at: Date;
}

function mapErrorRow(row: ImportErrorDbRow): ImportErrorRecord {
  return {
    id: Number(row.id),
    jobId: row.job_id,
    rowNumber: Number(row.row_number),
    errorType: row.error_type,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    rawData: row.raw_data,
    createdAt: row.created_at,
  };
}

export class PostgresImportErrorRepository implements IImportErrorRepository {
  constructor(private readonly pool: Pool) {}

  async bulkInsert(errors: CreateImportErrorInput[], tx?: TransactionContext): Promise<void> {
    if (errors.length === 0) {
      return;
    }

    const executor = (tx as PoolClient | undefined) ?? this.pool;

    const jobIds: string[] = new Array(errors.length);
    const rowNumbers: number[] = new Array(errors.length);
    const errorTypes: string[] = new Array(errors.length);
    const errorCodes: string[] = new Array(errors.length);
    const errorMessages: string[] = new Array(errors.length);
    const rawDataList: (string | null)[] = new Array(errors.length);

    for (let i = 0; i < errors.length; i++) {
      const e = errors[i];
      jobIds[i] = e.jobId;
      rowNumbers[i] = e.rowNumber;
      errorTypes[i] = e.errorType;
      errorCodes[i] = e.errorCode;
      errorMessages[i] = e.errorMessage;
      rawDataList[i] = e.rawData ? JSON.stringify(e.rawData) : null;
    }

    await executor.query(
      `
      INSERT INTO import_errors (
        job_id,
        row_number,
        error_type,
        error_code,
        error_message,
        raw_data
      )
      SELECT * FROM UNNEST(
        $1::uuid[],
        $2::bigint[],
        $3::varchar[],
        $4::varchar[],
        $5::text[],
        $6::jsonb[]
      )
      `,
      [jobIds, rowNumbers, errorTypes, errorCodes, errorMessages, rawDataList],
    );
  }

  async listByJob(
    jobId: string,
    filter: ListErrorsFilter,
  ): Promise<PaginatedResult<ImportErrorRecord>> {
    const conditions: string[] = ['job_id = $1'];
    const params: unknown[] = [jobId];

    if (filter.errorType) {
      params.push(filter.errorType);
      conditions.push(`error_type = $${params.length}`);
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;
    const offset = (filter.page - 1) * filter.limit;

    const countResult = await this.pool.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM import_errors ${whereClause}`,
      params,
    );
    const total = Number(countResult.rows[0]?.total ?? 0);

    const dataParams = [...params, filter.limit, offset];
    const dataResult = await this.pool.query<ImportErrorDbRow>(
      `
      SELECT *
      FROM import_errors
      ${whereClause}
      ORDER BY row_number ASC, id ASC
      LIMIT $${dataParams.length - 1}
      OFFSET $${dataParams.length}
      `,
      dataParams,
    );

    return {
      items: dataResult.rows.map(mapErrorRow),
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
    const params: unknown[] = [jobId, lastId];
    let typeCondition = '';

    if (errorType) {
      params.push(errorType);
      typeCondition = `AND error_type = $${params.length}`;
    }

    params.push(batchSize);

    const result = await this.pool.query<ImportErrorDbRow>(
      `
      SELECT *
      FROM import_errors
      WHERE job_id = $1
        AND id > $2
        ${typeCondition}
      ORDER BY id ASC
      LIMIT $${params.length}
      `,
      params,
    );

    return result.rows.map(mapErrorRow);
  }

  async getErrorBreakdownByJob(
    jobId: string,
  ): Promise<Array<{ errorType: string; errorCode: string; count: number }>> {
    const result = await this.pool.query<{
      error_type: string;
      error_code: string;
      count: string;
    }>(
      `
      SELECT error_type, error_code, COUNT(*)::text AS count
      FROM import_errors
      WHERE job_id = $1
      GROUP BY error_type, error_code
      ORDER BY COUNT(*) DESC
      `,
      [jobId],
    );

    return result.rows.map((r) => ({
      errorType: r.error_type,
      errorCode: r.error_code,
      count: Number(r.count),
    }));
  }
}

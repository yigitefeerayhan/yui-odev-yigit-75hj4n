import { Pool, PoolClient } from 'pg';
import { Customer, ValidatedCustomerRow } from '../../domain/entities/customer';
import {
  BulkInsertResult,
  ExistingCustomerConflict,
  ICustomerRepository,
  ListCustomersFilter,
  PaginatedResult,
  TransactionContext,
} from '../../domain/repositories/interfaces';

interface CustomerDbRow {
  id: string;
  customer_id: string;
  first_name: string;
  last_name: string;
  national_id: string;
  email: string;
  phone: string;
  birth_date: string | Date;
  created_date: Date;
  source_job_id: string;
  imported_at: Date;
}

const MAX_DEADLOCK_RETRIES = 3;

function mapCustomerRow(row: CustomerDbRow): Customer {
  let birthDate: string;
  if (row.birth_date instanceof Date) {
    const y = String(row.birth_date.getFullYear()).padStart(4, '0');
    const m = String(row.birth_date.getMonth() + 1).padStart(2, '0');
    const d = String(row.birth_date.getDate()).padStart(2, '0');
    birthDate = `${y}-${m}-${d}`;
  } else {
    birthDate = String(row.birth_date).slice(0, 10);
  }

  return {
    id: Number(row.id),
    customerId: row.customer_id,
    firstName: row.first_name,
    lastName: row.last_name,
    nationalId: row.national_id.trim(),
    email: row.email,
    phone: row.phone,
    birthDate,
    createdDate: row.created_date,
    sourceJobId: row.source_job_id,
    importedAt: row.imported_at,
  };
}

function isRetryablePgError(err: unknown): boolean {
  if (!err || typeof err !== 'object' || !('code' in err)) {
    return false;
  }
  const code = (err as { code?: string }).code;
  // 40P01: deadlock_detected, 40001: serialization_failure
  return code === '40P01' || code === '40001';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class PostgresCustomerRepository implements ICustomerRepository {
  constructor(private readonly pool: Pool) {}

  /**
   * Bulk-inserts a validated chunk using PostgreSQL UNNEST + ON CONFLICT DO NOTHING.
   * Rows are sorted deterministically by customerId to reduce unique-index lock contention
   * when multiple files are processed concurrently.
   */
  async bulkInsertIgnoreConflicts(
    jobId: string,
    rows: ValidatedCustomerRow[],
    tx?: TransactionContext,
  ): Promise<BulkInsertResult> {
    if (rows.length === 0) {
      return { insertedCustomerIds: new Set<string>() };
    }

    const executor = (tx as PoolClient | undefined) ?? this.pool;
    const isExternalTx = Boolean(tx);
    const sorted = [...rows].sort((a, b) => a.customerId.localeCompare(b.customerId));

    const customerIds: string[] = new Array(sorted.length);
    const firstNames: string[] = new Array(sorted.length);
    const lastNames: string[] = new Array(sorted.length);
    const nationalIds: string[] = new Array(sorted.length);
    const emails: string[] = new Array(sorted.length);
    const phones: string[] = new Array(sorted.length);
    const birthDates: string[] = new Array(sorted.length);
    const createdDates: string[] = new Array(sorted.length);
    const sourceJobIds: string[] = new Array(sorted.length);

    for (let i = 0; i < sorted.length; i++) {
      const r = sorted[i];
      customerIds[i] = r.customerId;
      firstNames[i] = r.firstName;
      lastNames[i] = r.lastName;
      nationalIds[i] = r.nationalId;
      emails[i] = r.email;
      phones[i] = r.phone;
      birthDates[i] = r.birthDate;
      createdDates[i] = r.createdDate;
      sourceJobIds[i] = jobId;
    }

    let attempt = 0;
    while (true) {
      try {
        const result = await executor.query<{ customer_id: string }>(
          `
          INSERT INTO customers (
            customer_id,
            first_name,
            last_name,
            national_id,
            email,
            phone,
            birth_date,
            created_date,
            source_job_id
          )
          SELECT * FROM UNNEST(
            $1::varchar[],
            $2::varchar[],
            $3::varchar[],
            $4::char(11)[],
            $5::varchar[],
            $6::varchar[],
            $7::date[],
            $8::timestamptz[],
            $9::uuid[]
          )
          ON CONFLICT DO NOTHING
          RETURNING customer_id
          `,
          [
            customerIds,
            firstNames,
            lastNames,
            nationalIds,
            emails,
            phones,
            birthDates,
            createdDates,
            sourceJobIds,
          ],
        );

        const insertedCustomerIds = new Set<string>();
        for (const row of result.rows) {
          insertedCustomerIds.add(row.customer_id);
        }

        return { insertedCustomerIds };
      } catch (err) {
        if (isExternalTx) {
          throw err;
        }
        attempt += 1;
        if (isRetryablePgError(err) && attempt <= MAX_DEADLOCK_RETRIES) {
          await sleep(50 * attempt * attempt);
          continue;
        }
        throw err;
      }
    }
  }

  async findConflictsForKeys(
    customerIds: string[],
    nationalIds: string[],
    emails: string[],
    tx?: TransactionContext,
  ): Promise<ExistingCustomerConflict[]> {
    if (customerIds.length === 0 && nationalIds.length === 0 && emails.length === 0) {
      return [];
    }

    const executor = (tx as PoolClient | undefined) ?? this.pool;
    const result = await executor.query<{
      customer_id: string;
      national_id: string;
      email: string;
    }>(
      `
      SELECT customer_id, national_id, email
      FROM customers
      WHERE customer_id = ANY($1::varchar[])
         OR national_id = ANY($2::char(11)[])
         OR email = ANY($3::varchar[])
      `,
      [customerIds, nationalIds, emails],
    );

    return result.rows.map((r) => ({
      customerId: r.customer_id,
      nationalId: r.national_id.trim(),
      email: r.email,
    }));
  }

  async list(filter: ListCustomersFilter): Promise<PaginatedResult<Customer>> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filter.jobId) {
      params.push(filter.jobId);
      conditions.push(`source_job_id = $${params.length}`);
    }

    if (filter.search && filter.search.trim().length > 0) {
      params.push(`%${filter.search.trim()}%`);
      conditions.push(
        `(customer_id ILIKE $${params.length} OR first_name ILIKE $${params.length} OR last_name ILIKE $${params.length} OR email ILIKE $${params.length} OR national_id ILIKE $${params.length})`,
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const offset = (filter.page - 1) * filter.limit;

    const countResult = await this.pool.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM customers ${whereClause}`,
      params,
    );
    const total = Number(countResult.rows[0]?.total ?? 0);

    const dataParams = [...params, filter.limit, offset];
    const dataResult = await this.pool.query<CustomerDbRow>(
      `
      SELECT *
      FROM customers
      ${whereClause}
      ORDER BY id DESC
      LIMIT $${dataParams.length - 1}
      OFFSET $${dataParams.length}
      `,
      dataParams,
    );

    return {
      items: dataResult.rows.map(mapCustomerRow),
      total,
      page: filter.page,
      limit: filter.limit,
      totalPages: Math.max(1, Math.ceil(total / filter.limit)),
    };
  }
}

import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { Pool } from 'pg';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppContext, createApplication } from '../../src/app';
import { loadEnv } from '../../src/config/env';
import { generateValidTckn } from '../../src/domain/validators/tckn-validator';
import { runMigrations } from '../../src/infrastructure/database/migrator';
import { createDatabasePool } from '../../src/infrastructure/database/pool';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  'postgresql://postgres:postgres@localhost:5432/yui_customer_import';

const API_KEY = 'test-integration-api-key';

async function isDatabaseReachable(connectionString: string): Promise<boolean> {
  const probe = new Pool({ connectionString, connectionTimeoutMillis: 2500 });
  try {
    await probe.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await probe.end().catch(() => undefined);
  }
}

async function waitForJobTerminalStatus(
  app: AppContext['app'],
  jobId: string,
  timeoutMs: number = 15_000,
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await request(app).get(`/api/v1/imports/${jobId}`).set('X-API-Key', API_KEY);
    if (res.status === 200) {
      const status = res.body.data.status;
      if (status === 'COMPLETED' || status === 'PARTIALLY_COMPLETED' || status === 'FAILED') {
        return res.body.data;
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for job ${jobId} to complete`);
}

const dbAvailable = await isDatabaseReachable(TEST_DB_URL);

describe.skipIf(!dbAvailable)('Customer CSV Import API (Integration)', () => {
  let pool: Pool;
  let ctx: AppContext;
  let uploadDir: string;

  beforeAll(async () => {
    uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'yui-int-uploads-'));
    pool = createDatabasePool(TEST_DB_URL, 10);
    await runMigrations(pool);

    const env = loadEnv({
      NODE_ENV: 'test',
      API_KEY,
      DATABASE_URL: TEST_DB_URL,
      UPLOAD_DIR: uploadDir,
      CSV_CHUNK_SIZE: 100,
      WORKER_CONCURRENCY: 3,
      WORKER_POLL_INTERVAL_MS: 100,
    });

    ctx = createApplication(env, pool, pino({ level: 'silent' }));
    await ctx.workerPool.start();
  });

  beforeEach(async () => {
    await pool.query('TRUNCATE TABLE import_errors, customers, import_jobs RESTART IDENTITY CASCADE');
  });

  afterAll(async () => {
    await ctx.workerPool.stop();
    await pool.end();
    await fs.rm(uploadDir, { recursive: true, force: true });
  });

  it('rejects requests without a valid X-API-Key header', async () => {
    const res = await request(ctx.app).get('/api/v1/imports');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects non-CSV uploads with 415 Unsupported Media Type', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/imports')
      .set('X-API-Key', API_KEY)
      .attach('file', Buffer.from('{"hello":"world"}'), {
        filename: 'data.json',
        contentType: 'application/json',
      });

    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('processes a mixed CSV end-to-end, stores errors, and streams CSV error export', async () => {
    const t1 = generateValidTckn(500_000_001);
    const t2 = generateValidTckn(500_000_002);

    const csv = [
      'Customer ID,First Name,Last Name,National ID,Email,Phone,Birth Date,Created Date',
      `INT-1,Ahmet,Yılmaz,${t1},ahmet@yui.test,+905321000001,1990-05-10,2024-01-10T09:00:00Z`,
      `INT-2,Mehmet,Kaya,${t2},mehmet@yui.test,0532 100 00 02,1988-09-20,2024-02-15T11:30:00Z`,
      `INT-1,Ahmet,Yılmaz,${t1},ahmet@yui.test,+905321000001,1990-05-10,2024-01-10T09:00:00Z`, // duplicate
      `INT-3,Elif,Demir,99999999999,bad-email,+905321000003,1995-02-30,2024-03-01T12:00:00Z`, // invalid
    ].join('\n');

    const uploadRes = await request(ctx.app)
      .post('/api/v1/imports')
      .set('X-API-Key', API_KEY)
      .attach('file', Buffer.from(csv, 'utf8'), {
        filename: 'mixed_customers.csv',
        contentType: 'text/csv',
      });

    expect(uploadRes.status).toBe(202);
    const jobId = uploadRes.body.data.id as string;

    const finalJob = await waitForJobTerminalStatus(ctx.app, jobId);
    expect(finalJob.status).toBe('PARTIALLY_COMPLETED');
    expect(finalJob.totalRows).toBe(4);
    expect(finalJob.processedRows).toBe(4);
    expect(finalJob.successfulRows).toBe(2);
    expect(finalJob.failedRows).toBe(1);
    expect(finalJob.duplicateRows).toBe(1);
    expect(finalJob.errorBreakdown.length).toBeGreaterThanOrEqual(2);

    const errorsRes = await request(ctx.app)
      .get(`/api/v1/imports/${jobId}/errors`)
      .set('X-API-Key', API_KEY);
    expect(errorsRes.status).toBe(200);
    expect(errorsRes.body.data.total).toBe(2);

    const exportRes = await request(ctx.app)
      .get(`/api/v1/imports/${jobId}/errors/export`)
      .set('X-API-Key', API_KEY);
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers['content-type']).toContain('text/csv');
    expect(exportRes.text).toContain('Row Number,Error Type,Error Code');
    expect(exportRes.text).toContain('DUPLICATE_IN_FILE');
    expect(exportRes.text).toContain('MULTIPLE_VALIDATION_ERRORS');

    const customersRes = await request(ctx.app)
      .get(`/api/v1/customers?jobId=${jobId}`)
      .set('X-API-Key', API_KEY);
    expect(customersRes.status).toBe(200);
    expect(customersRes.body.data.total).toBe(2);
  });

  it('handles concurrent multi-file uploads with overlapping customers without duplicates or race errors', async () => {
    const header =
      'Customer ID,First Name,Last Name,National ID,Email,Phone,Birth Date,Created Date';
    const sharedRows: string[] = [];
    const fileAOnly: string[] = [];
    const fileBOnly: string[] = [];

    for (let i = 1; i <= 50; i++) {
      const t = generateValidTckn(600_000_000 + i);
      sharedRows.push(
        `SHARED-${i},Deniz,Yıldız,${t},shared.${i}@yui.test,+90533100${String(i).padStart(4, '0')},1991-04-12,2024-06-01T08:00:00Z`,
      );
    }
    for (let i = 1; i <= 25; i++) {
      const tA = generateValidTckn(610_000_000 + i);
      fileAOnly.push(
        `ONLYA-${i},Can,Aydın,${tA},onlya.${i}@yui.test,+90534100${String(i).padStart(4, '0')},1992-05-12,2024-06-01T08:00:00Z`,
      );
      const tB = generateValidTckn(620_000_000 + i);
      fileBOnly.push(
        `ONLYB-${i},Ece,Koç,${tB},onlyb.${i}@yui.test,+90535100${String(i).padStart(4, '0')},1993-06-12,2024-06-01T08:00:00Z`,
      );
    }

    const csvA = [header, ...sharedRows, ...fileAOnly].join('\n');
    const csvB = [header, ...sharedRows, ...fileBOnly].join('\n');

    const [resA, resB] = await Promise.all([
      request(ctx.app)
        .post('/api/v1/imports')
        .set('X-API-Key', API_KEY)
        .attach('file', Buffer.from(csvA, 'utf8'), { filename: 'concurrent-a.csv', contentType: 'text/csv' }),
      request(ctx.app)
        .post('/api/v1/imports')
        .set('X-API-Key', API_KEY)
        .attach('file', Buffer.from(csvB, 'utf8'), { filename: 'concurrent-b.csv', contentType: 'text/csv' }),
    ]);

    expect(resA.status).toBe(202);
    expect(resB.status).toBe(202);

    const [jobA, jobB] = await Promise.all([
      waitForJobTerminalStatus(ctx.app, resA.body.data.id),
      waitForJobTerminalStatus(ctx.app, resB.body.data.id),
    ]);

    // Total unique customers across both files = 50 shared + 25 onlyA + 25 onlyB = 100
    expect(jobA.successfulRows + jobB.successfulRows).toBe(100);
    // Exactly 50 shared rows must be flagged as duplicates across the two concurrent jobs
    expect(jobA.duplicateRows + jobB.duplicateRows).toBe(50);
    expect(jobA.failedRows + jobB.failedRows).toBe(0);

    const dbCount = await pool.query<{ total: string }>('SELECT COUNT(*)::text AS total FROM customers');
    expect(Number(dbCount.rows[0].total)).toBe(100);
  });

  it('enforces database-level CHECK constraints (E.164 phone, lowercase email, TCKN format, date order)', async () => {
    const jobId = '11111111-1111-4111-8111-111111111111';
    await pool.query(
      `INSERT INTO import_jobs (id, original_filename, stored_filename, file_size_bytes, mime_type, status)
       VALUES ($1, 'check.csv', 'check.csv', 100, 'text/csv', 'COMPLETED')`,
      [jobId],
    );

    const validTckn = generateValidTckn(888_777_666);

    // Invalid phone (not E.164) must be rejected by PostgreSQL CHECK constraint (23514)
    await expect(
      pool.query(
        `INSERT INTO customers (customer_id, first_name, last_name, national_id, email, phone, birth_date, created_date, source_job_id)
         VALUES ('CHK-1', 'Ali', 'Veli', $1, 'ali@test.com', '0532 123 45 67', '1990-01-01', '2024-01-01T00:00:00Z', $2)`,
        [validTckn, jobId],
      ),
    ).rejects.toMatchObject({ code: '23514' });

    // Non-lowercase email must be rejected
    await expect(
      pool.query(
        `INSERT INTO customers (customer_id, first_name, last_name, national_id, email, phone, birth_date, created_date, source_job_id)
         VALUES ('CHK-2', 'Ali', 'Veli', $1, 'ALI@TEST.COM', '+905321234567', '1990-01-01', '2024-01-01T00:00:00Z', $2)`,
        [validTckn, jobId],
      ),
    ).rejects.toMatchObject({ code: '23514' });

    // created_date before birth_date must be rejected
    await expect(
      pool.query(
        `INSERT INTO customers (customer_id, first_name, last_name, national_id, email, phone, birth_date, created_date, source_job_id)
         VALUES ('CHK-3', 'Ali', 'Veli', $1, 'ali@test.com', '+905321234567', '2000-01-01', '1995-01-01T00:00:00Z', $2)`,
        [validTckn, jobId],
      ),
    ).rejects.toMatchObject({ code: '23514' });

    // Untrimmed customer_id or birth_date < 1900 must be rejected
    await expect(
      pool.query(
        `INSERT INTO customers (customer_id, first_name, last_name, national_id, email, phone, birth_date, created_date, source_job_id)
         VALUES (' CHK-4 ', 'Ali', 'Veli', $1, 'ali4@test.com', '+905321234567', '1990-01-01', '2024-01-01T00:00:00Z', $2)`,
        [validTckn, jobId],
      ),
    ).rejects.toMatchObject({ code: '23514' });

    await expect(
      pool.query(
        `INSERT INTO customers (customer_id, first_name, last_name, national_id, email, phone, birth_date, created_date, source_job_id)
         VALUES ('CHK-5', 'Ali', 'Veli', $1, 'ali5@test.com', '+905321234567', '1850-01-01', '2024-01-01T00:00:00Z', $2)`,
        [validTckn, jobId],
      ),
    ).rejects.toMatchObject({ code: '23514' });

    // import_jobs count consistency constraint (successful + failed + duplicate <= processed)
    await expect(
      pool.query(
        `UPDATE import_jobs SET processed_rows = 5, successful_rows = 10 WHERE id = $1`,
        [jobId],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('cleanly normalizes messy real-world Turkish CSV data (DD.MM.YYYY, spaced TCKN, multi-space names, NUL bytes) without DB failures', async () => {
    const t1 = generateValidTckn(777_111_222);
    const spacedT1 = `${t1.slice(0, 3)} ${t1.slice(3, 6)} ${t1.slice(6, 9)} ${t1.slice(9)}`;
    const t2 = generateValidTckn(777_111_223);

    const messyCsv = [
      'Customer ID;First Name;Last Name;National ID;Email;Phone;Birth Date;Created Date',
      ` MESSY-1 ;  Mehmet   Ali ;  Öztürk ; ${spacedT1} ; MEHMET.Ali@Test.COM ; 0(532) 123-45.67 ; 15.06.1992 ; 20.04.2024 14:30:00 `,
      `MESSY-2;Ayşe;Kara;${t2};ayse@test.com;0212 345 67 89;29/02/1996;10/05/2024 09:15`,
      `MESSY\u0000-BAD;Bozuk\u0000;Satır;00000000000;bad..mail@test.c;0000000000;31.02.1995;20.04.2024 25:99`,
    ].join('\n');

    const uploadRes = await request(ctx.app)
      .post('/api/v1/imports')
      .set('X-API-Key', API_KEY)
      .attach('file', Buffer.from(messyCsv, 'utf8'), {
        filename: 'messy_turkish_excel.csv',
        contentType: 'text/csv',
      });

    expect(uploadRes.status).toBe(202);
    const job = await waitForJobTerminalStatus(ctx.app, uploadRes.body.data.id);

    expect(job.status).toBe('PARTIALLY_COMPLETED');
    expect(job.successfulRows).toBe(2);
    expect(job.failedRows).toBe(1);

    const customersRes = await request(ctx.app)
      .get(`/api/v1/customers?jobId=${job.id}`)
      .set('X-API-Key', API_KEY);
    const byId = new Map<string, { firstName: string; nationalId: string; email: string; phone: string; birthDate: string }>(
      customersRes.body.data.items.map((c: { customerId: string; firstName: string; nationalId: string; email: string; phone: string; birthDate: string }) => [c.customerId, c]),
    );

    expect(byId.get('MESSY-1')).toMatchObject({
      firstName: 'Mehmet Ali',
      nationalId: t1,
      email: 'mehmet.ali@test.com',
      phone: '+905321234567',
      birthDate: '1992-06-15',
    });
    expect(byId.get('MESSY-2')).toMatchObject({
      phone: '+902123456789',
      birthDate: '1996-02-29',
    });
  });
});

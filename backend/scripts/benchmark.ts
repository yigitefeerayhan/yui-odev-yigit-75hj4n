import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import pino from 'pino';
import { CsvProcessorService } from '../src/application/services/csv-processor.service';
import { loadEnv } from '../src/config/env';
import { runMigrations } from '../src/infrastructure/database/migrator';
import { createDatabasePool } from '../src/infrastructure/database/pool';
import { PostgresTransactionManager } from '../src/infrastructure/database/transaction-manager';
import { PostgresCustomerRepository } from '../src/infrastructure/repositories/postgres-customer.repository';
import { PostgresImportErrorRepository } from '../src/infrastructure/repositories/postgres-error.repository';
import { PostgresImportJobRepository } from '../src/infrastructure/repositories/postgres-job.repository';
import { LocalDiskFileStorage } from '../src/infrastructure/storage/local-file-storage';

async function main(): Promise<void> {
  const csvPath = process.argv[2];
  if (!csvPath) {
    console.error('Usage: tsx scripts/benchmark.ts <path-to-csv>');
    process.exit(1);
  }

  const env = loadEnv();
  const pool = createDatabasePool(env.DATABASE_URL, 10);
  await runMigrations(pool);

  const absCsv = path.resolve(csvPath);
  const stat = await fs.stat(absCsv);
  const storage = new LocalDiskFileStorage(path.dirname(absCsv));

  const jobRepo = new PostgresImportJobRepository(pool);
  const customerRepo = new PostgresCustomerRepository(pool);
  const errorRepo = new PostgresImportErrorRepository(pool);
  const processor = new CsvProcessorService(
    jobRepo,
    customerRepo,
    errorRepo,
    storage,
    env.CSV_CHUNK_SIZE,
    pino({ level: 'silent' }),
    false, // keep benchmark CSV file
    new PostgresTransactionManager(pool),
  );

  let peakRssMb = 0;
  let peakHeapMb = 0;
  const sampler = setInterval(() => {
    const mem = process.memoryUsage();
    peakRssMb = Math.max(peakRssMb, mem.rss / (1024 * 1024));
    peakHeapMb = Math.max(peakHeapMb, mem.heapUsed / (1024 * 1024));
  }, 150);

  const jobId = crypto.randomUUID();
  const job = await jobRepo.create({
    id: jobId,
    originalFilename: path.basename(absCsv),
    storedFilename: path.basename(absCsv),
    fileSizeBytes: stat.size,
    mimeType: 'text/csv',
  });

  const startedAt = Date.now();
  await processor.processJob(job);
  const elapsedSec = (Date.now() - startedAt) / 1000;

  clearInterval(sampler);

  const finalJob = await jobRepo.findById(jobId);
  const rowsPerSec = finalJob ? Math.round(finalJob.totalRows / Math.max(elapsedSec, 0.001)) : 0;

  console.log(
    JSON.stringify(
      {
        file: path.basename(absCsv),
        fileSizeMb: Number((stat.size / (1024 * 1024)).toFixed(2)),
        chunkSize: env.CSV_CHUNK_SIZE,
        status: finalJob?.status,
        totalRows: finalJob?.totalRows,
        successfulRows: finalJob?.successfulRows,
        failedRows: finalJob?.failedRows,
        duplicateRows: finalJob?.duplicateRows,
        elapsedSeconds: Number(elapsedSec.toFixed(2)),
        throughputRowsPerSec: rowsPerSec,
        peakRssMb: Number(peakRssMb.toFixed(1)),
        peakHeapMb: Number(peakHeapMb.toFixed(1)),
      },
      null,
      2,
    ),
  );

  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

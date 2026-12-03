import { loadEnv } from '../../config/env';
import { createLogger } from '../../config/logger';
import { createDatabasePool } from './pool';
import { runMigrations } from './migrator';

async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL, env.NODE_ENV);
  const pool = createDatabasePool(env.DATABASE_URL, 5);

  try {
    const applied = await runMigrations(pool, logger);
    if (applied.length === 0) {
      logger.info('Database schema is already up to date.');
    } else {
      logger.info({ count: applied.length, applied }, 'Migrations completed successfully.');
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});

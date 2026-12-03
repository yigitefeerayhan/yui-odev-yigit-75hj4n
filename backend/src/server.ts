import { createApplication } from './app';
import { loadEnv } from './config/env';
import { createLogger } from './config/logger';
import { runMigrations } from './infrastructure/database/migrator';
import { createDatabasePool } from './infrastructure/database/pool';

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL, env.NODE_ENV);
  const pool = createDatabasePool(env.DATABASE_URL, env.DB_POOL_MAX);

  try {
    await runMigrations(pool, logger);
  } catch (err) {
    logger.fatal({ err }, 'Database migration failed during startup');
    await pool.end();
    process.exit(1);
  }

  const { app, workerPool } = createApplication(env, pool, logger);
  await workerPool.start();

  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info(
      {
        host: env.HOST,
        port: env.PORT,
        docsUrl: `http://localhost:${env.PORT}/api/docs`,
      },
      'YUI Customer Import API server is listening',
    );
  });

  let shuttingDown = false;
  const gracefulShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;

    logger.info({ signal }, 'Received shutdown signal, closing services cleanly');

    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });

    await workerPool.stop();
    await pool.end();

    logger.info('Shutdown completed');
    process.exit(0);
  };

  process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
}

bootstrap().catch((err) => {
  console.error('Fatal bootstrap error:', err);
  process.exit(1);
});

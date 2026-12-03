import cors from 'cors';
import express, { Express } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { Pool } from 'pg';
import { Logger } from 'pino';
import pinoHttp from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { CsvProcessorService } from './application/services/csv-processor.service';
import { ImportApplicationService } from './application/services/import-application.service';
import { BackgroundWorkerPool } from './application/worker/background-worker-pool';
import { EnvConfig } from './config/env';
import { PostgresTransactionManager } from './infrastructure/database/transaction-manager';
import { PostgresCustomerRepository } from './infrastructure/repositories/postgres-customer.repository';
import { PostgresImportErrorRepository } from './infrastructure/repositories/postgres-error.repository';
import { PostgresImportJobRepository } from './infrastructure/repositories/postgres-job.repository';
import { LocalDiskFileStorage } from './infrastructure/storage/local-file-storage';
import { CustomerController } from './presentation/controllers/customer.controller';
import { ImportController } from './presentation/controllers/import.controller';
import { openApiSpec } from './presentation/docs/openapi';
import { createApiKeyAuthMiddleware } from './presentation/middlewares/auth.middleware';
import { correlationIdMiddleware } from './presentation/middlewares/correlation-id.middleware';
import { createErrorHandler } from './presentation/middlewares/error-handler.middleware';
import { createApiRoutes } from './presentation/routes/api.routes';

export interface AppContext {
  app: Express;
  workerPool: BackgroundWorkerPool;
}

export function createApplication(env: EnvConfig, pool: Pool, logger: Logger): AppContext {
  const jobRepo = new PostgresImportJobRepository(pool);
  const customerRepo = new PostgresCustomerRepository(pool);
  const errorRepo = new PostgresImportErrorRepository(pool);
  const fileStorage = new LocalDiskFileStorage(env.UPLOAD_DIR);
  const transactionManager = new PostgresTransactionManager(pool);

  const csvProcessor = new CsvProcessorService(
    jobRepo,
    customerRepo,
    errorRepo,
    fileStorage,
    env.CSV_CHUNK_SIZE,
    logger,
    true,
    transactionManager,
  );

  const workerPool = new BackgroundWorkerPool(
    jobRepo,
    csvProcessor,
    env.WORKER_CONCURRENCY,
    env.WORKER_POLL_INTERVAL_MS,
    env.STALE_JOB_TIMEOUT_MINUTES,
    logger,
  );

  const importService = new ImportApplicationService(jobRepo, customerRepo, errorRepo);
  const importController = new ImportController(
    importService,
    errorRepo,
    fileStorage,
    workerPool,
    env.MAX_FILE_SIZE_MB,
  );
  const customerController = new CustomerController(importService);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(correlationIdMiddleware);
  app.use(
    helmet({
      contentSecurityPolicy: false, // Allow Swagger UI inline scripts
    }),
  );

  const corsOrigins =
    env.CORS_ORIGIN === '*'
      ? true
      : env.CORS_ORIGIN.split(',').map((origin) => origin.trim());

  app.use(
    cors({
      origin: corsOrigins,
      exposedHeaders: ['Content-Disposition', 'X-Correlation-Id'],
    }),
  );

  if (env.NODE_ENV !== 'test') {
    app.use(
      pinoHttp({
        logger,
        genReqId: (req) => (req as express.Request).correlationId ?? '',
        autoLogging: {
          ignore: (req) => req.url === '/api/v1/health',
        },
      }),
    );

    app.use(
      '/api/v1',
      rateLimit({
        windowMs: env.RATE_LIMIT_WINDOW_MS,
        limit: env.RATE_LIMIT_MAX_REQUESTS,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        skip: (req) => req.path === '/health',
        message: {
          error: {
            code: 'RATE_LIMIT_EXCEEDED',
            message: 'Çok fazla istek gönderildi. Lütfen kısa süre sonra tekrar deneyin.',
          },
        },
      }),
    );
  }

  app.use(express.json({ limit: '1mb' }));

  // OpenAPI / Swagger Documentation
  app.get('/api/docs.json', (_req, res) => {
    res.status(200).json(openApiSpec);
  });
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  const authMiddleware = createApiKeyAuthMiddleware(env.API_KEY);
  app.use('/api/v1', createApiRoutes(pool, importController, customerController, authMiddleware));

  app.use((req, res) => {
    res.status(404).json({
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: `Endpoint bulunamadı: ${req.method} ${req.originalUrl}`,
        correlationId: req.correlationId ?? 'unknown',
      },
    });
  });

  app.use(createErrorHandler(logger));

  return { app, workerPool };
}

import { Router } from 'express';
import { Pool } from 'pg';
import { CustomerController } from '../controllers/customer.controller';
import { ImportController } from '../controllers/import.controller';

export function createApiRoutes(
  pool: Pool,
  importController: ImportController,
  customerController: CustomerController,
  authMiddleware: ReturnType<typeof import('../middlewares/auth.middleware').createApiKeyAuthMiddleware>,
): Router {
  const router = Router();

  // Public health check for container orchestrators & load balancers
  router.get('/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.status(200).json({
        status: 'ok',
        database: 'connected',
        uptimeSeconds: Math.round(process.uptime()),
        memoryMb: {
          rss: Math.round(process.memoryUsage().rss / (1024 * 1024)),
          heapUsed: Math.round(process.memoryUsage().heapUsed / (1024 * 1024)),
        },
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        status: 'degraded',
        database: 'disconnected',
        timestamp: new Date().toISOString(),
      });
    }
  });

  // Protected API routes (require X-API-Key)
  router.use(authMiddleware);

  router.post('/imports', importController.uploadCsv);
  router.get('/imports', importController.listJobs);
  router.get('/imports/stats', importController.getStats);
  router.get('/imports/:jobId', importController.getJobDetail);
  router.get('/imports/:jobId/errors', importController.listJobErrors);
  router.get('/imports/:jobId/errors/export', importController.exportJobErrorsCsv);

  router.get('/customers', customerController.listCustomers);

  return router;
}

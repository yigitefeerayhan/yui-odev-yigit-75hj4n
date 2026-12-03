import { Pool, PoolClient } from 'pg';
import { ITransactionManager, TransactionContext } from '../../domain/repositories/interfaces';

const MAX_TX_RETRIES = 3;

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

export class PostgresTransactionManager implements ITransactionManager {
  constructor(private readonly pool: Pool) {}

  async runInTransaction<T>(fn: (tx: TransactionContext) => Promise<T>): Promise<T> {
    let attempt = 0;

    while (true) {
      const client: PoolClient = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Ignore secondary rollback error if connection dropped
        }

        attempt += 1;
        if (isRetryablePgError(err) && attempt <= MAX_TX_RETRIES) {
          await sleep(50 * attempt * attempt);
          continue;
        }
        throw err;
      } finally {
        client.release();
      }
    }
  }
}

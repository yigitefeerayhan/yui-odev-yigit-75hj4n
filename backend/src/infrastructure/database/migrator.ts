import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { Logger } from 'pino';

function resolveMigrationsDir(): string {
  const localDir = path.resolve(__dirname, 'migrations');
  if (fs.existsSync(localDir)) {
    return localDir;
  }

  const fallbackDir = path.resolve(process.cwd(), 'src/infrastructure/database/migrations');
  if (fs.existsSync(fallbackDir)) {
    return fallbackDir;
  }

  throw new Error(`Migrations directory not found at ${localDir} or ${fallbackDir}`);
}

export async function runMigrations(pool: Pool, logger?: Logger): Promise<string[]> {
  const migrationsDir = resolveMigrationsDir();
  const client = await pool.connect();
  const appliedNow: string[] = [];

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const existingResult = await client.query<{ version: string }>(
      'SELECT version FROM schema_migrations ORDER BY version ASC',
    );
    const appliedSet = new Set(existingResult.rows.map((r) => r.version));

    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      if (appliedSet.has(file)) {
        continue;
      }

      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
        await client.query('COMMIT');
        appliedNow.push(file);
        logger?.info({ migration: file }, 'Applied database migration');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    return appliedNow;
  } finally {
    client.release();
  }
}

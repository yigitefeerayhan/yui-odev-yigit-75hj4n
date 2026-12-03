import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '..', '.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  API_KEY: z.string().min(8).default('yui-dev-api-key-2026'),
  CORS_ORIGIN: z.string().default('*'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(600),

  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://postgres:postgres@localhost:5432/yui_customer_import'),
  DB_POOL_MAX: z.coerce.number().int().min(2).max(100).default(20),

  UPLOAD_DIR: z.string().default(path.resolve(process.cwd(), 'uploads')),
  MAX_FILE_SIZE_MB: z.coerce.number().int().positive().default(250),
  CSV_CHUNK_SIZE: z.coerce.number().int().min(100).max(20_000).default(2500),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(3),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(30_000).default(1000),
  STALE_JOB_TIMEOUT_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
});

export type EnvConfig = z.infer<typeof envSchema>;

export function loadEnv(overrides?: Partial<Record<keyof EnvConfig, string | number>>): EnvConfig {
  const merged = { ...process.env, ...overrides };
  const parsed = envSchema.safeParse(merged);

  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  return parsed.data;
}

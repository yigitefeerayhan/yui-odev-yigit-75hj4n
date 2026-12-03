import { Pool, types } from 'pg';

// Return PostgreSQL DATE (OID 1082) as raw 'YYYY-MM-DD' string to prevent
// local timezone midnight shifts (e.g., UTC+3 turning 1992-06-15 into 1992-06-14T21:00Z).
types.setTypeParser(1082, (val: string) => val);

export function createDatabasePool(connectionString: string, max: number = 20): Pool {
  return new Pool({
    connectionString,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
}

/**
 * db/index.ts - PostgreSQL connection pool.
 *
 * PostgreSQL only, never SQLite. The product depends on JSONB for per-entity
 * payloads alongside relational integrity (IMPLEMENTATION_PLAN.md).
 *
 * Every query in this codebase is parameterized. There is no helper here that
 * accepts interpolated SQL, deliberately.
 */

import pg from 'pg';

let pool: pg.Pool | undefined;

export function getPool(): pg.Pool {
  if (pool) return pool;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
  }

  pool = new pg.Pool({
    connectionString,
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
  });

  return pool;
}

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<pg.QueryResult<T>> {
  return getPool().query<T>(text, values);
}

export async function closePool(): Promise<void> {
  await pool?.end();
  pool = undefined;
}

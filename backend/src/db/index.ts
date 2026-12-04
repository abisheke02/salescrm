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

// A Postgres `date` is a calendar day, not an instant. pg's default turns it into
// a JS Date at local midnight, and JSON then writes it in UTC: in India
// 2026-12-10 went out as 2026-12-09T18:30:00Z and showed a day early. Keep dates
// as the 'YYYY-MM-DD' text they are.
pg.types.setTypeParser(pg.types.builtins.DATE, (value: string) => value);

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

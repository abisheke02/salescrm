/**
 * db/migrate.ts - Applies SQL migrations in filename order, once each.
 *
 * Run with: npm run migrate
 *
 * Deliberately simple: numbered .sql files, a `schema_migrations` table, no
 * down-migrations. A rollback on a client's live data is a restore-from-backup
 * decision, not a script that runs unattended.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../env.js';
import { closePool, getPool, query } from './index.js';

loadEnv();

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, 'migrations');

/** Arbitrary but fixed: every migrator in this codebase must use the same id. */
const MIGRATION_LOCK = 4_812_007;

export async function migrate(): Promise<string[]> {
  const pool = getPool();
  const client = await pool.connect();
  const applied: string[] = [];

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name       text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    // Serialise migrators. Two app instances starting at the same moment - or
    // two test files - would otherwise both see a migration as pending and both
    // try to apply it. The second waits here, then finds it already done.
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);

    const done = new Set(
      (await client.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map(
        (r) => r.name,
      ),
    );

    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      if (done.has(file)) continue;

      const sql = readFileSync(join(migrationsDir, file), 'utf8');

      // Each migration is one transaction: it applies completely or not at all.
      await client.query('BEGIN');
      try {
        await client.query(sql);
        // Belt and braces alongside the lock: never fail on a re-record.
        await client.query(
          'INSERT INTO schema_migrations (name) VALUES ($1) ON CONFLICT (name) DO NOTHING',
          [file],
        );
        await client.query('COMMIT');
        applied.push(file);
        console.log(`applied ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
      }
    }

    if (applied.length === 0) console.log('no pending migrations');
    return applied;
  } finally {
    // Released explicitly: an advisory lock is held by the session, and a
    // pooled connection goes back into circulation still holding it.
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]).catch(() => {});
    client.release();
  }
}

const isEntryPoint =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isEntryPoint) {
  migrate()
    .then(() => closePool())
    .then(() => process.exit(0))
    .catch(async (err) => {
      console.error(err.message);
      await closePool();
      process.exit(1);
    });
}

void query;

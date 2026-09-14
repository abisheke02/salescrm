/**
 * Migrations must survive two migrators starting at once.
 *
 * This is not hypothetical: it is exactly what happened the first time the
 * integration suite ran against a real database. Two test files started in
 * parallel, both saw 001_init.sql as pending, and the second failed on a
 * duplicate key in schema_migrations.
 *
 * Two app instances booting together on the same droplet would do the same
 * thing, so the fix (a Postgres advisory lock) belongs in the runner, not in
 * the tests.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { query } from '../../src/db/index.js';
import { migrate } from '../../src/db/migrate.js';
import { setupDatabase, teardownDatabase, TEST_DB } from './helpers.js';

const run = TEST_DB ? describe : describe.skip;

run('migrations', () => {
  beforeAll(async () => {
    await setupDatabase();
  }, 60_000);

  afterAll(async () => {
    await teardownDatabase();
  });

  it('is a no-op when everything is already applied', async () => {
    const applied = await migrate();
    expect(applied).toEqual([]);
  });

  it('survives two migrators running at the same time', async () => {
    await expect(Promise.all([migrate(), migrate(), migrate()])).resolves.toBeDefined();
  });

  it('records each migration exactly once', async () => {
    await Promise.all([migrate(), migrate()]);

    const { rows } = await query<{ name: string; n: string }>(
      'SELECT name, count(*)::text AS n FROM schema_migrations GROUP BY name',
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.n, `${row.name} recorded more than once`).toBe('1');
    }
  });

  it('releases the advisory lock, so a pooled connection is not left holding it', async () => {
    await migrate();
    const { rows } = await query<{ count: string }>(
      `SELECT count(*)::text AS count FROM pg_locks
       WHERE locktype = 'advisory' AND objid = 4812007`,
    );
    expect(rows[0].count).toBe('0');
  });
});

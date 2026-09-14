/**
 * Regression test: the first admin must exist even when other users do.
 *
 * The original rule seeded an admin only when the users table was EMPTY. On
 * this project the demo seed ran first, so the table already held a manager and
 * two agents, the rule skipped, and the system had no admin at all - nobody
 * could delete a record, change an integration or issue an API key.
 *
 * The rule that was actually intended: "make sure an admin exists".
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { query } from '../../src/db/index.js';
import { seedFirstAdmin } from '../../src/server.js';
import { verifyPassword } from '../../src/services/auth.js';
import {
  createUser,
  setupDatabase,
  teardownDatabase,
  truncateAll,
  TEST_DB,
} from './helpers.js';

const run = TEST_DB ? describe : describe.skip;

const ENV_KEYS = ['SEED_ADMIN_EMAIL', 'ADMIN_PASSWORD', 'MIN_PASSWORD_LENGTH'] as const;

run('seedFirstAdmin', () => {
  const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

  beforeAll(async () => {
    await setupDatabase();
  }, 60_000);

  afterAll(async () => {
    await teardownDatabase();
  });

  beforeEach(async () => {
    await truncateAll();
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    // A neutral fixture, never a password in real use.
    process.env.SEED_ADMIN_EMAIL = 'first-admin@test.local';
    process.env.ADMIN_PASSWORD = 'a-long-fixture-password';
    delete process.env.MIN_PASSWORD_LENGTH;
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  async function admins() {
    const { rows } = await query<{ email: string; password_hash: string }>(
      `SELECT email, password_hash FROM users WHERE role = 'admin'`,
    );
    return rows;
  }

  it('creates the admin on an empty database', async () => {
    await seedFirstAdmin();
    expect((await admins()).map((a) => a.email)).toEqual(['first-admin@test.local']);
  });

  it('REGRESSION: still creates the admin when non-admin users already exist', async () => {
    await createUser('priya@test.local', 'manager');
    await createUser('karthik@test.local', 'agent');

    await seedFirstAdmin();

    expect((await admins()).map((a) => a.email)).toEqual(['first-admin@test.local']);
  });

  it('uses the configured password, hashed', async () => {
    await seedFirstAdmin();
    const [admin] = await admins();
    expect(admin.password_hash).not.toContain('a-long-fixture-password');
    expect(await verifyPassword('a-long-fixture-password', admin.password_hash)).toBe(true);
  });

  it('does nothing when an admin already exists', async () => {
    await createUser('existing-admin@test.local', 'admin');
    await seedFirstAdmin();
    expect((await admins()).map((a) => a.email)).toEqual(['existing-admin@test.local']);
  });

  it('is safe to run twice', async () => {
    await seedFirstAdmin();
    await seedFirstAdmin();
    expect(await admins()).toHaveLength(1);
  });

  it('does not hijack the seed email if a non-admin already uses it', async () => {
    await createUser('first-admin@test.local', 'agent');
    await expect(seedFirstAdmin()).rejects.toThrow(/already used by a non-admin/);
    expect(await admins()).toHaveLength(0);
  });
});

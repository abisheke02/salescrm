/**
 * tests/integration/helpers.ts - Real database, real SQL.
 *
 * These tests SKIP cleanly when TEST_DATABASE_URL is unset, so `npm test` still
 * passes on a machine without a database. They are not optional though: every
 * SQL path in crud.ts is untested until these run.
 *
 * Set TEST_DATABASE_URL and they execute. It must point at a throwaway
 * database — the suite truncates tables between tests.
 */

import { join } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../../src/config/index.js';
import { loadEnv } from '../../src/env.js';
import { closePool, query } from '../../src/db/index.js';
import { migrate } from '../../src/db/migrate.js';
import { hashPassword } from '../../src/services/auth.js';

const here = dirname(fileURLToPath(import.meta.url));
export const CONFIG_DIR = join(here, '../../src/config');

loadEnv();

export const TEST_DB = process.env.TEST_DATABASE_URL;

export async function setupDatabase(): Promise<void> {
  process.env.DATABASE_URL = TEST_DB;
  loadConfig(CONFIG_DIR);
  await migrate();
}

export async function teardownDatabase(): Promise<void> {
  await closePool();
}

/** Between tests. Order matters: audit_log references users. */
export async function truncateAll(): Promise<void> {
  await query('TRUNCATE audit_log, notes, records, users, routing_state, api_keys, capture_deliveries, hq_outbox RESTART IDENTITY CASCADE');
}

export interface TestUser {
  id: string;
  email: string;
  role: string;
  name: string;
}

export async function createUser(
  email: string,
  role: string,
  name = email,
): Promise<TestUser> {
  const result = await query<{ id: string }>(
    `INSERT INTO users (email, name, role, password_hash)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [email, name, role, await hashPassword('a-long-test-password')],
  );
  return { id: result.rows[0].id, email, role, name };
}

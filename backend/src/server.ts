/**
 * server.ts - Application wiring and boot.
 *
 * Boot order matters:
 *   1. Load and validate config. An invalid bundle stops the process here,
 *      before anything can serve a half-working schema.
 *   2. Verify the signing secret exists. No default, ever.
 *   3. Seed the first admin if the users table is empty, printing a generated
 *      password once.
 *   4. Listen.
 */

import express from 'express';
import { loadEnv } from './env.js';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { authRouter, requireAuth } from './api/auth.js';
import { captureAdminRouter } from './api/captureAdmin.js';
import { leadCaptureRouter } from './api/leadCapture.js';
import { publicFormsRouter } from './api/publicForms.js';
import { usersRouter } from './api/users.js';
import { errorHandler, recordsRouter } from './api/records.js';
import { getRegistry, loadConfig } from './config/index.js';
import { query } from './db/index.js';
import { generatePassword, hashPassword } from './services/auth.js';
import { startHqSyncWorker } from './services/hqSync.js';

loadEnv();

const here = dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();

  // Public, unauthenticated, and mounted BEFORE the 1mb body parser: it carries
  // its own 16kb cap, so a stranger cannot make us buffer a megabyte.
  app.use('/api/public/forms', publicFormsRouter);
  // Same reasoning, with its own 16kb cap and raw-body capture for signatures.
  app.use('/api/capture/v1', leadCaptureRouter);

  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    const registry = getRegistry();
    res.json({
      ok: true,
      entities: [...registry.entities.keys()],
      bundle: registry.metadata?.template_version ?? null,
    });
  });

  app.use('/api/auth', authRouter);

  // requireAuth is applied to the whole router, so a new record route cannot
  // forget it. Public routes get their own router with their own controls.
  // Before the records router, whose /:entity routes would otherwise treat
  // "admin" as an entity name.
  app.use('/api/admin/capture', requireAuth, captureAdminRouter);
  app.use('/api/admin', requireAuth, usersRouter);
  app.use('/api', requireAuth, recordsRouter);

  app.use(errorHandler);
  return app;
}

/**
 * Create the first admin when the users table is empty.
 *
 * The password is RANDOM and printed once. There is no default and no fallback
 * (SECURITY.md 4.1) — a documented default survives into staging and then into
 * something public.
 */
export async function seedFirstAdmin(): Promise<void> {
  // The rule is "an admin must exist", not "the users table must be empty".
  // Keying on an empty table meant any earlier seed - the demo users, an
  // import - left the system with no admin at all.
  const admins = await query<{ count: string }>(
    `SELECT count(*)::text AS count FROM users WHERE role = 'admin'`,
  );
  if (Number(admins.rows[0].count) > 0) return;

  const email = (process.env.SEED_ADMIN_EMAIL || 'admin@example.in').trim().toLowerCase();

  // Never silently promote someone. If the seed address already belongs to a
  // non-admin, stop and say so rather than rewriting their role or password.
  const taken = await query<{ role: string }>('SELECT role FROM users WHERE email = $1', [
    email,
  ]);
  if (taken.rows[0]) {
    throw new Error(
      `No admin exists, but ${email} is already used by a non-admin (${taken.rows[0].role}). ` +
        'Set SEED_ADMIN_EMAIL to a different address.',
    );
  }

  const password = process.env.ADMIN_PASSWORD || generatePassword();
  const generated = !process.env.ADMIN_PASSWORD;

  await query(
    `INSERT INTO users (email, name, role, password_hash) VALUES ($1, $2, 'admin', $3)`,
    [email, 'Administrator', await hashPassword(password)],
  );

  console.log('\n─── first admin created ───');
  console.log(`  email:    ${email}`);
  if (generated) {
    console.log(`  password: ${password}`);
    console.log('  This is shown ONCE. Store it in a password manager now.');
  } else {
    console.log('  password: from ADMIN_PASSWORD');
  }
  console.log('───────────────────────────\n');
}

async function main(): Promise<void> {
  const configDir = process.env.CONFIG_DIR || join(here, 'config');
  const registry = loadConfig(configDir);
  console.log(`config loaded: ${registry.entities.size} entities`);

  // Fail fast if the signing secret is missing, rather than at first login.
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is not set. Refusing to start.');
  }

  await seedFirstAdmin();

  // Deals → HQ: retries anything HQ did not take the first time (off unless HQ_* is set).
  startHqSyncWorker();

  const port = Number(process.env.PORT ?? 4000);
  createApp().listen(port, () => {
    console.log(`listening on http://localhost:${port}`);
  });
}

const isEntryPoint =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isEntryPoint) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

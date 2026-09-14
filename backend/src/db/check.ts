/**
 * db/check.ts - Can we reach PostgreSQL, and may this user do what we need?
 *
 *   npm run db:check
 *
 * Answers the three questions that block everything else, in order: does the
 * connection work, can this user create databases, and do ours exist yet. It
 * creates them if it can.
 *
 * Prints no secrets.
 */

import pg from 'pg';
import { loadEnv } from '../env.js';

loadEnv();

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set in backend/.env`);
  return value;
}

const url = new URL(required('DATABASE_URL'));
const devDb = url.pathname.replace(/^\//, '');
const testDb = new URL(required('TEST_DATABASE_URL')).pathname.replace(/^\//, '');

const base = {
  host: url.hostname,
  port: Number(url.port || 5432),
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  connectionTimeoutMillis: 8000,
};

async function tryConnect(database: string): Promise<pg.Client | null> {
  const client = new pg.Client({ ...base, database });
  try {
    await client.connect();
    return client;
  } catch (err) {
    console.log(`  "${database}": ${(err as Error).message}`);
    await client.end().catch(() => {});
    return null;
  }
}

async function main(): Promise<void> {
  console.log(`host      ${base.host}:${base.port}`);
  console.log(`user      ${base.user}`);
  console.log(`wanted    ${devDb}, ${testDb}\n`);

  // Our databases may not exist yet, so connect to a maintenance one first.
  const client = (await tryConnect('postgres')) ?? (await tryConnect(devDb));
  if (!client) {
    console.log('\nRESULT: cannot connect. Check the password, the user, or the port.');
    process.exit(1);
  }

  const { rows } = await client.query(`
    SELECT current_database() AS db,
           current_user       AS who,
           version()          AS version,
           (SELECT rolcreatedb FROM pg_roles WHERE rolname = current_user) AS can_create_db,
           (SELECT rolsuper    FROM pg_roles WHERE rolname = current_user) AS is_super
  `);
  const info = rows[0];

  console.log('CONNECTED');
  console.log(`  server         ${String(info.version).split(',')[0]}`);
  console.log(`  connected to   ${info.db}`);
  console.log(`  as             ${info.who}`);
  console.log(`  can create db  ${info.can_create_db}`);
  console.log(`  superuser      ${info.is_super}\n`);

  const existing = await client.query<{ datname: string }>(
    'SELECT datname FROM pg_database WHERE datname = ANY($1)',
    [[devDb, testDb]],
  );
  const have = new Set(existing.rows.map((r) => r.datname));
  console.log(`  ${devDb}   ${have.has(devDb) ? 'exists' : 'missing'}`);
  console.log(`  ${testDb}  ${have.has(testDb) ? 'exists' : 'missing'}`);

  const missing = [devDb, testDb].filter((d) => !have.has(d));

  if (missing.length > 0 && !info.can_create_db && !info.is_super) {
    console.log(
      `\nRESULT: connected, but "${info.who}" cannot create databases.` +
        `\nAsk a superuser to run:` +
        missing.map((d) => `\n  CREATE DATABASE "${d}" OWNER ${info.who};`).join(''),
    );
    await client.end();
    process.exit(2);
  }

  for (const db of missing) {
    // The name comes from our own .env, never from a request.
    await client.query(`CREATE DATABASE "${db}"`);
    console.log(`  created ${db}`);
  }

  console.log('\nRESULT: ready. Next: npm run migrate');
  await client.end();
}

main().catch(async (err) => {
  console.error(`\nFAILED: ${err.message}`);
  process.exit(1);
});

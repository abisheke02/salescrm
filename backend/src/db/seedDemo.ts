/**
 * db/seedDemo.ts - Loads the two-agent demo scenario into a REAL database.
 *
 *   npm run seed:demo
 *
 * Same scenario as the frontend mock, so the running system can be checked the
 * same way: Karthik owns 8 leads, Divya owns 20, 4 are unassigned, and Priya
 * (manager) sees all 32. Log in as each and compare.
 *
 * Refuses to run when NODE_ENV=production. Fake data only (SECURITY.md 4.3):
 * fake names, and phone numbers in the unallocated +91 90000 07xxx block.
 *
 * Passwords are generated and printed ONCE. There is no default password
 * (SECURITY.md 4.1), not even for demo accounts, because a known demo password
 * is how a demo login ends up working on a deployed system.
 *
 * Idempotent: users are matched by email, and each block of leads is skipped if
 * its phone range is already present, so running it twice does not duplicate.
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEntity, loadConfig } from '../config/index.js';
import type { Actor } from '../middleware/rbac.js';
import { generatePassword, hashPassword } from '../services/auth.js';
import * as crud from '../services/crud.js';
import { loadEnv } from '../env.js';
import { closePool, query } from './index.js';
import { migrate } from './migrate.js';

loadEnv();

const here = dirname(fileURLToPath(import.meta.url));

interface DemoUser {
  key: 'priya' | 'karthik' | 'divya';
  email: string;
  name: string;
  role: string;
}

const DEMO_USERS: DemoUser[] = [
  { key: 'priya', email: 'priya@demo.example.in', name: 'Priya R.', role: 'manager' },
  { key: 'karthik', email: 'karthik@demo.example.in', name: 'Karthik S.', role: 'agent' },
  { key: 'divya', email: 'divya@demo.example.in', name: 'Divya M.', role: 'agent' },
];

/** Each block owns a distinct phone range, which is also how re-runs are detected. */
const BLOCKS: {
  label: string;
  owner: DemoUser['key'] | null;
  count: number;
  phoneBase: number;
  prefix: string;
  nameOffset: number;
}[] = [
  { label: "Karthik's 8", owner: 'karthik', count: 8, phoneBase: 7001, prefix: '+9190000070', nameOffset: 0 },
  { label: "Divya's 20", owner: 'divya', count: 20, phoneBase: 7101, prefix: '+9190000071', nameOffset: 5 },
  { label: '4 unassigned', owner: null, count: 4, phoneBase: 7201, prefix: '+9190000072', nameOffset: 11 },
];

const FIRST = [
  'Aarav', 'Bhavya', 'Charan', 'Deepika', 'Eshwar', 'Farah', 'Gokul', 'Harini',
  'Ishaan', 'Janani', 'Kiran', 'Lavanya', 'Manoj', 'Nandini', 'Omkar', 'Pooja',
  'Ravi', 'Swathi', 'Tarun', 'Uma',
];
const LAST = ['Raman', 'Iyer', 'Nair', 'Reddy', 'Pillai', 'Shetty', 'Menon', 'Rao', 'Das', 'Krishnan'];

/** Spreads each book across all four lead types. */
const ROTATION: { entity: string; data: Record<string, unknown> }[] = [
  { entity: 'gym-lead', data: { interested_in: 'membership', preferred_timing: 'evening' } },
  { entity: 'restaurant-lead', data: { enquiry_type: 'table_booking', party_size: 4 } },
  { entity: 'real-estate-lead', data: { intent: 'buy', property_type: 'apartment', locality: 'Velachery' } },
  { entity: 'general-lead', data: {} },
];

async function ensureUser(
  user: DemoUser,
): Promise<{ id: string; password?: string }> {
  const existing = await query<{ id: string }>('SELECT id FROM users WHERE email = $1', [
    user.email,
  ]);
  if (existing.rows[0]) return { id: existing.rows[0].id };

  const password = generatePassword();
  const inserted = await query<{ id: string }>(
    `INSERT INTO users (email, name, role, password_hash)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [user.email, user.name, user.role, await hashPassword(password)],
  );
  return { id: inserted.rows[0].id, password };
}

async function blockExists(prefix: string): Promise<boolean> {
  const result = await query<{ count: string }>(
    `SELECT count(*)::text AS count FROM records
     WHERE phone LIKE $1 AND deleted_at IS NULL`,
    [`${prefix}%`],
  );
  return Number(result.rows[0].count) > 0;
}

async function countOwned(ownerId: string | null): Promise<number> {
  const result = ownerId
    ? await query<{ count: string }>(
        `SELECT count(*)::text AS count FROM records WHERE owner_id = $1 AND deleted_at IS NULL`,
        [ownerId],
      )
    : await query<{ count: string }>(
        `SELECT count(*)::text AS count FROM records WHERE owner_id IS NULL AND deleted_at IS NULL`,
      );
  return Number(result.rows[0].count);
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to load demo data with NODE_ENV=production.');
  }

  loadConfig(process.env.CONFIG_DIR || join(here, '../config'));
  await migrate();

  const ids: Record<string, string> = {};
  const newPasswords: { email: string; role: string; password: string }[] = [];

  for (const user of DEMO_USERS) {
    const result = await ensureUser(user);
    ids[user.key] = result.id;
    if (result.password) {
      newPasswords.push({ email: user.email, role: user.role, password: result.password });
    }
  }

  // The manager creates every lead. Owners are set explicitly, so the creator
  // scope default never applies here.
  const manager: Actor & { name?: string } = {
    id: ids.priya,
    role: 'manager',
    name: 'Priya R.',
  };

  for (const block of BLOCKS) {
    if (await blockExists(block.prefix)) {
      console.log(`skip   ${block.label}: already loaded`);
      continue;
    }

    for (let i = 0; i < block.count; i += 1) {
      const slot = ROTATION[i % ROTATION.length];
      const config = getEntity(slot.entity);
      if (!config) throw new Error(`Entity "${slot.entity}" is not in the loaded config`);

      const n = block.nameOffset + i;
      await crud.create(config, manager, {
        full_name: `${FIRST[n % FIRST.length]} ${LAST[(n * 3) % LAST.length]}`,
        phone: `+91900000${block.phoneBase + i}`,
        source: ['web_form', 'whatsapp', 'referral'][i % 3],
        status: i % 2 === 0 ? 'new' : 'contacted',
        // The intake rules: an open stage has a follow-up date, a referral names who referred.
        ...(i % 2 === 0 ? {} : { next_follow_up: new Date(Date.now() + (i % 7) * 86_400_000).toISOString().slice(0, 10) }),
        ...(i % 3 === 2 ? { referred_by: 'An existing client' } : {}),
        ...(block.owner ? { owner_id: ids[block.owner] } : {}),
        ...slot.data,
      });
    }
    console.log(`loaded ${block.label}`);
  }

  console.log('\n─── who owns what ───');
  console.log(`  Karthik S. (agent)    ${await countOwned(ids.karthik)}`);
  console.log(`  Divya M.   (agent)    ${await countOwned(ids.divya)}`);
  console.log(`  unassigned            ${await countOwned(null)}`);
  console.log('  Priya R. (manager) sees all of the above.');

  if (newPasswords.length > 0) {
    console.log('\n─── demo logins — shown ONCE, not stored anywhere ───');
    for (const entry of newPasswords) {
      console.log(`  ${entry.role.padEnd(8)} ${entry.email.padEnd(26)} ${entry.password}`);
    }
  } else {
    console.log('\nDemo users already existed; their passwords are unchanged and not shown.');
  }
}

const isEntryPoint =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isEntryPoint) {
  main()
    .then(() => closePool())
    .then(() => process.exit(0))
    .catch(async (err) => {
      console.error(err.message);
      await closePool();
      process.exit(1);
    });
}

/**
 * scripts/checkScope.ts - Checks the two-agent scenario against the mock API.
 *
 *   node ../backend/node_modules/tsx/dist/cli.mjs scripts/checkScope.ts
 *
 * Calls the same functions the UI calls (src/mocks/server.ts), as each user in
 * turn, and exits non-zero if anyone can see a lead they should not. The real
 * backend has the same scenario as integration tests
 * (backend/tests/integration/multiUser.test.ts); this is the mock's half.
 *
 * Expected: Karthik 8, Divya 20, Priya (manager) 32.
 */

import { mockServer, setActor } from '../src/mocks/server';

const LEAD_TYPES = ['general-lead', 'gym-lead', 'restaurant-lead', 'real-estate-lead'];
const USERS = { priya: 'u1', karthik: 'u2', divya: 'u3' } as const;

interface Result {
  name: string;
  ok: boolean;
  detail: string;
}
const results: Result[] = [];

function check(name: string, ok: boolean, detail = ''): void {
  results.push({ name, ok, detail });
}

/** The HTTP-style status a call ends in: 200, or whatever it threw. */
async function statusOf(fn: () => Promise<unknown>): Promise<number> {
  try {
    await fn();
    return 200;
  } catch (err) {
    return (err as { status?: number }).status ?? 500;
  }
}

/** Every lead this user can see, across all four lead types. */
async function everything(userId: string): Promise<{ total: number; owners: Set<string> }> {
  setActor(userId);
  let total = 0;
  const owners = new Set<string>();
  for (const type of LEAD_TYPES) {
    const page = await mockServer.list(type, { pageSize: 500 });
    if (page.total !== page.rows.length) {
      check(`${userId} ${type}: total matches rows`, false, `total ${page.total}, rows ${page.rows.length}`);
    }
    total += page.total;
    for (const row of page.rows) owners.add(row.owner_id ?? 'unassigned');
  }
  return { total, owners };
}

async function main(): Promise<void> {
  // --- who sees what ------------------------------------------------------
  const karthik = await everything(USERS.karthik);
  check('Karthik sees exactly 8 leads', karthik.total === 8, `saw ${karthik.total}`);
  check(
    'Karthik sees only his own',
    [...karthik.owners].every((o) => o === USERS.karthik),
    `owners seen: ${[...karthik.owners].join(', ')}`,
  );

  const divya = await everything(USERS.divya);
  check('Divya sees exactly 20 leads', divya.total === 20, `saw ${divya.total}`);
  check(
    'Divya sees only her own',
    [...divya.owners].every((o) => o === USERS.divya),
    `owners seen: ${[...divya.owners].join(', ')}`,
  );

  const priya = await everything(USERS.priya);
  check('Priya (manager) sees all 32', priya.total === 32, `saw ${priya.total}`);
  check('Priya sees the unassigned leads', priya.owners.has('unassigned'));

  // --- the ways around the filter that must not work -----------------------
  setActor(USERS.priya);
  const gym = await mockServer.list('gym-lead', { pageSize: 500 });
  const divyasLead = gym.rows.find((r) => r.owner_id === USERS.divya);
  const karthiksLead = gym.rows.find((r) => r.owner_id === USERS.karthik);
  if (!divyasLead || !karthiksLead) throw new Error('Seed data is missing a gym lead per agent');

  setActor(USERS.karthik);
  check(
    "Karthik opening Divya's lead gets 404",
    (await statusOf(() => mockServer.get('gym-lead', divyasLead.id))) === 404,
  );
  check(
    "Karthik editing Divya's lead gets 404",
    (await statusOf(() =>
      mockServer.update('gym-lead', divyasLead.id, { full_name: 'Hijacked' }),
    )) === 404,
  );
  check(
    'Karthik filtering by owner = Divya sees nothing',
    (await mockServer.list('gym-lead', { owner_id: USERS.divya })).total === 0,
  );
  check(
    "Karthik searching Divya's lead by name sees nothing",
    (await mockServer.list('gym-lead', { search: divyasLead.full_name })).total === 0,
  );
  check(
    "Karthik reading Divya's lead history gets 404",
    (await statusOf(() => mockServer.listAudit(divyasLead.id))) === 404,
  );
  check(
    'Karthik reading the full audit log gets 403',
    (await statusOf(() => mockServer.listAudit())) === 403,
  );
  check(
    'Karthik building a broadcast audience gets 403',
    (await statusOf(() =>
      mockServer.previewAudience({ entityKey: 'gym-lead', filters: [] }, 'whatsapp'),
    )) === 403,
  );
  check(
    'Karthik reading broadcast recipients gets 403',
    (await statusOf(() => mockServer.listDeliveryRows('b1'))) === 403,
  );
  check(
    'Karthik reading consent records gets 403',
    (await statusOf(() => mockServer.listConsent())) === 403,
  );

  const report = await mockServer.pipelineReport('gym-lead');
  const reportTotal = report.reduce((sum, row) => sum + row.count, 0);
  const karthikGym = (await mockServer.list('gym-lead', { pageSize: 500 })).total;
  check(
    "Karthik's reports count only his leads",
    reportTotal === karthikGym,
    `report ${reportTotal}, list ${karthikGym}`,
  );

  setActor(USERS.divya);
  check(
    "Divya opening Karthik's lead gets 404",
    (await statusOf(() => mockServer.get('gym-lead', karthiksLead.id))) === 404,
  );

  // --- creating ----------------------------------------------------------
  setActor(USERS.karthik);
  const created = await mockServer.create('general-lead', {
    full_name: 'Walk-in Test',
    phone: '+919000007999',
    source: 'walk_in',
    status: 'new',
  });
  check(
    'A lead Karthik creates with no owner is his',
    created.owner_id === USERS.karthik,
    `owner was ${created.owner_id}`,
  );
  const after = await everything(USERS.karthik);
  check('...and it stays in his list (8 -> 9)', after.total === 9, `saw ${after.total}`);

  // --- report --------------------------------------------------------------
  const width = Math.max(...results.map((r) => r.name.length));
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name.padEnd(width)}  ${r.ok ? '' : r.detail}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

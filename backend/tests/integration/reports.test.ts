/**
 * Reports against a real database.
 *
 * The Reports page crashed because its numbers came from the in-memory mock
 * while its entity list came from the real API. The fix moved the counts to
 * SQL - and the thing that matters most about a report is that it applies the
 * SAME row scope as the list. An agent's pipeline chart must count their own
 * leads only; a report is otherwise the easiest way around own-only visibility.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getEntity } from '../../src/config/index.js';
import { query } from '../../src/db/index.js';
import type { Actor } from '../../src/middleware/rbac.js';
import * as crud from '../../src/services/crud.js';
import {
  createUser,
  setupDatabase,
  teardownDatabase,
  truncateAll,
  TEST_DB,
  type TestUser,
} from './helpers.js';

const run = TEST_DB ? describe : describe.skip;

run('reports against a real database', () => {
  let priya: TestUser;
  let karthik: TestUser;
  let divya: TestUser;

  const gym = () => getEntity('gym-lead')!;
  const as = (u: TestUser): Actor & { name?: string } => ({ id: u.id, role: u.role, name: u.name });

  let phone = 7001;
  async function lead(owner: TestUser | null, status: string, source: string) {
    phone += 1;
    return crud.create(gym(), as(priya), {
      full_name: `Lead ${phone}`,
      phone: `+91900000${phone}`,
      interested_in: 'membership',
      status,
      source,
      // Open stages need a follow-up date, and a referral names who referred.
      ...(status !== 'new' ? { next_follow_up: '2026-12-10' } : {}),
      ...(source === 'referral' ? { referred_by: 'A customer' } : {}),
      ...(owner ? { owner_id: owner.id } : {}),
    });
  }

  const total = (rows: { count: number }[]) => rows.reduce((sum, r) => sum + r.count, 0);
  const countOf = (rows: { stage: string; count: number }[], stage: string) =>
    rows.find((r) => r.stage === stage)?.count ?? 0;

  beforeAll(async () => {
    await setupDatabase();
  }, 60_000);

  afterAll(async () => {
    await teardownDatabase();
  });

  beforeEach(async () => {
    await truncateAll();
    phone = 7001;
    priya = await createUser('priya@test.local', 'manager', 'Priya');
    karthik = await createUser('karthik@test.local', 'agent', 'Karthik');
    divya = await createUser('divya@test.local', 'agent', 'Divya');

    // Karthik: 3 new + 2 contacted. Divya: 4 new. Unassigned: 1 new.
    for (let i = 0; i < 3; i += 1) await lead(karthik, 'new', 'web_form');
    for (let i = 0; i < 2; i += 1) await lead(karthik, 'contacted', 'referral');
    for (let i = 0; i < 4; i += 1) await lead(divya, 'new', 'whatsapp');
    await lead(null, 'new', 'walk_in');
  }, 60_000);

  // --- pipeline ------------------------------------------------------------

  it('counts every lead for a manager', async () => {
    const rows = await crud.pipelineCounts(gym(), as(priya));
    expect(total(rows)).toBe(10);
    expect(countOf(rows, 'new')).toBe(8);
    expect(countOf(rows, 'contacted')).toBe(2);
  });

  it("counts ONLY the agent's own leads - the same scope as the list", async () => {
    const karthiks = await crud.pipelineCounts(gym(), as(karthik));
    expect(total(karthiks)).toBe(5);
    expect(countOf(karthiks, 'new')).toBe(3);
    expect(countOf(karthiks, 'contacted')).toBe(2);

    const divyas = await crud.pipelineCounts(gym(), as(divya));
    expect(total(divyas)).toBe(4);
  });

  it('matches the list total exactly, for every role', async () => {
    for (const user of [priya, karthik, divya]) {
      const report = total(await crud.pipelineCounts(gym(), as(user)));
      const list = (await crud.list(gym(), as(user), { pageSize: 200 })).total;
      expect(report, `${user.email}: report and list disagree`).toBe(list);
    }
  });

  it('returns every configured stage, including empty ones, in pipeline order', async () => {
    const rows = await crud.pipelineCounts(gym(), as(priya));
    expect(rows.map((r) => r.stage)).toEqual(gym().pipeline.stages.map((s) => s.value));
    expect(countOf(rows, 'joined')).toBe(0);
  });

  it('shows records whose status is no longer in the pipeline, instead of dropping them', async () => {
    const orphan = await lead(karthik, 'new', 'manual');
    await query(`UPDATE records SET status = 'legacy_stage' WHERE id = $1`, [orphan.id]);

    const rows = await crud.pipelineCounts(gym(), as(priya));
    expect(countOf(rows, '_other')).toBe(1);
    // Nothing silently disappears from the total.
    expect(total(rows)).toBe(11);
  });

  // --- sources -------------------------------------------------------------

  it('counts sources for a manager, largest first', async () => {
    const rows = await crud.sourceCounts(gym(), as(priya));
    expect(rows[0]).toEqual({ source: 'whatsapp', count: 4 });
    expect(total(rows)).toBe(10);
  });

  it("scopes sources to the agent's own leads", async () => {
    const rows = await crud.sourceCounts(gym(), as(karthik));
    expect(total(rows)).toBe(5);
    expect(rows.find((r) => r.source === 'whatsapp')).toBeUndefined();
  });

  it('never counts soft-deleted records', async () => {
    const gone = await lead(karthik, 'new', 'manual');
    // Managers may not delete on this entity; admins can.
    const admin = await createUser('admin@test.local', 'admin', 'Admin');
    await crud.remove(gym(), as(admin), gone.id);
    expect(total(await crud.pipelineCounts(gym(), as(priya)))).toBe(10);
  });
});

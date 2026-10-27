/**
 * Dashboard numbers against a real database.
 *
 * Like reports, the dashboard must count in the caller's row scope: an agent's
 * "overdue" is their own overdue follow-ups, never the team's.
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

// "Today" is the DATABASE's date (CURRENT_DATE), not Node's UTC date: just after
// midnight in India the two differ, and the code under test uses the database's.
let dbToday = '';
const day = (offset: number) => {
  const d = new Date(`${dbToday}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

run('dashboard against a real database', () => {
  let priya: TestUser;
  let karthik: TestUser;

  const gym = () => getEntity('gym-lead')!;
  const as = (u: TestUser): Actor & { name?: string } => ({ id: u.id, role: u.role, name: u.name });

  let phone = 8001;
  async function lead(owner: TestUser, status: string, followUp?: string) {
    phone += 1;
    // Creating straight into a terminal stage is refused by design, so closed
    // leads are created open and then closed in SQL.
    const closed = status === 'joined' || status === 'lost';
    const created = await crud.create(gym(), as(priya), {
      full_name: `Lead ${phone}`,
      phone: `+91900000${phone}`,
      interested_in: 'membership',
      status: closed ? 'new' : status,
      source: 'web_form',
      owner_id: owner.id,
      ...(followUp ? { next_follow_up: followUp } : {}),
    });
    if (closed) await query('UPDATE records SET status = $1 WHERE id = $2', [status, created.id]);
    return created;
  }

  beforeAll(async () => {
    await setupDatabase();
    dbToday = (await query<{ d: string }>("SELECT to_char(CURRENT_DATE, 'YYYY-MM-DD') AS d")).rows[0].d;
  }, 60_000);

  afterAll(async () => {
    await teardownDatabase();
  });

  beforeEach(async () => {
    await truncateAll();
    phone = 8001;
    priya = await createUser('priya@test.local', 'manager', 'Priya');
    karthik = await createUser('karthik@test.local', 'agent', 'Karthik');
    const divya = await createUser('divya@test.local', 'agent', 'Divya');

    // Karthik: 1 overdue, 1 due today, 1 future, 1 joined, 1 lost (overdue but closed).
    await lead(karthik, 'new', day(-3));
    await lead(karthik, 'contacted', day(0));
    await lead(karthik, 'new', day(5));
    await lead(karthik, 'joined', day(-2));
    await lead(karthik, 'lost', day(-1));
    // Divya: 2 overdue.
    await lead(divya, 'new', day(-1));
    await lead(divya, 'new', day(-4));
  }, 60_000);

  it('counts the whole team for a manager', async () => {
    const s = await crud.dashboardSummary(gym(), as(priya));
    expect(s.total).toBe(7);
    expect(s.won).toBe(1);
    expect(s.lost).toBe(1);
    expect(s.open).toBe(5);
    expect(s.newThisWeek).toBe(7);
  });

  it('counts overdue and due-today on open leads only', async () => {
    const s = await crud.dashboardSummary(gym(), as(priya));
    // Karthik 1 + Divya 2. The joined and lost leads have past dates but are closed.
    expect(s.overdue).toBe(3);
    expect(s.dueToday).toBe(1);
  });

  it("scopes an agent to their own leads", async () => {
    const s = await crud.dashboardSummary(gym(), as(karthik));
    expect(s.total).toBe(5);
    expect(s.overdue).toBe(1);
    expect(s.dueToday).toBe(1);
    expect(s.won).toBe(1);
  });
});

run('follow-ups against a real database', () => {
  let priya: TestUser;
  let karthik: TestUser;
  let divya: TestUser;

  const gym = () => getEntity('gym-lead')!;
  const as = (u: TestUser): Actor & { name?: string } => ({ id: u.id, role: u.role, name: u.name });

  let phone = 9001;
  async function lead(owner: TestUser, followUp: string | null, closed = false) {
    phone += 1;
    const created = await crud.create(gym(), as(priya), {
      full_name: `Lead ${phone}`,
      phone: `+91900000${phone}`,
      interested_in: 'membership',
      status: 'new',
      source: 'web_form',
      owner_id: owner.id,
      ...(followUp ? { next_follow_up: followUp } : {}),
    });
    if (closed) await query("UPDATE records SET status = 'lost' WHERE id = $1", [created.id]);
    return created;
  }

  beforeAll(async () => {
    await setupDatabase();
    dbToday = (await query<{ d: string }>("SELECT to_char(CURRENT_DATE, 'YYYY-MM-DD') AS d")).rows[0].d;
  }, 60_000);

  afterAll(async () => {
    await teardownDatabase();
  });

  beforeEach(async () => {
    await truncateAll();
    phone = 9001;
    priya = await createUser('priya@test.local', 'manager', 'Priya');
    karthik = await createUser('karthik@test.local', 'agent', 'Karthik');
    divya = await createUser('divya@test.local', 'agent', 'Divya');

    await lead(karthik, day(-2)); // overdue
    await lead(karthik, day(0)); // today
    await lead(karthik, day(3)); // this week
    await lead(karthik, day(30)); // too far out
    await lead(karthik, null); // no date
    await lead(karthik, day(-1), true); // closed: never listed
    await lead(divya, day(1));
  }, 60_000);

  it('lists overdue, today and the next 7 days, soonest first', async () => {
    const rows = await crud.followUps(gym(), as(priya));
    expect(rows.map((r) => r.next_follow_up)).toEqual([day(-2), day(0), day(1), day(3)]);
  });

  it('leaves out closed, undated and far-off leads', async () => {
    const rows = await crud.followUps(gym(), as(priya));
    expect(rows).toHaveLength(4);
  });

  it("shows an agent only their own", async () => {
    const rows = await crud.followUps(gym(), as(karthik));
    expect(rows.map((r) => r.next_follow_up)).toEqual([day(-2), day(0), day(3)]);
    expect(rows.every((r) => r.owner_id === karthik.id)).toBe(true);
  });
});

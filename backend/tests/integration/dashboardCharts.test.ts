/**
 * Dashboard charts (dashboard.yaml): monthly totals, payments by age, and the
 * funnel steps, against a real database in the viewer's row scope.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getEntity, getRegistry } from '../../src/config/index.js';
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

/** yyyy-mm-dd, `days` from today in the business time zone. */
function day(days: number): string {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

run('dashboard charts', () => {
  let priya: TestUser;
  let karthik: TestUser;
  const e = (key: string) => getEntity(key)!;
  const as = (u: TestUser): Actor & { name?: string } => ({ id: u.id, role: u.role, name: u.name });

  beforeAll(async () => {
    await setupDatabase();
  }, 60_000);

  afterAll(async () => {
    await teardownDatabase();
  });

  beforeEach(async () => {
    await truncateAll();
    priya = await createUser('priya@test.local', 'manager', 'Priya');
    karthik = await createUser('karthik@test.local', 'agent', 'Karthik');
  }, 60_000);

  it('ships a dashboard.yaml with all three charts', () => {
    const d = getRegistry().dashboard!;
    expect(d.funnel?.steps.length).toBeGreaterThan(1);
    expect(d.trend?.entity).toBe('order');
    expect(d.ageing?.entity).toBe('invoice');
  });

  it('sums order value per month, 12 months with empty ones as zero, active only', async () => {
    const order = (value: number, order_date: string, status = 'active') =>
      crud.create(e('order'), as(priya), { full_name: `O ${value}`, value, order_date, status });
    await order(100000, day(0));
    await order(50000, day(0));
    await order(999, day(0), 'cancelled');
    await order(70000, day(-400)); // outside the 12 months

    const months = await crud.monthlyTotals(e('order'), as(priya), {
      field: 'value',
      dateField: 'order_date',
      status: ['active'],
      months: 12,
    });
    expect(months).toHaveLength(12);
    expect(months[11]).toMatchObject({ month: day(0).slice(0, 7), value: 150000, count: 2 });
    expect(months.slice(0, 11).every((m) => m.value === 0)).toBe(true);
  });

  it('buckets unpaid balances by days past due', async () => {
    const inv = (due: number, amount: number, extra: Record<string, unknown> = {}) =>
      crud.create(e('invoice'), as(priya), {
        invoice_date: day(-120),
        due_date: day(due),
        amount,
        gst_applied: false,
        status: 'sent',
        ...extra,
      });
    await inv(10, 1000); // not yet due
    await inv(-10, 2000); // 1-30
    await inv(-45, 3000); // 31-60
    await inv(-100, 4000); // 90+
    await inv(-100, 5000, { paid_amount: 5000 }); // nothing owed
    await inv(-100, 6000, { status: 'draft' }); // not billed yet

    const buckets = await crud.ageing(e('invoice'), as(priya), {
      amountField: 'balance_due',
      dueField: 'due_date',
      status: ['sent', 'part_paid'],
    });
    expect(buckets.map((b) => b.amount)).toEqual([1000, 2000, 3000, 0, 4000]);
    expect(buckets.map((b) => b.count)).toEqual([1, 1, 1, 0, 1]);
  });

  it('counts funnel steps by current stage, in the viewer scope', async () => {
    const steps = getRegistry().dashboard!.funnel!.steps;
    let n = 0;
    const lead = (status: string, owner: TestUser) =>
      crud.create(e('general-lead'), as(owner), {
        full_name: `L${n}`,
        phone: `+9190000${String(80000 + n++)}`,
        source: 'manual',
        status,
        next_follow_up: day(5),
      });
    await lead('new', priya);
    await lead('qualified', priya);
    await lead('new', karthik);

    const first = await crud.kpis(e('general-lead'), as(priya), [steps[0]]);
    const qualified = await crud.kpis(e('general-lead'), as(priya), [steps[1]]);
    expect(first[0].value).toBe(3);
    expect(qualified[0].value).toBe(1);
    // An agent's funnel counts only their own enquiries.
    expect((await crud.kpis(e('general-lead'), as(karthik), [steps[0]]))[0].value).toBe(1);
  });
});

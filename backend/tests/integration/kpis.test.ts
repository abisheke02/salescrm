/**
 * Stat cards (`kpis` config) and the Open / Converted / Lost tabs, against a
 * real database, through the real Visionnex config.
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

run('stat cards and list tabs', () => {
  let priya: TestUser;
  let karthik: TestUser;
  const e = (key: string) => getEntity(key)!;
  const as = (u: TestUser): Actor & { name?: string } => ({ id: u.id, role: u.role, name: u.name });
  const card = (rows: crud.KpiValue[], label: string) => rows.find((r) => r.label === label)!;
  let n = 0;
  const lead = (extra: Record<string, unknown> = {}, owner?: TestUser) => ({
    full_name: `Lead ${n}`,
    phone: `+9190000${String(70000 + n++)}`,
    source: 'manual',
    ...(owner ? { owner_id: owner.id } : {}),
    ...extra,
  });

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

  it('counts enquiries per card and works out the conversion rate', async () => {
    const a = await crud.create(e('general-lead'), as(priya), lead({ status: 'qualified', next_follow_up: '2099-01-01' }));
    await crud.create(e('general-lead'), as(priya), lead({ status: 'proposal', next_follow_up: '2099-01-01' }));
    await crud.create(e('general-lead'), as(priya), lead());
    await crud.create(e('general-lead'), as(priya), lead());
    await query(`UPDATE records SET status = 'won' WHERE id = $1`, [a.id]);

    const rows = await crud.kpis(e('general-lead'), as(priya));
    expect(card(rows, 'New this month').value).toBe(4);
    expect(card(rows, 'Interested').value).toBe(1);
    expect(card(rows, 'Converted').value).toBe(1);
    expect(card(rows, 'Conversion rate')).toMatchObject({ value: 25, format: 'percent' });
  });

  it('counts follow-ups due today or earlier, only on open records', async () => {
    await crud.create(e('general-lead'), as(priya), lead({ next_follow_up: '2020-01-01' }));
    await crud.create(e('general-lead'), as(priya), lead({ next_follow_up: '2099-01-01' }));
    const rows = await crud.kpis(e('general-lead'), as(priya));
    expect(card(rows, 'Due for follow-up').value).toBe(1);
  });

  it('sums money, and counts overdue invoices by their due date', async () => {
    const base = { invoice_date: '2026-12-01', status: 'sent' };
    await crud.create(e('invoice'), as(priya), { ...base, due_date: '2020-01-01', amount: 100000 });
    await crud.create(e('invoice'), as(priya), { ...base, due_date: '2099-01-01', amount: 50000 });
    await crud.create(e('invoice'), as(priya), { ...base, status: 'draft', due_date: '2020-01-01', amount: 7 });
    const rows = await crud.kpis(e('invoice'), as(priya));
    expect(card(rows, 'Balance due')).toMatchObject({ value: 177000, format: 'currency' });
    expect(card(rows, 'Overdue amount').value).toBe(118000);
    expect(card(rows, 'Overdue invoices').value).toBe(1);
    expect(card(rows, 'Drafts to check').value).toBe(1);
  });

  it('keeps an agent to their own records', async () => {
    await crud.create(e('general-lead'), as(priya), lead({}, priya));
    await crud.create(e('general-lead'), as(karthik), lead());
    const rows = await crud.kpis(e('general-lead'), as(karthik));
    expect(card(rows, 'New this month').value).toBe(1);
  });

  it('adds six weekly values to a card with spark, this week last', async () => {
    await crud.create(e('general-lead'), as(priya), lead());
    await crud.create(e('general-lead'), as(priya), lead());
    const a = await crud.create(e('general-lead'), as(priya), lead());
    // One enquiry from three weeks ago: lands in the fourth column.
    await query(`UPDATE records SET created_at = now() - interval '20 days' WHERE id = $1`, [a.id]);
    const spark = card(await crud.kpis(e('general-lead'), as(priya)), 'New this month').spark!;
    expect(spark).toHaveLength(6);
    expect(spark[5]).toBe(2);
    expect(spark[3]).toBe(1);
    expect(spark.reduce((x, y) => x + y, 0)).toBe(3);
  });

  it('only draws charts on filterable dropdowns', () => {
    expect(e('general-lead').charts).toEqual([{ field: 'source', title: 'Enquiries by channel' }]);
  });

  it('sums open deal value per stage, in pipeline order, leaving out closed deals', async () => {
    const deal = (status: string, value: number) =>
      crud.create(e('opportunity'), as(priya), { full_name: `Deal ${n++}`, status, value });
    await deal('enquiry', 100);
    await deal('enquiry', 50);
    await deal('negotiation', 1000);
    const won = await deal('enquiry', 9999);
    await query(`UPDATE records SET status = 'closed_won' WHERE id = $1`, [won.id]);
    const chart = e('opportunity').charts!.find((c) => c.kind === 'stageValue')!;
    const rows = await crud.chartSeries(e('opportunity'), as(priya), chart);
    expect(rows.map((r) => r.key)).toEqual(['enquiry', 'qualified', 'proposal_submitted', 'negotiation', 'verbal_commit', 'on_hold']);
    expect(rows[0]).toMatchObject({ value: 150, count: 2 });
    expect(rows[3]).toMatchObject({ value: 1000, count: 1 });
    expect(rows[1]).toMatchObject({ value: 0, count: 0 });
  });

  it('sums open deals by expected closure month, with past dates in their own bucket', async () => {
    const month = (offset: number) => {
      const d = new Date();
      return new Date(Date.UTC(d.getFullYear(), d.getMonth() + offset, 15)).toISOString().slice(0, 10);
    };
    const deal = (expected_closure_date: string, value: number, status = 'qualified') =>
      crud.create(e('opportunity'), as(priya), { full_name: `Deal ${n++}`, status, value, expected_closure_date });
    await deal('2020-01-01', 70);
    await deal(month(1), 200);
    await deal(month(1), 300);
    await deal(month(9), 5); // beyond the 6 months shown
    await deal(month(1), 8, 'closed_lost');
    const chart = e('opportunity').charts!.find((c) => c.kind === 'upcoming')!;
    const rows = await crud.chartSeries(e('opportunity'), as(priya), chart);
    expect(rows).toHaveLength(7);
    expect(rows[0]).toMatchObject({ key: 'past', value: 70, count: 1 });
    expect(rows[2]).toMatchObject({ key: month(1).slice(0, 7), value: 500, count: 2 });
    expect(rows.reduce((s, r) => s + r.value, 0)).toBe(570);
  });

  it('keeps the deal value charts to an agent\'s own deals', async () => {
    await crud.create(e('opportunity'), as(priya), { full_name: 'Priya deal', status: 'enquiry', value: 10, owner_id: priya.id });
    await crud.create(e('opportunity'), as(karthik), { full_name: 'Karthik deal', status: 'enquiry', value: 7 });
    const chart = e('opportunity').charts!.find((c) => c.kind === 'stageValue')!;
    const rows = await crud.chartSeries(e('opportunity'), as(karthik), chart);
    expect(rows[0]).toMatchObject({ value: 7, count: 1 });
  });

  describe('order charts', () => {
    const orderChart = (kind: string, groupBy?: string) =>
      e('order').charts!.find((c) => c.kind === kind && (!groupBy || c.groupBy === groupBy))!;
    const order = (extra: Record<string, unknown>) =>
      crud.create(e('order'), as(priya), { full_name: `Order ${n++}`, order_date: '2026-12-01', status: 'active', ...extra });

    it('sums active order value per month for the last 12 months', async () => {
      const thisMonth = new Date().toISOString().slice(0, 7);
      await order({ order_date: `${thisMonth}-02`, value: 1000 });
      await order({ order_date: `${thisMonth}-03`, value: 500 });
      await order({ order_date: `${thisMonth}-03`, value: 77, status: 'cancelled' });
      await order({ order_date: '2019-01-01', value: 9 });
      const rows = await crud.chartSeries(e('order'), as(priya), orderChart('monthly'));
      expect(rows).toHaveLength(12);
      expect(rows[11]).toMatchObject({ key: thisMonth, value: 1500, count: 2 });
      expect(rows.reduce((s, r) => s + r.value, 0)).toBe(1500);
    });

    it('ranks product value, largest first, leaving out cancelled and unset', async () => {
      await order({ service: 'Sales CRM', value: 100 });
      await order({ service: 'Sales CRM', value: 100 });
      await order({ service: 'Billing CRM', value: 500 });
      await order({ service: 'Billing CRM', value: 999, status: 'cancelled' });
      await order({ value: 50 });
      const rows = await crud.chartSeries(e('order'), as(priya), orderChart('valueBy', 'service'));
      expect(rows.map((r) => [r.key, r.value, r.count])).toEqual([
        ['Billing CRM', 500, 1],
        ['Sales CRM', 200, 2],
      ]);
    });

    it('ranks accounts by value, with their names, top N only', async () => {
      const acc = async (name: string) =>
        (await crud.create(e('account'), as(priya), { full_name: name, phone: `+9190000${String(80000 + n++)}` })).id;
      const ids: string[] = [];
      for (let i = 0; i < 12; i += 1) ids.push(await acc(`Account ${i}`));
      for (let i = 0; i < 12; i += 1) await order({ account: ids[i], value: (i + 1) * 100 });
      const rows = await crud.chartSeries(e('order'), as(priya), orderChart('valueBy', 'account'));
      expect(rows).toHaveLength(10);
      expect(rows[0]).toMatchObject({ key: ids[11], label: 'Account 11', value: 1200 });
      expect(rows[9]).toMatchObject({ label: 'Account 2', value: 300 });
    });
  });

  it('opens exactly the records each card counts (?kpi=index)', async () => {
    const a = await crud.create(e('general-lead'), as(priya), lead({ status: 'qualified', next_follow_up: '2020-01-01' }));
    await crud.create(e('general-lead'), as(priya), lead({ next_follow_up: '2099-01-01' }));
    await crud.create(e('general-lead'), as(priya), lead());
    const b = await crud.create(e('general-lead'), as(priya), lead());
    await query(`UPDATE records SET status = 'won' WHERE id = $1`, [b.id]);
    await query(`UPDATE records SET created_at = now() - interval '400 days' WHERE id = $1`, [a.id]);

    for (const key of ['general-lead', 'invoice', 'opportunity', 'order']) {
      const cards = await crud.kpis(e(key), as(priya));
      for (const c of cards) {
        expect(c.index).toBe(e(key).kpis!.findIndex((k) => k.label === c.label));
        if (c.format !== 'number') continue;
        const listed = await crud.list(e(key), as(priya), { kpi: c.index });
        expect([key, c.label, listed.total]).toEqual([key, c.label, c.value]);
      }
    }
    // A rate card opens the won records.
    const rate = e('general-lead').kpis!.findIndex((k) => k.measure === 'rate');
    expect((await crud.list(e('general-lead'), as(priya), { kpi: rate })).total).toBe(1);
    await expect(crud.list(e('general-lead'), as(priya), { kpi: 99 })).rejects.toThrow('Validation failed');
  });

  describe('invoice charts', () => {
    const inv = (extra: Record<string, unknown>) =>
      crud.create(e('invoice'), as(priya), {
        invoice_date: `${new Date().toISOString().slice(0, 7)}-01`,
        due_date: '2099-01-01',
        gst_applied: false,
        status: 'sent',
        ...extra,
      });

    it('puts billed and collected side by side per month, leaving out drafts', async () => {
      await inv({ amount: 1000, paid_amount: 0 });
      await inv({ amount: 500, paid_amount: 500, status: 'paid' });
      await inv({ amount: 400, paid_amount: 100, status: 'part_paid' });
      await inv({ amount: 9999, status: 'draft' });
      const chart = e('invoice').charts!.find((c) => c.kind === 'compare')!;
      const rows = await crud.chartSeries(e('invoice'), as(priya), chart);
      expect(rows).toHaveLength(6);
      expect(rows[5]).toMatchObject({ value: 1900, value2: 600, count: 3 });
    });

    it('ranks accounts by money still owed on sent and part-paid invoices', async () => {
      const acc = async (name: string) =>
        (await crud.create(e('account'), as(priya), { full_name: name, phone: `+9190000${String(90000 + n++)}` })).id;
      const a = await acc('Owes most');
      const b = await acc('Owes less');
      await inv({ account: a, amount: 1000, paid_amount: 200 });
      await inv({ account: a, amount: 300, status: 'part_paid', paid_amount: 100 });
      await inv({ account: b, amount: 500 });
      await inv({ account: b, amount: 5000, paid_amount: 5000, status: 'paid' });
      const chart = e('invoice').charts!.find((c) => c.kind === 'valueBy')!;
      const rows = await crud.chartSeries(e('invoice'), as(priya), chart);
      expect(rows.map((r) => [r.label, r.value])).toEqual([
        ['Owes most', 1000],
        ['Owes less', 500],
      ]);
    });
  });

  it('lists by tab: open, converted (won) and lost', async () => {
    const a = await crud.create(e('general-lead'), as(priya), lead());
    const b = await crud.create(e('general-lead'), as(priya), lead());
    await crud.create(e('general-lead'), as(priya), lead());
    await query(`UPDATE records SET status = 'won' WHERE id = $1`, [a.id]);
    await query(`UPDATE records SET status = 'lost' WHERE id = $1`, [b.id]);
    const total = async (stageGroup?: 'open' | 'won' | 'lost') =>
      (await crud.list(e('general-lead'), as(priya), { stageGroup })).total;
    expect(await total('open')).toBe(1);
    expect(await total('won')).toBe(1);
    expect(await total('lost')).toBe(1);
    expect(await total()).toBe(3);
  });
});

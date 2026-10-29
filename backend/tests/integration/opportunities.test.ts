/**
 * Opportunities and orders mirror the live Flask CRM's Pipeline and Orders screens.
 * Worth proving against a real database: deals can move freely between stages (the
 * Flask app lets a card go anywhere), several deals can share an account, an agent
 * sees only their own deals, and only managers write to the order ledger.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getEntity } from '../../src/config/index.js';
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

run('opportunities and orders against a real database', () => {
  let priya: TestUser;
  let karthik: TestUser;
  let divya: TestUser;

  const opp = () => getEntity('opportunity')!;
  const order = () => getEntity('order')!;
  const as = (u: TestUser): Actor & { name?: string } => ({ id: u.id, role: u.role, name: u.name });
  const deal = (extra: Record<string, unknown> = {}) => ({
    full_name: 'ERP rollout',
    account_name: 'Sri Lakshmi Textiles',
    value: 250000,
    service_line: 'Software Development',
    ...extra,
  });
  const sale = (extra: Record<string, unknown> = {}) => ({
    full_name: 'Sri Lakshmi Textiles',
    order_date: '2026-10-15',
    value: 180000,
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
    divya = await createUser('divya@test.local', 'agent', 'Divya');
  }, 60_000);

  it('starts a new opportunity at Enquiry', async () => {
    const row = await crud.create(opp(), as(priya), deal());
    expect(row.status).toBe('enquiry');
    expect(row.full_name).toBe('ERP rollout');
  });

  it('allows several opportunities for one account', async () => {
    await crud.create(opp(), as(priya), deal());
    const second = await crud.create(opp(), as(priya), deal({ full_name: 'Support contract' }));
    expect(second.id).toBeTruthy();
    expect((await crud.list(opp(), as(priya))).total).toBe(2);
  });

  it('lets a deal move freely between stages, including back and out of Closed', async () => {
    const row = await crud.create(opp(), as(priya), deal());
    for (const stage of ['negotiation', 'proposal_submitted', 'on_hold', 'closed_won', 'on_hold', 'qualified']) {
      const updated = await crud.update(opp(), as(priya), row.id, { status: stage });
      expect(updated.status).toBe(stage);
    }
  });

  it('rejects a negative value, an unknown service line and a probability over 100', async () => {
    await expect(crud.create(opp(), as(priya), deal({ value: -5 }))).rejects.toMatchObject({
      fields: { value: expect.any(String) },
    });
    await expect(crud.create(opp(), as(priya), deal({ service_line: 'Plumbing' }))).rejects.toMatchObject({
      fields: { service_line: expect.any(String) },
    });
    await expect(crud.create(opp(), as(priya), deal({ probability: 150 }))).rejects.toMatchObject({
      fields: { probability: expect.any(String) },
    });
  });

  it('shows an agent only their own deals, and a manager all of them', async () => {
    await crud.create(opp(), as(priya), deal({ owner_id: karthik.id }));
    await crud.create(opp(), as(priya), deal({ full_name: 'Audit', owner_id: divya.id }));
    expect((await crud.list(opp(), as(karthik))).total).toBe(1);
    expect((await crud.list(opp(), as(divya))).total).toBe(1);
    expect((await crud.list(opp(), as(priya))).total).toBe(2);
  });

  it('records the order ledger without a phone number', async () => {
    const row = await crud.create(order(), as(priya), sale({ owner_id: karthik.id, margin: 40000 }));
    expect(row.status).toBe('active');
    expect((await crud.list(order(), as(priya))).total).toBe(1);
  });

  it('lets only managers write orders; an agent reads their own only', async () => {
    await expect(crud.create(order(), as(karthik), sale())).rejects.toThrow();
    await crud.create(order(), as(priya), sale({ owner_id: karthik.id }));
    await crud.create(order(), as(priya), sale({ full_name: 'Other client', owner_id: divya.id }));
    expect((await crud.list(order(), as(karthik))).total).toBe(1);
    await expect(crud.update(order(), as(karthik), (await crud.list(order(), as(karthik))).rows[0].id, { value: 1 })).rejects.toThrow();
  });

  it('keeps orders out of the lead dashboard but opportunities in', () => {
    expect(order().dashboard).toBe(false);
    expect(opp().dashboard).not.toBe(false);
  });

  it('lists records inside a date range for the calendar, soonest first', async () => {
    await crud.create(opp(), as(priya), deal({ full_name: 'Late', expected_closure_date: '2026-12-20' }));
    await crud.create(opp(), as(priya), deal({ full_name: 'Early', expected_closure_date: '2026-12-02' }));
    await crud.create(opp(), as(priya), deal({ full_name: 'Other month', expected_closure_date: '2027-01-05' }));
    await crud.create(opp(), as(priya), deal({ full_name: 'No date' }));

    const december = await crud.list(opp(), as(priya), {
      dateField: 'expected_closure_date',
      from: '2026-12-01',
      to: '2026-12-31',
      sortDirection: 'asc',
    });
    expect(december.rows.map((r) => r.full_name)).toEqual(['Early', 'Late']);
    expect(december.total).toBe(2);
  });

  it('filters on the promoted follow-up date too, and respects the agent row scope', async () => {
    await crud.create(opp(), as(priya), deal({ full_name: 'Mine', owner_id: karthik.id, next_follow_up: '2026-12-10' }));
    await crud.create(opp(), as(priya), deal({ full_name: 'Not mine', owner_id: divya.id, next_follow_up: '2026-12-11' }));
    const range = { dateField: 'next_follow_up', from: '2026-12-01', to: '2026-12-31' };
    expect((await crud.list(opp(), as(karthik), range)).rows.map((r) => r.full_name)).toEqual(['Mine']);
    expect((await crud.list(opp(), as(priya), range)).total).toBe(2);
  });

  it('refuses a date field that is not declared and a malformed date', async () => {
    await expect(crud.list(opp(), as(priya), { dateField: 'full_name', from: '2026-12-01' })).rejects.toMatchObject({
      fields: { date_field: expect.any(String) },
    });
    await expect(crud.list(opp(), as(priya), { dateField: "data'); DROP TABLE records;--" })).rejects.toThrow();
    await expect(
      crud.list(opp(), as(priya), { dateField: 'expected_closure_date', from: 'tomorrow' }),
    ).rejects.toMatchObject({ fields: { from: expect.any(String) } });
  });
});

/**
 * Invoices: automatic number, 18% GST worked out by the server, totals, and the
 * draft invoice a new order raises by itself (deal Closed Won -> order -> invoice).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getEntity } from '../../src/config/index.js';
import { query } from '../../src/db/index.js';
import type { Actor } from '../../src/middleware/rbac.js';
import * as crud from '../../src/services/crud.js';
import {
  CONFIG_DIR,
  createUser,
  setupDatabase,
  teardownDatabase,
  truncateAll,
  TEST_DB,
  type TestUser,
} from './helpers.js';

const run = TEST_DB ? describe : describe.skip;

describe('formula engine copy', () => {
  it('the form uses the same formula engine as the server', () => {
    const backend = readFileSync(join(CONFIG_DIR, '../services/formulaEngine.ts'), 'utf8');
    const frontend = readFileSync(
      join(CONFIG_DIR, '../../../frontend/src/shared/formulaEngine.ts'),
      'utf8',
    );
    // The frontend copy is the backend file under a three-line header.
    expect(frontend.endsWith(backend)).toBe(true);
  });
});

run('invoices, GST and automatic billing', () => {
  let priya: TestUser;
  let karthik: TestUser;
  const e = (key: string) => getEntity(key)!;
  const as = (u: TestUser): Actor & { name?: string } => ({ id: u.id, role: u.role, name: u.name });
  const year = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 4);
  const invoice = (extra: Record<string, unknown> = {}) => ({
    invoice_date: '2026-12-01',
    due_date: '2026-12-16',
    amount: 100000,
    status: 'sent',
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

  it('numbers invoices left without one, in sequence', async () => {
    const a = await crud.create(e('invoice'), as(priya), invoice());
    const b = await crud.create(e('invoice'), as(priya), invoice());
    expect(a.full_name).toBe(`INV-${year}-0001`);
    expect(b.full_name).toBe(`INV-${year}-0002`);
  });

  it('keeps a number typed by hand, and never reuses a deleted one', async () => {
    const typed = await crud.create(e('invoice'), as(priya), invoice({ full_name: 'OLD-77' }));
    expect(typed.full_name).toBe('OLD-77');
    const first = await crud.create(e('invoice'), as(priya), invoice());
    const admin = await createUser('admin@test.local', 'admin', 'Admin');
    await crud.remove(e('invoice'), as(admin), first.id);
    const next = await crud.create(e('invoice'), as(priya), invoice());
    expect(next.full_name).toBe(`INV-${year}-0002`);
  });

  it('adds 18% GST by default and works out total and balance', async () => {
    const row = await crud.create(e('invoice'), as(priya), invoice({ paid_amount: 50000 }));
    expect(row.data).toMatchObject({
      gst_applied: true,
      gst_amount: 18000,
      total_amount: 118000,
      balance_due: 68000,
    });
  });

  it('charges no GST when unticked, and ignores a GST amount sent by a client', async () => {
    const row = await crud.create(
      e('invoice'),
      as(priya),
      invoice({ gst_applied: false, gst_amount: 999, total_amount: 1 }),
    );
    expect(row.data).toMatchObject({ gst_amount: 0, total_amount: 100000, balance_due: 100000 });
  });

  it('recomputes GST and totals when the amount or payment changes', async () => {
    const row = await crud.create(e('invoice'), as(priya), invoice());
    const updated = await crud.update(e('invoice'), as(priya), row.id, {
      amount: 50000,
      paid_amount: 59000,
    });
    expect(updated.data).toMatchObject({ gst_amount: 9000, total_amount: 59000, balance_due: 0 });
  });

  it('raises one draft invoice for a new order, linked to its account', async () => {
    const account = await crud.create(e('account'), as(priya), { full_name: 'Raja Hardware', status: 'client' });
    const order = await crud.create(e('order'), as(priya), {
      full_name: 'Raja - Billing CRM',
      account: account.id,
      order_date: '2026-12-03',
      value: 120000,
      status: 'active',
    });
    const invoices = await crud.list(e('invoice'), as(priya), { links: { order: order.id } });
    expect(invoices.total).toBe(1);
    const inv = invoices.rows[0];
    expect(inv.status).toBe('draft');
    expect(inv.full_name).toBe(`INV-${year}-0001`);
    expect(inv.data).toMatchObject({ account: account.id, amount: 120000, gst_amount: 21600, total_amount: 141600 });

    // Moving the order away and back does not bill twice.
    await crud.update(e('order'), as(priya), order.id, { status: 'cancelled' });
    await crud.update(e('order'), as(priya), order.id, { status: 'active' });
    expect((await crud.list(e('invoice'), as(priya), { links: { order: order.id } })).total).toBe(1);
  });

  it('runs the whole chain: a deal Closed Won by an agent gets its order and invoice', async () => {
    const deal = await crud.create(e('opportunity'), as(karthik), {
      full_name: 'Meena Boutique website',
      status: 'negotiation',
      value: 60000,
    });
    await crud.update(e('opportunity'), as(karthik), deal.id, { status: 'closed_won' });
    const order = (
      await query<{ id: string }>(`SELECT id FROM records WHERE entity_key = 'order' AND data->>'opportunity' = $1`, [deal.id])
    ).rows[0];
    expect(order).toBeDefined();
    const inv = (
      await query<{ data: Record<string, unknown>; status: string }>(
        `SELECT data, status FROM records WHERE entity_key = 'invoice' AND data->>'order' = $1`,
        [order.id],
      )
    ).rows;
    expect(inv).toHaveLength(1);
    expect(inv[0].status).toBe('draft');
    expect(inv[0].data).toMatchObject({ amount: 60000, total_amount: 70800 });
  });
});

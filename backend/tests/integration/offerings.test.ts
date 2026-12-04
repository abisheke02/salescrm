/**
 * One intake form: Enquiry for (product / service) -> which one, a linked
 * dropdown; dropdown filters; and the per-option breakdown behind the Reports
 * charts. Tested through the real Visionnex config.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { activeEntities, getEntity, listEntities, loadConfig } from '../../src/config/index.js';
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

describe('hidden entities', () => {
  it('keeps the vertical lead lists loaded but out of the app', () => {
    loadConfig(CONFIG_DIR);
    const all = listEntities().map((c) => c.key);
    const active = activeEntities().map((c) => c.key);
    for (const key of ['gym-lead', 'restaurant-lead', 'real-estate-lead']) {
      expect(all).toContain(key);
      expect(active).not.toContain(key);
    }
    expect(active).toContain('general-lead');
  });
});

run('one intake form, filters and breakdown', () => {
  let priya: TestUser;
  let karthik: TestUser;
  const e = () => getEntity('general-lead')!;
  const as = (u: TestUser): Actor => ({ id: u.id, role: u.role });
  let n = 0;
  const enquiry = (extra: Record<string, unknown> = {}) => ({
    full_name: 'Meena R',
    phone: `98765${String(43210 + n++)}`,
    source: 'manual',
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

  // --- linked dropdown -------------------------------------------------------

  it('accepts a product that belongs to the chosen type', async () => {
    const row = await crud.create(e(), as(priya), enquiry({ offering_type: 'product', offering: 'Billing CRM' }));
    expect(row.data.offering).toBe('Billing CRM');
  });

  it('refuses a product under Service, naming the mismatch', async () => {
    await expect(
      crud.create(e(), as(priya), enquiry({ offering_type: 'service', offering: 'Billing CRM' })),
    ).rejects.toMatchObject({ fields: { offering: expect.stringMatching(/does not belong/) } });
  });

  it('re-checks the child when only the type changes on update', async () => {
    const row = await crud.create(e(), as(priya), enquiry({ offering_type: 'product', offering: 'Sales CRM' }));
    await expect(crud.update(e(), as(priya), row.id, { offering_type: 'service' })).rejects.toMatchObject({
      fields: { offering: expect.any(String) },
    });
    const ok = await crud.update(e(), as(priya), row.id, {
      offering_type: 'service',
      offering: 'Digital Marketing',
    });
    expect(ok.data.offering).toBe('Digital Marketing');
  });

  // --- filters and breakdown -------------------------------------------------

  async function seed() {
    const mk = (type: string, offering: string, owner = priya) =>
      crud.create(e(), as(owner), enquiry({ offering_type: type, offering }));
    await mk('product', 'Billing CRM');
    await mk('product', 'Billing CRM');
    await mk('product', 'Sales CRM', karthik);
    await mk('service', 'Digital Marketing');
    await crud.create(e(), as(priya), enquiry());
  }

  it('filters the list by a dropdown value', async () => {
    await seed();
    const page = await crud.list(e(), as(priya), { fields: { offering: 'Billing CRM' } });
    expect(page.total).toBe(2);
    const products = await crud.list(e(), as(priya), { fields: { offering_type: 'product' } });
    expect(products.total).toBe(3);
  });

  it('refuses a filter on a field not marked filterable', async () => {
    await expect(crud.list(e(), as(priya), { fields: { phone: '9876500000' } })).rejects.toMatchObject({
      fields: { phone: expect.any(String) },
    });
  });

  it('counts each option, largest first, with not-set as empty', async () => {
    await seed();
    const rows = await crud.breakdown(e(), as(priya), 'offering');
    expect(rows[0]).toMatchObject({ value: 'Billing CRM', total: 2 });
    expect(rows.find((r) => r.value === '')).toMatchObject({ total: 1 });
    expect(rows.reduce((s, r) => s + r.total, 0)).toBe(5);
  });

  it('narrows the breakdown by the parent type', async () => {
    await seed();
    const rows = await crud.breakdown(e(), as(priya), 'offering', { fields: { offering_type: 'service' } });
    expect(rows).toEqual([expect.objectContaining({ value: 'Digital Marketing', total: 1 })]);
  });

  it('counts only the records an agent may see', async () => {
    await seed();
    // Agents see their own enquiries only: Karthik owns one of the five.
    const rows = await crud.breakdown(e(), as(karthik), 'offering');
    expect(rows).toEqual([expect.objectContaining({ value: 'Sales CRM', total: 1 })]);
  });

  it('rejects a bad date and a non-filterable field', async () => {
    await expect(crud.breakdown(e(), as(priya), 'offering', { from: '30/11/2026' })).rejects.toMatchObject({
      fields: { from: expect.any(String) },
    });
    await expect(crud.breakdown(e(), as(priya), 'full_name')).rejects.toMatchObject({
      fields: { full_name: expect.any(String) },
    });
  });
});

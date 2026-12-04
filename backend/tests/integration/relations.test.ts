/**
 * Linked records, notes, convert and stage hooks against a real database.
 *
 * These are the engine features that turn separate lists into a sales process:
 * lead → account + contact + deal → order. Each must hold its rules for every
 * client config, so they are tested through the real Visionnex config.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getEntity, listEntities } from '../../src/config/index.js';
import { query } from '../../src/db/index.js';
import type { Actor } from '../../src/middleware/rbac.js';
import { convert } from '../../src/services/convert.js';
import * as crud from '../../src/services/crud.js';
import { addNote, listNotes, related } from '../../src/services/notes.js';
import {
  createUser,
  setupDatabase,
  teardownDatabase,
  truncateAll,
  TEST_DB,
  type TestUser,
} from './helpers.js';

const run = TEST_DB ? describe : describe.skip;

run('linked records, notes, convert and stage hooks', () => {
  let priya: TestUser;
  let karthik: TestUser;
  let divya: TestUser;

  const e = (key: string) => getEntity(key)!;
  const as = (u: TestUser): Actor & { name?: string } => ({ id: u.id, role: u.role, name: u.name });
  const lead = (extra: Record<string, unknown> = {}) => ({
    full_name: 'Meena R',
    phone: '9876543210',
    company: 'Meena Textiles',
    city: 'Coimbatore',
    offering_type: 'service',
    offering: 'Website Development',
    expected_value: 120000,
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

  // --- lookups ---------------------------------------------------------------

  it('links a contact to an account and lists it from the account', async () => {
    const account = await crud.create(e('account'), as(priya), { full_name: 'Meena Textiles' });
    await crud.create(e('contact'), as(priya), { full_name: 'Meena R', account: account.id });

    const groups = await related(e('account'), as(priya), account.id, listEntities());
    const contacts = groups.find((g) => g.entity === 'contact')!;
    expect(contacts.total).toBe(1);
    expect(contacts.rows[0].full_name).toBe('Meena R');
  });

  it('refuses a lookup to a record of the wrong type, a deleted one or a made-up id', async () => {
    const someLead = await crud.create(e('general-lead'), as(priya), lead());
    await expect(
      crud.create(e('contact'), as(priya), { full_name: 'Xavier', account: someLead.id }),
    ).rejects.toMatchObject({ fields: { account: expect.any(String) } });

    const gone = await crud.create(e('account'), as(priya), { full_name: 'Gone Ltd' });
    await crud.remove(e('account'), { id: priya.id, role: 'admin', name: 'Priya' }, gone.id);
    await expect(
      crud.create(e('contact'), as(priya), { full_name: 'Xavier', account: gone.id }),
    ).rejects.toMatchObject({ fields: { account: expect.any(String) } });

    await expect(
      crud.create(e('contact'), as(priya), { full_name: 'Xavier', account: "1' OR '1'='1" }),
    ).rejects.toMatchObject({ fields: { account: expect.any(String) } });
  });

  it("does not let an agent link to, or see the name of, another agent's deal", async () => {
    const divyasDeal = await crud.create(e('opportunity'), as(priya), {
      full_name: 'Divya deal',
      owner_id: divya.id,
    });
    await expect(
      crud.create(e('invoice'), as(priya), {
        full_name: 'INV-1',
        invoice_date: '2026-12-01',
        due_date: '2026-12-31',
        amount: 1000,
      }),
    ).resolves.toBeTruthy();

    // An order (managers create) linked to Divya's deal, owned by Karthik.
    const order = await crud.create(e('order'), as(priya), {
      full_name: 'Client',
      order_date: '2026-12-01',
      value: 5000,
      owner_id: karthik.id,
      opportunity: divyasDeal.id,
    });
    const [seen] = await crud.withLinks(e('order'), as(karthik), [
      await crud.get(e('order'), as(karthik), order.id),
    ]);
    // Karthik can open the order, but the deal it points at is outside his scope.
    expect(seen.links.opportunity).toBeUndefined();

    const [managerView] = await crud.withLinks(e('order'), as(priya), [order]);
    expect(managerView.links.opportunity?.name).toBe('Divya deal');
  });

  it('rejects a list filter on a field that is not a lookup', async () => {
    await expect(
      crud.list(e('contact'), as(priya), { links: { full_name: 'x' } }),
    ).rejects.toMatchObject({ fields: { full_name: expect.any(String) } });
  });

  // --- notes -------------------------------------------------------------------

  it('logs a call, copies the follow-up date and moves a New lead to Contacted', async () => {
    const row = await crud.create(e('general-lead'), as(priya), lead());
    await addNote(e('general-lead'), as(priya), row.id, {
      kind: 'call',
      done_on: '2026-12-03',
      body: 'Wants a quote',
      next_follow_up: '2026-12-10',
    });
    const after = await crud.get(e('general-lead'), as(priya), row.id);
    expect(after.status).toBe('contacted');
    expect(after.next_follow_up).toBe('2026-12-10');
    expect((await listNotes(e('general-lead'), as(priya), row.id))[0].body).toBe('Wants a quote');
  });

  it('does not change the stage for a plain note', async () => {
    const row = await crud.create(e('general-lead'), as(priya), lead());
    await addNote(e('general-lead'), as(priya), row.id, { kind: 'note', done_on: '2026-12-03', body: 'FYI' });
    expect((await crud.get(e('general-lead'), as(priya), row.id)).status).toBe('new');
  });

  it("refuses notes on a record outside the user's scope, and bad input", async () => {
    const row = await crud.create(e('general-lead'), as(priya), lead({ owner_id: divya.id }));
    await expect(
      addNote(e('general-lead'), as(karthik), row.id, { kind: 'call', done_on: '2026-12-03', body: 'x' }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      addNote(e('general-lead'), as(priya), row.id, { kind: 'sms', done_on: 'today', body: '' }),
    ).rejects.toMatchObject({ fields: { kind: expect.any(String), done_on: expect.any(String), body: expect.any(String) } });
  });

  // --- convert -----------------------------------------------------------------

  it('converts a lead into a linked account, contact and opportunity', async () => {
    const row = await crud.create(e('general-lead'), as(priya), lead({ status: 'new' }));
    await crud.update(e('general-lead'), as(priya), row.id, { status: 'contacted', next_follow_up: '2026-12-10' });

    const result = await convert(e('general-lead'), as(priya), row.id);
    expect(result.created.map((c) => c.entity)).toEqual(['account', 'contact', 'opportunity']);

    const [account, contact, deal] = result.created;
    const dealRow = await crud.get(e('opportunity'), as(priya), deal.id);
    expect(dealRow.data.account).toBe(account.id);
    expect(dealRow.data.contact).toBe(contact.id);
    expect(dealRow.data.value).toBe(120000);
    expect(dealRow.status).toBe('qualified');
    expect((await crud.get(e('general-lead'), as(priya), row.id)).status).toBe('won');
  });

  it('skips the account when the lead has no company', async () => {
    const row = await crud.create(e('general-lead'), as(priya), lead({ company: undefined }));
    await crud.update(e('general-lead'), as(priya), row.id, { status: 'contacted', next_follow_up: '2026-12-10' });
    const result = await convert(e('general-lead'), as(priya), row.id);
    expect(result.created.map((c) => c.entity)).toEqual(['contact', 'opportunity']);
    expect(result.created[1].name).toBe('Meena R');
  });

  it('refuses to convert twice, or from New', async () => {
    const fresh = await crud.create(e('general-lead'), as(priya), lead());
    await expect(convert(e('general-lead'), as(priya), fresh.id)).rejects.toMatchObject({ status: 409 });

    await crud.update(e('general-lead'), as(priya), fresh.id, { status: 'contacted', next_follow_up: '2026-12-10' });
    await convert(e('general-lead'), as(priya), fresh.id);
    await expect(convert(e('general-lead'), as(priya), fresh.id)).rejects.toMatchObject({ status: 409 });
  });

  it('undoes the records it made when a later step fails', async () => {
    // A phone already used by a contact makes the contact step fail (unique per entity).
    await crud.create(e('contact'), as(priya), { full_name: 'Someone', phone: '9876543210' });
    const row = await crud.create(e('general-lead'), as(priya), lead());
    await crud.update(e('general-lead'), as(priya), row.id, { status: 'contacted', next_follow_up: '2026-12-10' });

    await expect(convert(e('general-lead'), as(priya), row.id)).rejects.toThrow();

    const accounts = await query(`SELECT 1 FROM records WHERE entity_key = 'account' AND deleted_at IS NULL`);
    expect(accounts.rowCount).toBe(0);
    expect((await crud.get(e('general-lead'), as(priya), row.id)).status).toBe('contacted');
  });

  // --- stage hooks -------------------------------------------------------------

  it('creates one order when a deal is won, even if it is won again', async () => {
    const account = await crud.create(e('account'), as(priya), { full_name: 'Meena Textiles' });
    const deal = await crud.create(e('opportunity'), as(karthik), {
      full_name: 'Website',
      account: account.id,
      value: 90000,
      owner_id: karthik.id,
    });
    // An agent cannot create orders by hand, but winning their deal still makes one.
    await crud.update(e('opportunity'), as(karthik), deal.id, { status: 'closed_won' });
    await crud.update(e('opportunity'), as(karthik), deal.id, { status: 'negotiation' });
    await crud.update(e('opportunity'), as(karthik), deal.id, { status: 'closed_won' });

    const orders = await crud.list(e('order'), as(priya), { links: { opportunity: deal.id } });
    expect(orders.total).toBe(1);
    expect(orders.rows[0].data.value).toBe(90000);
    expect(orders.rows[0].data.account).toBe(account.id);
    expect(orders.rows[0].owner_id).toBe(karthik.id);
  });

  it('keeps the deal won and records why when the order cannot be made', async () => {
    const deal = await crud.create(e('opportunity'), as(priya), { full_name: 'No value yet' });
    const won = await crud.update(e('opportunity'), as(priya), deal.id, { status: 'closed_won' });
    expect(won.status).toBe('closed_won');

    const history = await query<{ action: string }>(
      `SELECT action FROM audit_log WHERE record_id = $1`,
      [deal.id],
    );
    expect(history.rows.map((r) => r.action)).toContain('hook_failed');
  });

  // --- editing older records -----------------------------------------------------

  it('lets an old record be edited even if it holds a retired dropdown value', async () => {
    const deal = await crud.create(e('opportunity'), as(priya), { full_name: 'Legacy deal' });
    // Simulate data saved under an older config.
    await query(`UPDATE records SET data = data || '{"service_line":"Seewise"}' WHERE id = $1`, [deal.id]);

    const updated = await crud.update(e('opportunity'), as(priya), deal.id, {
      full_name: 'Legacy deal',
      service_line: 'Seewise',
      next_action: 'Call back',
    });
    expect(updated.data.next_action).toBe('Call back');

    // Changing it to another invalid value is still refused.
    await expect(
      crud.update(e('opportunity'), as(priya), deal.id, { service_line: 'Plumbing' }),
    ).rejects.toMatchObject({ fields: { service_line: expect.any(String) } });
  });

  // --- intake rules (INTAKE_PLAN.md phase A) --------------------------------------

  it('asks for a follow-up date when an enquiry moves to an open stage', async () => {
    const row = await crud.create(e('general-lead'), as(priya), lead());
    await expect(
      crud.update(e('general-lead'), as(priya), row.id, { status: 'contacted' }),
    ).rejects.toMatchObject({ fields: { next_follow_up: expect.any(String) } });

    const moved = await crud.update(e('general-lead'), as(priya), row.id, {
      status: 'contacted',
      next_follow_up: '2026-12-10',
    });
    expect(moved.status).toBe('contacted');
  });

  it('asks for a reason when an enquiry is lost', async () => {
    const row = await crud.create(e('general-lead'), as(priya), lead());
    await expect(
      crud.update(e('general-lead'), as(priya), row.id, { status: 'lost' }),
    ).rejects.toMatchObject({ fields: { lost_reason: expect.any(String) } });

    const lost = await crud.update(e('general-lead'), as(priya), row.id, {
      status: 'lost',
      lost_reason: 'no_budget',
    });
    expect(lost.data.lost_reason).toBe('no_budget');
  });

  it('asks who referred a referral, and nobody for other channels', async () => {
    await expect(
      crud.create(e('general-lead'), as(priya), lead({ source: 'referral' })),
    ).rejects.toMatchObject({ fields: { referred_by: expect.any(String) } });

    const ok = await crud.create(e('general-lead'), as(priya), lead({ source: 'referral', referred_by: 'A client' }));
    expect(ok.data.referred_by).toBe('A client');
    await crud.create(e('general-lead'), as(priya), lead({ phone: '9876500000', source: 'walk_in' }));
  });

  it('still lets an old open enquiry with no follow-up date be edited', async () => {
    const row = await crud.create(e('general-lead'), as(priya), lead());
    // Saved before the rule existed: Contacted, no date.
    await query(`UPDATE records SET status = 'contacted' WHERE id = $1`, [row.id]);

    const updated = await crud.update(e('general-lead'), as(priya), row.id, { city: 'Madurai' });
    expect(updated.data.city).toBe('Madurai');
  });

  it('applies the same rules to each lead type on its own stages', async () => {
    const gym = await crud.create(e('gym-lead'), as(priya), {
      full_name: 'Gym enquiry', phone: '9000011111', interested_in: 'membership',
    });
    await expect(
      crud.update(e('gym-lead'), as(priya), gym.id, { status: 'contacted' }),
    ).rejects.toMatchObject({ fields: { next_follow_up: expect.any(String) } });
  });
});

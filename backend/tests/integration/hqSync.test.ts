/**
 * Deals reaching VisionNex HQ, against a real database and a stand-in HQ.
 *
 * What has to hold: every deal (converted or typed in) is sent with its account and
 * contact; each edit sends the latest state; a delete withdraws it; an HQ outage is
 * retried while a refusal is not; open enquiries never leave the CRM.
 */

import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, it, describe } from 'vitest';
import { getEntity } from '../../src/config/index.js';
import { query } from '../../src/db/index.js';
import type { Actor } from '../../src/middleware/rbac.js';
import { convert } from '../../src/services/convert.js';
import * as crud from '../../src/services/crud.js';
import { outboxState, queueAllDeals, sendOne } from '../../src/services/hqSync.js';
import { createUser, setupDatabase, teardownDatabase, truncateAll, TEST_DB, type TestUser } from './helpers.js';

const run = TEST_DB ? describe : describe.skip;

interface Received {
  key: string | undefined;
  body: Record<string, unknown>;
}

run('deals sent to HQ', () => {
  let hq: Server;
  let received: Received[] = [];
  let answer = 200;
  let priya: TestUser;

  const e = (key: string) => getEntity(key)!;
  const as = (u: TestUser): Actor & { name?: string } => ({ id: u.id, role: u.role, name: u.name });

  const readBody = (req: IncomingMessage) =>
    new Promise<string>((resolve) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => resolve(data));
    });

  async function settle(predicate: () => boolean | Promise<boolean>): Promise<void> {
    for (let i = 0; i < 50; i++) {
      if (await predicate()) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  const outbox = async (id: string) =>
    (
      await query<{ attempts: number; sent_at: string | null; next_try_at: string | null; last_error: string | null }>(
        `SELECT attempts, sent_at, next_try_at, last_error FROM hq_outbox WHERE record_id = $1`,
        [id],
      )
    ).rows[0];

  beforeAll(async () => {
    await setupDatabase();
    hq = createServer(async (req, res) => {
      const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
      received.push({ key: req.headers['x-api-key'] as string | undefined, body });
      res.writeHead(answer, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify(answer === 200 ? { success: true, deal_id: `hq-${String(body.crm_deal_id)}` } : { detail: 'Integration disabled' }),
      );
    }).listen(0);
    process.env.HQ_DEALS_URL = `http://127.0.0.1:${(hq.address() as AddressInfo).port}/api/integrations/crm/deals`;
    process.env.HQ_API_KEY = 'hq-test-key';
  }, 60_000);

  afterAll(async () => {
    delete process.env.HQ_DEALS_URL;
    delete process.env.HQ_API_KEY;
    await new Promise((r) => hq.close(r));
    await teardownDatabase();
  });

  beforeEach(async () => {
    await truncateAll();
    received = [];
    answer = 200;
    priya = await createUser('priya@test.local', 'manager', 'Priya');
  }, 60_000);

  it('sends a converted lead as one deal with its company and contact, and nothing before that', async () => {
    const lead = await crud.create(e('general-lead'), as(priya), {
      full_name: 'Meena R',
      phone: '9876543210',
      email: 'meena@example.com',
      company: 'Sri Lakshmi Textiles',
      city: 'Coimbatore',
    });
    await crud.update(e('general-lead'), as(priya), lead.id, { status: 'contacted', next_follow_up: '2026-12-10' });
    expect(received).toHaveLength(0);

    const result = await convert(e('general-lead'), as(priya), lead.id);
    const dealId = result.created.find((c) => c.entity === 'opportunity')!.id;
    const accountId = result.created.find((c) => c.entity === 'account')?.id;
    await settle(async () => !!(await outbox(dealId))?.sent_at);

    const sent = received.filter((r) => r.body.crm_deal_id === dealId);
    expect(sent.length).toBeGreaterThanOrEqual(1);
    expect(sent[0].key).toBe('hq-test-key');
    expect(sent.at(-1)!.body).toMatchObject({
      crm_account_id: accountId,
      company_name: 'Sri Lakshmi Textiles',
      contact_person: 'Meena R',
      phone: '+919876543210',
      removed: false,
    });
    expect(received.every((r) => r.body.crm_deal_id === dealId)).toBe(true);
  });

  it('sends a deal typed in for an offline client, then each edit, then the delete', async () => {
    const deal = await crud.create(e('opportunity'), as(priya), {
      full_name: 'POS rollout',
      account_name: 'Hotel Saravana',
      value: 85000,
      service_line: 'Website Development',
      owner_id: priya.id,
    });
    await settle(async () => !!(await outbox(deal.id))?.sent_at);
    expect(received.at(-1)!.body).toMatchObject({
      deal_name: 'POS rollout',
      company_name: 'Hotel Saravana',
      value: 85000,
      owner_name: 'Priya',
    });

    await crud.update(e('opportunity'), as(priya), deal.id, { status: 'negotiation', value: 90000 });
    await settle(() => received.some((r) => r.body.stage === 'negotiation' && r.body.value === 90000));
    expect(received.at(-1)!.body).toMatchObject({ stage: 'negotiation', value: 90000 });

    const boss = await createUser('boss@test.local', 'admin', 'Boss');
    await crud.remove(e('opportunity'), as(boss), deal.id);
    await settle(() => received.some((r) => r.body.removed === true));
    expect(received.at(-1)!.body).toMatchObject({ crm_deal_id: deal.id, removed: true });
  });

  it('retries when HQ is down, and stops at once when HQ refuses', async () => {
    answer = 503;
    const deal = await crud.create(e('opportunity'), as(priya), { full_name: 'CRM setup', account_name: 'Anand Motors' });
    await settle(async () => ((await outbox(deal.id))?.attempts ?? 0) > 0);
    let row = await outbox(deal.id);
    expect(row.sent_at).toBeNull();
    expect(row.next_try_at).not.toBeNull();
    expect(row.last_error).toMatch(/503/);
    expect((await outboxState()).waiting).toBe(1);

    // HQ is back: the next try goes through.
    answer = 200;
    // (sendOne skips a deal whose first attempt is still finishing, so try until it runs.)
    await settle(async () => (await sendOne(deal.id), !!(await outbox(deal.id)).sent_at));
    expect((await outbox(deal.id)).sent_at).not.toBeNull();

    // A refusal (wrong key, integration off) is not retried: the admin has to act.
    answer = 403;
    await crud.update(e('opportunity'), as(priya), deal.id, { status: 'qualified' });
    await settle(async () => !!(await outbox(deal.id))?.last_error);
    row = await outbox(deal.id);
    expect(row.next_try_at).toBeNull();
    expect(row.last_error).toMatch(/403: Integration disabled/);
    const state = await outboxState();
    expect(state.failed).toBe(1);
    expect(state.problems[0]).toMatchObject({ recordId: deal.id, dealName: 'CRM setup' });
  });

  it('re-sends every deal on request, and a company rename reaches its deals', async () => {
    const account = await crud.create(e('account'), as(priya), { full_name: 'Old Name Traders' });
    const deal = await crud.create(e('opportunity'), as(priya), { full_name: 'Billing', account: account.id });
    await settle(async () => !!(await outbox(deal.id))?.sent_at);

    await crud.update(e('account'), as(priya), account.id, { full_name: 'New Name Traders' });
    await settle(() => received.some((r) => r.body.company_name === 'New Name Traders'));
    expect(received.at(-1)!.body).toMatchObject({ crm_deal_id: deal.id, company_name: 'New Name Traders' });

    expect(await queueAllDeals()).toBe(1);
  });
});

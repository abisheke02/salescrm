/**
 * Website lead capture over real HTTP and a real database.
 *
 * The caller is code we do not control, so most of these are about refusals:
 * every one has to be refused for the right reason, named for their developer,
 * and appear in the delivery log.
 */

import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetCaptureLimits } from '../../src/api/leadCapture.js';
import { query } from '../../src/db/index.js';
import { createApp } from '../../src/server.js';
import {
  createUser,
  setupDatabase,
  teardownDatabase,
  truncateAll,
  TEST_DB,
} from './helpers.js';

const run = TEST_DB ? describe : describe.skip;

process.env.JWT_SECRET ||= 'integration-test-secret';
const PASSWORD = 'a-long-test-password';
const SITE = 'https://client-site.example';

interface Created {
  key: { id: string; maskedKey: string };
  plaintext: string;
  signingSecret?: string;
}

run('website lead capture over HTTP', () => {
  let server: Server;
  let base: string;
  let adminToken: string;

  async function login(email: string): Promise<string> {
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    return ((await res.json()) as { token: string }).token;
  }

  const admin = (method: string, path: string, body?: unknown, token = adminToken) =>
    fetch(`${base}/api/admin/capture${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  async function makeKey(over: Record<string, unknown> = {}): Promise<Created> {
    const res = await admin('POST', '/keys', {
      label: 'Client website',
      kind: 'publishable',
      targetEntity: 'general-lead',
      allowedOrigins: [SITE],
      ...over,
    });
    expect(res.status).toBe(201);
    return (await res.json()) as Created;
  }

  const capture = (key: string | undefined, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}/api/capture/v1/leads`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(key ? { 'x-api-key': key } : {}),
        ...headers,
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });

  const lead = (phone = '9876543210', extra: Record<string, unknown> = {}) => ({
    full_name: 'Asha Rao',
    phone,
    ...extra,
  });

  const deliveries = async () =>
    (await (await admin('GET', '/deliveries')).json()) as {
      outcome: string;
      httpStatus: number;
      error?: string;
      keyId: string;
    }[];

  const leadCount = async () =>
    Number((await query<{ c: string }>(`SELECT count(*)::text c FROM records WHERE entity_key = 'general-lead'`)).rows[0].c);

  beforeAll(async () => {
    await setupDatabase();
    server = createApp().listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 60_000);

  afterAll(async () => {
    await new Promise((r) => server.close(r));
    await teardownDatabase();
  });

  beforeEach(async () => {
    await truncateAll();
    resetCaptureLimits();
    const user = await createUser('boss@test.local', 'admin', 'Boss');
    await createUser('priya@test.local', 'agent', 'Priya');
    adminToken = await login(user.email);
  }, 60_000);

  // --- key management ---------------------------------------------------------

  it('keeps key management to administrators', async () => {
    const agentToken = await login('priya@test.local');
    expect((await admin('GET', '/keys', undefined, agentToken)).status).toBe(403);
    expect((await admin('POST', '/keys', {}, agentToken)).status).toBe(403);
    expect((await admin('GET', '/deliveries', undefined, agentToken)).status).toBe(403);
    expect((await fetch(`${base}/api/admin/capture/keys`)).status).toBe(401);
  });

  it('returns the plaintext once and stores only a hash', async () => {
    const created = await makeKey();
    expect(created.plaintext).toMatch(/^pk_live_/);

    const listed = (await (await admin('GET', '/keys')).json()) as unknown[];
    expect(JSON.stringify(listed)).not.toContain(created.plaintext);
    expect(created.key.maskedKey.startsWith(created.plaintext.slice(0, 16))).toBe(true);

    const stored = await query<{ key_hash: string }>('SELECT key_hash FROM api_keys');
    expect(stored.rows[0].key_hash).not.toContain(created.plaintext);
  });

  it('refuses a publishable key without origins, a bad origin, a private entity and a bad rate', async () => {
    const field = async (over: Record<string, unknown>) => {
      const res = await admin('POST', '/keys', {
        label: 'X site',
        kind: 'publishable',
        targetEntity: 'general-lead',
        allowedOrigins: [SITE],
        ...over,
      });
      expect(res.status).toBe(422);
      return ((await res.json()) as { fields: Record<string, string> }).fields;
    };
    expect((await field({ allowedOrigins: [] })).allowedOrigins).toBeTruthy();
    expect((await field({ allowedOrigins: ['http://example.com'] })).allowedOrigins).toBeTruthy();
    expect((await field({ allowedOrigins: ['https://example.com/path'] })).allowedOrigins).toBeTruthy();
    expect((await field({ targetEntity: 'campaign' })).targetEntity).toBeTruthy();
    expect((await field({ targetEntity: 'nope' })).targetEntity).toBeTruthy();
    expect((await field({ rateLimitPerMinute: 0 })).rateLimitPerMinute).toBeTruthy();
    expect((await field({ kind: 'god' })).kind).toBeTruthy();
  });

  // --- the capture path -------------------------------------------------------

  it('accepts a lead from an allowed origin and answers with no record id', async () => {
    const { plaintext } = await makeKey();
    const res = await capture(plaintext, lead(), { origin: SITE });
    expect(res.status).toBe(201);
    expect(res.headers.get('access-control-allow-origin')).toBe(SITE);
    expect(await res.json()).toEqual({ ok: true });

    const row = (await query<{ source: string; status: string; full_name: string }>(
      `SELECT source, status, full_name FROM records WHERE entity_key = 'general-lead'`,
    )).rows;
    expect(row).toEqual([{ source: 'web_form', status: 'new', full_name: 'Asha Rao' }]);

    const log = await deliveries();
    expect(log[0]).toMatchObject({ outcome: 'accepted', httpStatus: 201 });

    const keys = (await (await admin('GET', '/keys')).json()) as { lastUsedAt?: string }[];
    expect(keys[0].lastUsedAt).toBeTruthy();
  });

  it('refuses an unknown, missing or malformed key, and logs it without a payload', async () => {
    await makeKey();
    for (const key of [undefined, 'pk_live_doesnotexistdoesnotexist1234', 'garbage']) {
      const res = await capture(key, lead(), { origin: SITE });
      expect(res.status).toBe(401);
    }
    expect(await leadCount()).toBe(0);
    const log = await deliveries();
    expect(log.filter((d) => d.outcome === 'rejected_auth')).toHaveLength(3);
    const stored = await query<{ payload: object }>('SELECT payload FROM capture_deliveries');
    for (const row of stored.rows) expect(row.payload).toEqual({});
  });

  it('refuses a revoked key immediately', async () => {
    const { plaintext, key } = await makeKey();
    expect((await capture(plaintext, lead(), { origin: SITE })).status).toBe(201);
    expect((await admin('POST', `/keys/${key.id}/revoke`)).status).toBe(200);
    expect((await capture(plaintext, lead('9000000001'), { origin: SITE })).status).toBe(401);
    expect(await leadCount()).toBe(1);
  });

  it('refuses a publishable key from an unlisted origin or with no origin at all', async () => {
    const { plaintext } = await makeKey();
    const wrong = await capture(plaintext, lead(), { origin: 'https://evil.example' });
    expect(wrong.status).toBe(403);
    expect(wrong.headers.get('access-control-allow-origin')).toBeNull();
    expect((await capture(plaintext, lead())).status).toBe(403);
    expect(await leadCount()).toBe(0);
    expect((await deliveries())[0]).toMatchObject({ outcome: 'rejected_origin' });
  });

  it('names every field that is not accepted instead of dropping it', async () => {
    const { plaintext } = await makeKey();
    const res = await capture(plaintext, lead('9876543210', { favourite_colour: 'blue', status: 'won', owner_id: 'x' }), {
      origin: SITE,
    });
    expect(res.status).toBe(400);
    const { message } = (await res.json()) as { message: string };
    expect(message).toContain('favourite_colour');
    expect(message).toContain('status');
    expect(message).toContain('set by the CRM');
    expect(await leadCount()).toBe(0);
    expect((await deliveries())[0]).toMatchObject({ outcome: 'rejected_unknown_field' });
  });

  it('runs the normal validator and answers 422 with what to fix', async () => {
    const { plaintext } = await makeKey();
    const res = await capture(plaintext, { full_name: 'A', phone: '12' }, { origin: SITE });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { message: string }).message.length).toBeGreaterThan(0);
    expect((await deliveries())[0]).toMatchObject({ outcome: 'rejected_validation', httpStatus: 422 });
  });

  it('treats an existing phone as a success without creating a second lead', async () => {
    const { plaintext } = await makeKey();
    expect((await capture(plaintext, lead(), { origin: SITE })).status).toBe(201);
    const again = await capture(plaintext, lead(), { origin: SITE });
    expect(again.status).toBe(201);
    expect(await again.json()).toEqual({ ok: true });
    expect(await leadCount()).toBe(1);
    expect((await deliveries())[0]).toMatchObject({ outcome: 'duplicate' });
  });

  it('is safe to retry with an Idempotency-Key', async () => {
    const { plaintext } = await makeKey();
    const headers = { origin: SITE, 'idempotency-key': 'order-42' };
    expect((await capture(plaintext, lead(), headers)).status).toBe(201);
    // Same key, even with a different phone: it is the same submission being retried.
    expect((await capture(plaintext, lead('9000000002'), headers)).status).toBe(201);
    expect(await leadCount()).toBe(1);
  });

  it('rate limits per key and says when to retry', async () => {
    const { plaintext } = await makeKey({ rateLimitPerMinute: 2 });
    expect((await capture(plaintext, lead('9000000011'), { origin: SITE })).status).toBe(201);
    expect((await capture(plaintext, lead('9000000012'), { origin: SITE })).status).toBe(201);
    const third = await capture(plaintext, lead('9000000013'), { origin: SITE });
    expect(third.status).toBe(429);
    expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await leadCount()).toBe(2);
    expect((await deliveries())[0]).toMatchObject({ outcome: 'rejected_rate_limit' });
  });

  it('refuses a body over 16kb and a body that is not JSON, and logs both', async () => {
    const { plaintext } = await makeKey();
    const big = await capture(plaintext, lead('9876543210', { notes: 'x'.repeat(20_000) }), { origin: SITE });
    expect(big.status).toBe(413);
    const bad = await capture(plaintext, '{not json', { origin: SITE });
    expect(bad.status).toBe(400);
    const log = await deliveries();
    expect(log.map((d) => d.httpStatus).sort()).toEqual([400, 413]);
  });

  // --- browser preflight ------------------------------------------------------

  it('answers a preflight only for an origin that some active key lists', async () => {
    await makeKey();
    const pre = (origin: string) =>
      fetch(`${base}/api/capture/v1/leads`, {
        method: 'OPTIONS',
        headers: { origin, 'access-control-request-method': 'POST' },
      });
    const ok = await pre(SITE);
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe(SITE);
    expect(ok.headers.get('access-control-allow-headers')).toContain('X-Api-Key');
    expect((await pre('https://evil.example')).status).toBe(403);
  });

  // --- secret keys and signatures ---------------------------------------------

  describe('secret key with a signature', () => {
    const sign = (secret: string, ts: string, body: string) =>
      createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
    const now = () => String(Math.floor(Date.now() / 1000));

    async function signedKey() {
      const created = await makeKey({ kind: 'secret', allowedOrigins: [], requireSignature: true });
      expect(created.signingSecret).toBeTruthy();
      return created;
    }

    it('accepts a correctly signed request', async () => {
      const { plaintext, signingSecret } = await signedKey();
      const body = JSON.stringify(lead());
      const ts = now();
      const res = await capture(plaintext, body, {
        'x-timestamp': ts,
        'x-signature': sign(signingSecret!, ts, body),
      });
      expect(res.status).toBe(201);
      // A secret key is not for browsers: no CORS grant.
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    });

    it('refuses a missing, wrong or tampered signature', async () => {
      const { plaintext, signingSecret } = await signedKey();
      const body = JSON.stringify(lead());
      const ts = now();
      expect((await capture(plaintext, body)).status).toBe(401);
      expect((await capture(plaintext, body, { 'x-timestamp': ts, 'x-signature': sign('wrong', ts, body) })).status).toBe(401);
      const tampered = JSON.stringify(lead('9111111111'));
      expect(
        (await capture(plaintext, tampered, { 'x-timestamp': ts, 'x-signature': sign(signingSecret!, ts, body) })).status,
      ).toBe(401);
      expect(await leadCount()).toBe(0);
    });

    it('refuses a stale timestamp and a replayed request', async () => {
      const { plaintext, signingSecret } = await signedKey();
      const body = JSON.stringify(lead());

      const old = String(Math.floor(Date.now() / 1000) - 3600);
      const stale = await capture(plaintext, body, { 'x-timestamp': old, 'x-signature': sign(signingSecret!, old, body) });
      expect(stale.status).toBe(401);

      const ts = now();
      const headers = { 'x-timestamp': ts, 'x-signature': sign(signingSecret!, ts, body) };
      expect((await capture(plaintext, body, headers)).status).toBe(201);
      const replay = await capture(plaintext, body, headers);
      expect(replay.status).toBe(401);
      expect((await deliveries())[0].error).toContain('already used');
    });

    it('does not require a signature when the key was made without one', async () => {
      const { plaintext } = await makeKey({ kind: 'secret', allowedOrigins: [] });
      expect((await capture(plaintext, lead())).status).toBe(201);
    });
  });

  // --- our own website: extra fields, ads channel, job applications --------------

  describe('website fields (publicForm.apiFields)', () => {
    const stored = async (phone: string) =>
      (
        await query<{ source: string; data: Record<string, unknown> }>(
          `SELECT source, data FROM records WHERE entity_key = 'general-lead' AND phone LIKE $1`,
          [`%${phone}`],
        )
      ).rows[0];

    it('accepts campaign tags and the form name through a key, and keeps them', async () => {
      const { plaintext } = await makeKey({ kind: 'secret', allowedOrigins: [] });
      const res = await capture(
        plaintext,
        lead('9876500001', {
          company: 'Asha Stores',
          website_form: 'contact',
          interest: 'Website Development',
          utm_source: 'newsletter',
          utm_medium: 'email',
          utm_campaign: 'dec-offer',
        }),
      );
      expect(res.status).toBe(201);
      const row = await stored('9876500001');
      expect(row.source).toBe('web_form');
      expect(row.data).toMatchObject({ company: 'Asha Stores', website_form: 'contact', utm_campaign: 'dec-offer' });
    });

    it('gives a lead from an ad the Ads channel (ad click or paid medium)', async () => {
      const { plaintext } = await makeKey({ kind: 'secret', allowedOrigins: [] });
      expect((await capture(plaintext, lead('9876500002', { ad_click: 'google' }))).status).toBe(201);
      expect((await capture(plaintext, lead('9876500003', { utm_medium: 'cpc', utm_source: 'google' }))).status).toBe(201);
      expect((await stored('9876500002')).source).toBe('ads');
      expect((await stored('9876500003')).source).toBe('ads');
    });

    it('never accepts those fields on the hosted public form', async () => {
      const res = await fetch(`${base}/api/public/forms/general-lead`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(lead('9876500004', { utm_campaign: 'x' })),
      });
      expect(res.status).toBe(400);
      expect(await leadCount()).toBe(0);
    });

    it('takes job applications only through a key, never as a hosted form', async () => {
      expect((await fetch(`${base}/api/public/forms/job-application`)).status).toBe(404);
      const anonymous = await fetch(`${base}/api/public/forms/job-application`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ full_name: 'Ravi', phone: '9876500005', role_applied: 'Developer' }),
      });
      expect(anonymous.status).toBe(404);

      const { plaintext } = await makeKey({ kind: 'secret', allowedOrigins: [], targetEntity: 'job-application' });
      const res = await capture(plaintext, {
        full_name: 'Ravi Kumar',
        phone: '9876500005',
        email: 'ravi@example.com',
        role_applied: 'Full-stack developer',
        qualification: 'B.E. CSE',
      });
      expect(res.status).toBe(201);
      const rows = await query<{ status: string }>(`SELECT status FROM records WHERE entity_key = 'job-application'`);
      expect(rows.rows.map((r) => r.status)).toEqual(['new']);
    });
  });

  describe('ping (connection check from a website admin panel)', () => {
    const ping = (key: string, headers: Record<string, string> = {}) =>
      fetch(`${base}/api/capture/v1/ping`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key, ...headers },
        body: '{}',
      });
    const sign = (secret: string, body = '{}') => {
      const ts = String(Math.floor(Date.now() / 1000));
      return { 'x-timestamp': ts, 'x-signature': createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex') };
    };

    it('confirms a signed secret key and names its form, storing and logging nothing', async () => {
      const created = await makeKey({ kind: 'secret', allowedOrigins: [], requireSignature: true, label: 'Website leads' });
      const res = await ping(created.plaintext, sign(created.signingSecret!));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, targetEntity: 'general-lead', label: 'Website leads' });
      expect(await leadCount()).toBe(0);
      expect(await deliveries()).toHaveLength(0);
    });

    it('says what is wrong: bad signing secret, unknown key, browser key', async () => {
      const created = await makeKey({ kind: 'secret', allowedOrigins: [], requireSignature: true });
      const bad = await ping(created.plaintext, sign('not-the-secret'));
      expect(bad.status).toBe(401);
      expect(((await bad.json()) as { message: string }).message).toMatch(/signing secret is wrong/);
      expect((await ping('sk_live_unknown')).status).toBe(401);
      const pub = await makeKey();
      expect((await ping(pub.plaintext)).status).toBe(403);
    });
  });

  describe('ad lead forms (Google, Meta)', () => {
    const stored = async (phone: string) =>
      (
        await query<{ source: string; full_name: string; data: Record<string, unknown> }>(
          `SELECT source, full_name, data FROM records WHERE entity_key = 'general-lead' AND phone LIKE $1`,
          [`%${phone}`],
        )
      ).rows;

    const google = (body: unknown) =>
      fetch(`${base}/api/capture/v1/google-leads`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

    const googleLead = (key: string, leadId: string, phone: string) => ({
      lead_id: leadId,
      form_id: 111,
      campaign_id: 222,
      google_key: key,
      user_column_data: [
        { column_id: 'FULL_NAME', column_name: 'Full Name', string_value: 'Meena Iyer' },
        { column_id: 'PHONE_NUMBER', column_name: 'User Phone', string_value: phone },
        { column_id: 'EMAIL', string_value: 'meena@example.com' },
        { column_id: 'CITY', string_value: 'Chennai' },
        { column_name: 'Which service?', string_value: 'Billing software' },
      ],
    });

    it('stores a Google lead form lead once, as an Ads enquiry, with every answer', async () => {
      const { plaintext } = await makeKey({ kind: 'secret', allowedOrigins: [] });
      const first = await google(googleLead(plaintext, 'G-1', '+91 98765 00011'));
      expect(first.status).toBe(200);
      // Google retries: the same lead id never makes a second record.
      expect((await google(googleLead(plaintext, 'G-1', '+91 98765 00011'))).status).toBe(200);

      const rows = await stored('9876500011');
      expect(rows).toHaveLength(1);
      expect(rows[0].source).toBe('ads');
      expect(rows[0].full_name).toBe('Meena Iyer');
      expect(rows[0].data).toMatchObject({ website_form: 'google_form', ad_click: 'google', city: 'Chennai', utm_campaign: 'google-222' });
      expect(String(rows[0].data.notes)).toContain('Which service?: Billing software');

      const log = await deliveries();
      expect(log.map((d) => d.outcome)).toEqual(expect.arrayContaining(['accepted', 'duplicate']));
      expect(JSON.stringify(log)).not.toContain(plaintext);
    });

    it('shows each source on the Connections page, to admins only', async () => {
      const { plaintext } = await makeKey({ kind: 'secret', allowedOrigins: [] });
      await google(googleLead(plaintext, 'G-9', '9876500019'));
      await capture(plaintext, lead('9876500020'));
      const res = await admin('GET', '/connections');
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        sources: { source: string; accepted: number }[];
        hq: { enabled: boolean };
        meta: Record<string, boolean>;
      };
      expect(body.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'google', accepted: 1 }),
          expect.objectContaining({ source: 'website', accepted: 1 }),
        ]),
      );
      expect(body.hq.enabled).toBe(false);
      expect(Object.values(body.meta).every((v) => typeof v === 'boolean')).toBe(true);
      expect((await admin('GET', '/connections', undefined, await login('priya@test.local'))).status).toBe(403);
    });

    it('refuses a wrong key, a publishable key and a key that needs a signature', async () => {
      expect((await google(googleLead('sk_live_nope', 'G-2', '9876500012'))).status).toBe(401);
      const pub = await makeKey();
      expect((await google(googleLead(pub.plaintext, 'G-3', '9876500012'))).status).toBe(401);
      const signed = await makeKey({ kind: 'secret', allowedOrigins: [], requireSignature: true });
      const res = await google(googleLead(signed.plaintext, 'G-4', '9876500012'));
      expect(res.status).toBe(401);
      expect(((await res.json()) as { message: string }).message).toMatch(/signing off/);
      expect(await leadCount()).toBe(0);
    });

    describe('Meta Instant Forms', () => {
      const APP_SECRET = 'test-app-secret';
      let graph: Server;
      let graphHits = 0;

      beforeAll(async () => {
        graph = createServer((req, res) => {
          graphHits++;
          const id = decodeURIComponent((req.url ?? '').split('?')[0].split('/').pop() ?? '');
          if (!(req.url ?? '').includes('access_token=page-token')) {
            res.writeHead(400, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: { message: 'Invalid OAuth access token' } }));
            return;
          }
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              id,
              form_id: 'F1',
              ad_id: 'A1',
              campaign_id: 'C9',
              field_data: [
                { name: 'full_name', values: ['Karthik S'] },
                { name: 'phone_number', values: ['+919876500021'] },
                { name: 'email', values: ['karthik@example.com'] },
                { name: 'what_do_you_need?', values: ['Restaurant POS'] },
              ],
            }),
          );
        }).listen(0);
        process.env.META_GRAPH_URL = `http://127.0.0.1:${(graph.address() as AddressInfo).port}/v21.0`;
        process.env.META_APP_SECRET = APP_SECRET;
        process.env.META_VERIFY_TOKEN = 'verify-me';
        process.env.META_PAGE_TOKEN = 'page-token';
      });

      afterAll(async () => {
        await new Promise((r) => graph.close(r));
        for (const k of ['META_GRAPH_URL', 'META_APP_SECRET', 'META_VERIFY_TOKEN', 'META_PAGE_TOKEN', 'META_CAPTURE_KEY']) {
          delete process.env[k];
        }
      });

      const hook = (leadgenId: string, secret = APP_SECRET) => {
        const body = JSON.stringify({
          object: 'page',
          entry: [{ id: 'P1', changes: [{ field: 'leadgen', value: { leadgen_id: leadgenId, page_id: 'P1' } }] }],
        });
        const sig = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
        return fetch(`${base}/api/capture/v1/meta`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
          body,
        });
      };

      async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
        for (let i = 0; i < 50; i++) {
          const v = await fn();
          if (ok(v)) return v;
          await new Promise((r) => setTimeout(r, 100));
        }
        return fn();
      }

      it('answers the subscribe handshake only with the right token', async () => {
        const ok = await fetch(`${base}/api/capture/v1/meta?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`);
        expect(ok.status).toBe(200);
        expect(await ok.text()).toBe('12345');
        const bad = await fetch(`${base}/api/capture/v1/meta?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`);
        expect(bad.status).toBe(403);
      });

      it('refuses a webhook with a bad signature', async () => {
        const res = await hook('L-0', 'not-the-secret');
        expect(res.status).toBe(401);
        expect((await deliveries())[0]).toMatchObject({ outcome: 'rejected_auth' });
      });

      it('fetches the lead, stores it once as a Meta Ads enquiry', async () => {
        const { plaintext } = await makeKey({ kind: 'secret', allowedOrigins: [] });
        process.env.META_CAPTURE_KEY = plaintext;
        expect((await hook('L-1')).status).toBe(200);
        const rows = await waitFor(() => stored('9876500021'), (r) => r.length > 0);
        expect(rows).toHaveLength(1);
        expect(rows[0].source).toBe('ads');
        expect(rows[0].data).toMatchObject({ website_form: 'meta_form', ad_click: 'meta', utm_campaign: 'meta-C9' });
        expect(String(rows[0].data.notes)).toContain('what do you need?: Restaurant POS');

        // Meta resends the same leadgen_id: logged as a repeat, no second record.
        expect((await hook('L-1')).status).toBe(200);
        await waitFor(deliveries, (d) => d.some((x) => x.outcome === 'duplicate'));
        expect(await stored('9876500021')).toHaveLength(1);
      });

      it('logs a lead it could not fetch, with the reason', async () => {
        const { plaintext } = await makeKey({ kind: 'secret', allowedOrigins: [] });
        process.env.META_CAPTURE_KEY = plaintext;
        process.env.META_PAGE_TOKEN = 'expired';
        try {
          expect((await hook('L-2')).status).toBe(200);
          const log = await waitFor(deliveries, (d) => d.some((x) => x.httpStatus === 502));
          expect(log.find((x) => x.httpStatus === 502)?.error).toMatch(/Invalid OAuth access token/);
          expect(await leadCount()).toBe(0);
        } finally {
          process.env.META_PAGE_TOKEN = 'page-token';
        }
      });
    });
  });

  // --- admin test button ------------------------------------------------------

  it('sends a test lead through the real path and logs it', async () => {
    const { key } = await makeKey();
    const good = (await (await admin('POST', `/keys/${key.id}/test`, lead())).json()) as { outcome: string };
    expect(good.outcome).toBe('accepted');
    expect(await leadCount()).toBe(1);

    const bad = (await (await admin('POST', `/keys/${key.id}/test`, lead('9222222222', { bogus: 1 }))).json()) as {
      outcome: string;
    };
    expect(bad.outcome).toBe('rejected_unknown_field');

    await admin('POST', `/keys/${key.id}/revoke`);
    const revoked = (await (await admin('POST', `/keys/${key.id}/test`, lead('9333333333'))).json()) as {
      outcome: string;
    };
    expect(revoked.outcome).toBe('rejected_auth');
    expect(await leadCount()).toBe(1);
  });

  it('audits key creation and revocation without the key', async () => {
    const { key, plaintext } = await makeKey();
    await admin('POST', `/keys/${key.id}/revoke`);
    const rows = (await query<{ action: string; summary: string }>(
      `SELECT action, summary FROM audit_log WHERE entity_key = 'api_keys' ORDER BY id`,
    )).rows;
    expect(rows.map((r) => r.action)).toEqual(['api_key_create', 'api_key_revoke']);
    expect(JSON.stringify(rows)).not.toContain(plaintext);
  });

  it('answers 404 for an unknown or malformed key id', async () => {
    expect((await admin('POST', '/keys/00000000-0000-0000-0000-000000000000/revoke')).status).toBe(404);
    expect((await admin('POST', '/keys/not-a-uuid/revoke')).status).toBe(404);
    expect((await admin('POST', '/keys/not-a-uuid/test', lead())).status).toBe(404);
  });
});

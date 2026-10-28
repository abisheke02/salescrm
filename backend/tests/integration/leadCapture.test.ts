/**
 * Website lead capture over real HTTP and a real database.
 *
 * The caller is code we do not control, so most of these are about refusals:
 * every one has to be refused for the right reason, named for their developer,
 * and appear in the delivery log.
 */

import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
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
    const res = await capture(plaintext, lead('9876543210', { utm_source: 'ads', status: 'won', owner_id: 'x' }), {
      origin: SITE,
    });
    expect(res.status).toBe(400);
    const { message } = (await res.json()) as { message: string };
    expect(message).toContain('utm_source');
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

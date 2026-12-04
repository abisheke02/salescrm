/**
 * Public forms against a real database, over real HTTP.
 *
 * The properties that matter: a stranger can write ONLY the declared fields,
 * the server owns source/status/owner, a repeat phone number looks exactly like
 * a new one, and the route throttles.
 */

import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetPublicFormLimits } from '../../src/api/publicForms.js';
import { createApp } from '../../src/server.js';
import { query } from '../../src/db/index.js';
import {
  createUser,
  setupDatabase,
  teardownDatabase,
  truncateAll,
  TEST_DB,
  type TestUser,
} from './helpers.js';

const run = TEST_DB ? describe : describe.skip;

run('public forms over HTTP', () => {
  let server: Server;
  let base: string;
  let karthik: TestUser;
  let divya: TestUser;

  const post = (entity: string, body: unknown) =>
    fetch(`${base}/api/public/forms/${entity}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const count = async (entity: string) =>
    Number(
      (await query<{ n: string }>(
        `SELECT count(*)::text AS n FROM records WHERE entity_key = $1`,
        [entity],
      )).rows[0].n,
    );

  let phone = 6001;
  const valid = () => {
    phone += 1;
    return { full_name: `Visitor ${phone}`, phone: `+91900000${phone}` };
  };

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
    resetPublicFormLimits();
    await truncateAll();
    // Created in this order, so round-robin starts with Karthik.
    karthik = await createUser('karthik@test.local', 'agent', 'Karthik');
    divya = await createUser('divya@test.local', 'agent', 'Divya');
  }, 60_000);

  it('serves only the writable fields as the form schema', async () => {
    const res = await fetch(`${base}/api/public/forms/general-lead`);
    expect(res.status).toBe(200);
    const schema = (await res.json()) as { fields: { name: string }[] };
    const names = schema.fields.map((f) => f.name);
    expect(names).toContain('full_name');
    expect(names).not.toContain('status');
    expect(names).not.toContain('owner_id');
  });

  it('404s for an entity with no public form, and for an unknown one', async () => {
    expect((await fetch(`${base}/api/public/forms/campaign`)).status).toBe(404);
    expect((await fetch(`${base}/api/public/forms/nope`)).status).toBe(404);
    expect((await post('campaign', valid())).status).toBe(404);
  });

  it('closes the form of a hidden entity, storing nothing', async () => {
    // gym-lead has a public form in its config but is hidden in _metadata.yaml.
    expect((await fetch(`${base}/api/public/forms/gym-lead`)).status).toBe(404);
    expect((await post('gym-lead', valid())).status).toBe(404);
    expect(await count('gym-lead')).toBe(0);
  });

  it('creates a lead with server-set source and status, and assigns an owner', async () => {
    const res = await post('general-lead', valid());
    expect(res.status).toBe(201);

    const row = (await query(`SELECT * FROM records WHERE entity_key = 'general-lead'`)).rows[0];
    expect(row.source).toBe('web_form');
    expect(row.status).toBe('new');
    expect(row.owner_id).toBe(karthik.id);
  });

  it('rotates leads between agents', async () => {
    await post('general-lead', valid());
    await post('general-lead', valid());
    await post('general-lead', valid());
    const owners = (
      await query<{ owner_id: string }>(
        `SELECT owner_id FROM records WHERE entity_key = 'general-lead' ORDER BY created_at`,
      )
    ).rows.map((r) => r.owner_id);
    expect(owners).toEqual([karthik.id, divya.id, karthik.id]);
  });

  it('leaves a lead unassigned, not lost, when there are no agents', async () => {
    await query(`UPDATE users SET active = false`);
    const res = await post('general-lead', valid());
    expect(res.status).toBe(201);
    const row = (await query(`SELECT owner_id FROM records WHERE entity_key = 'general-lead'`)).rows[0];
    expect(row.owner_id).toBeNull();
  });

  it('refuses fields outside writableFields, naming them, and stores nothing', async () => {
    const res = await post('general-lead', { ...valid(), status: 'joined', owner_id: karthik.id });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message: string };
    expect(body.message).toContain('status');
    expect(body.message).toContain('owner_id');
    expect(await count('general-lead')).toBe(0);
  });

  it('returns field errors for invalid input', async () => {
    const res = await post('general-lead', { full_name: 'No Phone' });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { fields: Record<string, string> };
    expect(body.fields.phone).toBeTruthy();
    expect(await count('general-lead')).toBe(0);
  });

  it('looks successful to a bot that fills the honeypot, and stores nothing', async () => {
    const res = await post('general-lead', { ...valid(), website_url: 'http://spam.example' });
    expect(res.status).toBe(201);
    expect(await count('general-lead')).toBe(0);
  });

  it('answers a repeat phone number exactly like a new one, and stores one lead', async () => {
    const body = valid();
    const first = await post('general-lead', body);
    const second = await post('general-lead', body);
    expect(second.status).toBe(first.status);
    expect(await second.json()).toEqual(await first.json());
    expect(await count('general-lead')).toBe(1);
  });

  it('records the submission in the audit log as the public form', async () => {
    await post('general-lead', valid());
    const audit = (await query(`SELECT actor_name, action, actor_id FROM audit_log`)).rows[0];
    expect(audit.actor_name).toBe('public form');
    expect(audit.action).toBe('create');
    expect(audit.actor_id).toBeNull();
  });

  it('rejects a body over 16kb', async () => {
    const res = await post('general-lead', { ...valid(), notes: 'x'.repeat(20_000) });
    expect(res.status).toBe(413);
    expect(await count('general-lead')).toBe(0);
  });

  it('throttles after the configured number of submissions a minute', async () => {
    // Invalid bodies still count: the limiter runs before validation.
    const statuses: number[] = [];
    for (let i = 0; i < 12; i += 1) statuses.push((await post('general-lead', {})).status);
    expect(statuses.slice(0, 10).every((s) => s === 422)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });
});

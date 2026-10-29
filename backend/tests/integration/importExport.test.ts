/**
 * CSV import and export over real HTTP and a real database.
 *
 * What matters: plan writes nothing, commit does not believe a forged plan, a
 * duplicate or unsubscribed contact is never re-added, an agent's import and export
 * stay inside their own records, and an export cannot smuggle in a spreadsheet formula.
 */

import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { query } from '../../src/db/index.js';
import { createApp } from '../../src/server.js';
import {
  createUser,
  setupDatabase,
  teardownDatabase,
  truncateAll,
  TEST_DB,
  type TestUser,
} from './helpers.js';

const run = TEST_DB ? describe : describe.skip;
const PASSWORD = 'a-long-test-password';

interface Plan {
  create: number;
  duplicate: number;
  error: number;
  blocked: number;
  ignoredColumns: string[];
  rows: { row: number; action: string; values: Record<string, unknown>; errors: Record<string, string>; duplicateOfName?: string; duplicateOfId?: string; blockedReason?: string }[];
}

run('CSV import and export over HTTP', () => {
  let server: Server;
  let base: string;
  let manager: TestUser;
  let karthik: TestUser;
  let divya: TestUser;
  let token: Record<string, string>;

  async function login(email: string): Promise<string> {
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    return ((await res.json()) as { token: string }).token;
  }

  const call = (who: string, method: string, path: string, body?: unknown) =>
    fetch(`${base}/api${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token[who]}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const map = (...pairs: [string, string | null][]) => pairs.map(([column, field]) => ({ column, field }));
  const LEAD_MAP = map(['Name', 'full_name'], ['Mobile', 'phone'], ['Email', 'email']);

  const plan = async (who: string, entity: string, rows: object[], mapping: object[], assignTo: string | null = null) => {
    const res = await call(who, 'POST', `/${entity}/import/plan`, { rows, mapping, assignTo });
    return { status: res.status, body: (await res.json()) as Plan & { message?: string } };
  };

  const count = async (entity: string) =>
    Number((await query<{ c: string }>(`SELECT count(*)::text c FROM records WHERE entity_key = $1 AND deleted_at IS NULL`, [entity])).rows[0].c);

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
    manager = await createUser('priya@test.local', 'manager', 'Priya');
    karthik = await createUser('karthik@test.local', 'agent', 'Karthik');
    divya = await createUser('divya@test.local', 'agent', 'Divya');
    token = {
      manager: await login(manager.email),
      karthik: await login(karthik.email),
      divya: await login(divya.email),
    };
  }, 60_000);

  it('plans a clean file without writing anything', async () => {
    const { status, body } = await plan('manager', 'general-lead', [
      { Name: 'Meera Nataraj', Mobile: '9876543210', Email: 'meera@example.com' },
      { Name: 'Ravi Kumar', Mobile: '9876543211', Email: '' },
    ], LEAD_MAP);
    expect(status).toBe(200);
    expect(body.create).toBe(2);
    expect(body.rows[0].values).toMatchObject({ full_name: 'Meera Nataraj', phone: '+919876543210', source: 'import', status: 'new' });
    expect(await count('general-lead')).toBe(0);
  });

  it('reports each problem row with its reason, and lists ignored columns', async () => {
    const { body } = await plan('manager', 'general-lead', [
      { Name: 'A', Mobile: '12', Email: 'nope', Notes: 'x' },
      { Name: 'Good Name', Mobile: '9876543210', Email: '', Notes: 'x' },
    ], [...LEAD_MAP, { column: 'Notes', field: null }]);
    expect(body.error).toBe(1);
    expect(body.create).toBe(1);
    expect(Object.keys(body.rows[0].errors).length).toBeGreaterThan(0);
    expect(body.ignoredColumns).toEqual(['Notes']);
  });

  it('refuses to map a column to a field the importer cannot set', async () => {
    for (const field of ['source', 'not_a_field']) {
      const res = await plan('manager', 'general-lead', [{ A: 'x' }], map(['A', field]));
      expect(res.status).toBe(400);
      expect(res.body.message).toContain(field);
    }
    // An agent owns what they import, so they may not choose an owner per row.
    const agent = await plan('karthik', 'general-lead', [{ A: 'x' }], map(['A', 'owner_id']));
    expect(agent.status).toBe(400);
  });

  it('matches an owner column by name or email, and flags a name nobody has', async () => {
    const { body } = await plan(
      'manager',
      'general-lead',
      [
        { Name: 'One Person', Mobile: '9876543210', Owner: 'karthik' },
        { Name: 'Two Person', Mobile: '9876543211', Owner: 'DIVYA@test.local' },
        { Name: 'Three Person', Mobile: '9876543212', Owner: 'Nobody Here' },
        { Name: 'Four Person', Mobile: '9876543213', Owner: '' },
      ],
      [...map(['Name', 'full_name'], ['Mobile', 'phone'], ['Owner', 'owner_id'])],
      manager.id,
    );
    expect(body.rows[0].values.owner_id).toBe(karthik.id);
    expect(body.rows[1].values.owner_id).toBe(divya.id);
    expect(body.rows[2].action).toBe('error');
    expect(body.rows[2].errors.owner_id).toContain('Nobody Here');
    // A blank owner cell falls back to "assign everything to".
    expect(body.rows[3].values.owner_id).toBe(manager.id);
  });

  it('can be run twice: a record with the same legacy_id is skipped, not doubled', async () => {
    const rows = [
      { Id: 'OPP-1', Name: 'ERP rollout', Account: 'Sri Lakshmi Textiles' },
      { Id: 'OPP-2', Name: 'Support contract', Account: 'Sri Lakshmi Textiles' },
    ];
    const mapping = map(['Id', 'legacy_id'], ['Name', 'full_name'], ['Account', 'account_name']);
    const first = await plan('manager', 'opportunity', rows, mapping);
    expect(first.body.create).toBe(2);
    await call('manager', 'POST', '/opportunity/import/commit', { plan: first.body });

    const second = await plan('manager', 'opportunity', [...rows, { Id: 'OPP-3', Name: 'New deal', Account: 'Acme' }], mapping);
    expect(second.body.rows.map((r) => r.action)).toEqual(['duplicate', 'duplicate', 'create']);
    expect(second.body.rows[0].duplicateOfName).toBe('ERP rollout');
    await call('manager', 'POST', '/opportunity/import/commit', { plan: second.body });
    expect(await count('opportunity')).toBe(3);
  });

  it('commits only the rows marked create and creates real records', async () => {
    const rows = [
      { Name: 'Meera Nataraj', Mobile: '9876543210', Email: '' },
      { Name: 'Ravi Kumar', Mobile: '9876543211', Email: '' },
    ];
    const { body } = await plan('manager', 'general-lead', rows, LEAD_MAP);
    const res = await call('manager', 'POST', '/general-lead/import/commit', { plan: body });
    expect(await res.json()).toMatchObject({ created: 2, skipped: 0, failures: [] });
    expect(await count('general-lead')).toBe(2);

    const audit = await query<{ summary: string }>(`SELECT summary FROM audit_log WHERE action = 'import'`);
    expect(audit.rows[0].summary).toContain('Imported 2');
  });

  it('marks a phone already in the CRM, and one repeated in the file, as duplicate', async () => {
    await call('manager', 'POST', '/general-lead', { full_name: 'Existing Person', phone: '9876543210' });
    const { body } = await plan('manager', 'general-lead', [
      { Name: 'Same Number', Mobile: '9876543210', Email: '' },
      { Name: 'New One', Mobile: '9876500001', Email: '' },
      { Name: 'New One Again', Mobile: '9876500001', Email: '' },
    ], LEAD_MAP);
    expect(body.rows.map((r) => r.action)).toEqual(['duplicate', 'create', 'duplicate']);
    expect(body.rows[0].duplicateOfName).toBe('Existing Person');
    expect(body.rows[2].duplicateOfName).toContain('row 2');
  });

  it('never re-adds a contact who unsubscribed', async () => {
    const created = (await (await call('manager', 'POST', '/general-lead', { full_name: 'Gone Away', phone: '9876543210' })).json()) as { id: string };
    await query(`UPDATE records SET data = data || '{"unsubscribed_at": "2026-09-01"}'::jsonb WHERE id = $1`, [created.id]);
    const { body } = await plan('manager', 'general-lead', [{ Name: 'Gone Away', Mobile: '9876543210', Email: '' }], LEAD_MAP);
    expect(body.rows[0].action).toBe('blocked');
    expect(body.rows[0].blockedReason).toContain('unsubscribed');
  });

  it('does not reveal a record the importer cannot see', async () => {
    await call('manager', 'POST', '/general-lead', { full_name: 'Divya Private Lead', phone: '9876543210', owner_id: divya.id });
    const { body } = await plan('karthik', 'general-lead', [{ Name: 'Probe', Mobile: '9876543210', Email: '' }], LEAD_MAP);
    expect(body.rows[0].action).toBe('duplicate');
    expect(body.rows[0].duplicateOfName).toBeUndefined();
    expect(body.rows[0].duplicateOfId).toBeUndefined();
  });

  it('gives an agent ownership of what they import, whatever they ask for', async () => {
    const { body } = await plan('karthik', 'general-lead', [{ Name: 'Mine Now', Mobile: '9876543210', Email: '' }], LEAD_MAP, divya.id);
    expect(body.rows[0].values.owner_id).toBe(karthik.id);
    await call('karthik', 'POST', '/general-lead/import/commit', { plan: body });
    const owner = await query<{ owner_id: string }>(`SELECT owner_id FROM records WHERE entity_key = 'general-lead'`);
    expect(owner.rows[0].owner_id).toBe(karthik.id);
  });

  it('lets a manager assign the whole file to one person', async () => {
    const { body } = await plan('manager', 'general-lead', [{ Name: 'Hand Over', Mobile: '9876543210', Email: '' }], LEAD_MAP, divya.id);
    expect(body.rows[0].values.owner_id).toBe(divya.id);
    const bad = await plan('manager', 'general-lead', [{ Name: 'Hand Over', Mobile: '9876543210', Email: '' }], LEAD_MAP, '00000000-0000-0000-0000-000000000000');
    expect(bad.status).toBe(400);
  });

  it('does not believe a forged plan: invalid and forbidden rows are not saved', async () => {
    const forged = {
      rows: [
        { row: 1, action: 'create', values: { full_name: 'Valid Person', phone: '+919876543210', status: 'new', source: 'import' }, errors: {} },
        { row: 2, action: 'create', values: { full_name: 'X', phone: 'garbage' }, errors: {} },
        { row: 3, action: 'duplicate', values: { full_name: 'Skipped Row', phone: '+919876543299' }, errors: {} },
      ],
    };
    const res = await call('manager', 'POST', '/general-lead/import/commit', { plan: forged });
    const result = (await res.json()) as { created: number; failures: { row: number }[] };
    expect(result.created).toBe(1);
    expect(result.failures.map((f) => f.row)).toEqual([2]);
    expect(await count('general-lead')).toBe(1);
  });

  it('refuses an import from a role that cannot create, and a file over the row limit', async () => {
    const order = await plan('karthik', 'order', [{ Client: 'Acme', Value: '100' }], map(['Client', 'full_name'], ['Value', 'value']));
    expect(order.status).toBe(403);

    const many = Array.from({ length: 1001 }, (_, i) => ({ Name: `Person ${i}`, Mobile: '', Email: '' }));
    const big = await plan('manager', 'general-lead', many, LEAD_MAP);
    expect(big.status).toBe(413);
  });

  it('imports opportunities, reading Indian dates, amounts and stage labels', async () => {
    const { body } = await plan('manager', 'opportunity', [
      { Opportunity: 'ERP rollout', Account: 'Sri Lakshmi Textiles', Stage: 'Proposal Submitted', Value: '₹2,50,000', Closing: '15-12-2026', Source: 'Inside Sales' },
    ], map(['Opportunity', 'full_name'], ['Account', 'account_name'], ['Stage', 'status'], ['Value', 'value'], ['Closing', 'expected_closure_date'], ['Source', 'source']));
    expect(body.create).toBe(1);
    expect(body.rows[0].values).toMatchObject({ status: 'proposal_submitted', value: 250000, expected_closure_date: '2026-12-15', source: 'Inside Sales' });
    await call('manager', 'POST', '/opportunity/import/commit', { plan: body });
    expect(await count('opportunity')).toBe(1);
  });

  it('exports a template with the importable columns only', async () => {
    const res = await call('manager', 'GET', '/general-lead/import/template');
    const { csv } = (await res.json()) as { csv: string };
    const header = csv.replace('﻿', '').split('\r\n')[0].split(',');
    expect(header).toContain('full_name');
    expect(header).toContain('phone');
    expect(header).toContain('owner_id'); // a manager may name the owner per row
    expect(header).not.toContain('source'); // stamped by the server

    const agent = (await (await call('karthik', 'GET', '/general-lead/import/template')).json()) as { csv: string };
    expect(agent.csv.split('\r\n')[0]).not.toContain('owner_id');
  });

  it('exports with owner names, honours filters, and writes an audit row', async () => {
    await call('manager', 'POST', '/general-lead', { full_name: 'First Lead', phone: '9876543210', owner_id: karthik.id });
    await call('manager', 'POST', '/general-lead', { full_name: 'Second Lead', phone: '9876543211', owner_id: divya.id, notes: 'has, a comma' });

    const all = (await (await call('manager', 'GET', '/general-lead/export')).json()) as { csv: string; count: number };
    expect(all.count).toBe(2);
    expect(all.csv.startsWith('﻿')).toBe(true);
    expect(all.csv).toContain('Karthik');
    expect(all.csv).toContain('"has, a comma"');

    const search = (await (await call('manager', 'GET', '/general-lead/export?search=Second')).json()) as { count: number };
    expect(search.count).toBe(1);

    const audit = await query<{ summary: string }>(`SELECT summary FROM audit_log WHERE action = 'export'`);
    expect(audit.rows).toHaveLength(2);
  });

  it('exports only an agent\'s own records', async () => {
    await call('manager', 'POST', '/general-lead', { full_name: 'Karthik Lead', phone: '9876543210', owner_id: karthik.id });
    await call('manager', 'POST', '/general-lead', { full_name: 'Divya Lead', phone: '9876543211', owner_id: divya.id });
    const mine = (await (await call('karthik', 'GET', '/general-lead/export')).json()) as { csv: string; count: number };
    expect(mine.count).toBe(1);
    expect(mine.csv).toContain('Karthik Lead');
    expect(mine.csv).not.toContain('Divya Lead');
  });

  it('neutralises a formula typed into a record before it is exported', async () => {
    await call('manager', 'POST', '/general-lead', { full_name: '=HYPERLINK("http://evil.example")', phone: '9876543210' });
    const { csv } = (await (await call('manager', 'GET', '/general-lead/export')).json()) as { csv: string };
    expect(csv).not.toMatch(/,=HYPERLINK/);
    expect(csv).toContain("'=HYPERLINK");
  });

  it('requires sign-in', async () => {
    expect((await fetch(`${base}/api/general-lead/export`)).status).toBe(401);
    expect((await fetch(`${base}/api/general-lead/import/plan`, { method: 'POST' })).status).toBe(401);
  });
});

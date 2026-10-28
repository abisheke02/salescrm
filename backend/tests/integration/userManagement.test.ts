/**
 * User management over real HTTP and a real database.
 *
 * What matters: only an admin can do any of it, no password hash ever leaves the
 * server, a deactivation or role change bites on the very next request (not 8
 * hours later), and an admin cannot lock themselves out.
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

// The real floor, whatever the developer's .env relaxes it to.
process.env.MIN_PASSWORD_LENGTH = '12';

const PASSWORD = 'a-long-test-password';

run('user management over HTTP', () => {
  let server: Server;
  let base: string;
  let admin: TestUser;
  let agent: TestUser;

  async function login(email: string, password = PASSWORD): Promise<string> {
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status}`);
    return ((await res.json()) as { token: string }).token;
  }

  const call = (token: string, method: string, path: string, body?: unknown) =>
    fetch(`${base}/api/admin${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  let adminToken: string;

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
    admin = await createUser('boss@test.local', 'admin', 'Boss');
    agent = await createUser('karthik@test.local', 'agent', 'Karthik');
    adminToken = await login(admin.email);
  }, 60_000);

  it('refuses every route to a non-admin', async () => {
    const token = await login(agent.email);
    expect((await call(token, 'GET', '/users')).status).toBe(403);
    expect((await call(token, 'POST', '/users', { email: 'x@y.in', name: 'X Y', role: 'agent' })).status).toBe(403);
    expect((await call(token, 'PATCH', `/users/${agent.id}`, { role: 'admin' })).status).toBe(403);
    expect((await call(token, 'POST', `/users/${agent.id}/reset-password`, {})).status).toBe(403);
  });

  it('refuses an unauthenticated caller', async () => {
    const res = await fetch(`${base}/api/admin/users`);
    expect(res.status).toBe(401);
  });

  it('lists users without any password material', async () => {
    const res = await call(adminToken, 'GET', '/users');
    expect(res.status).toBe(200);
    const rows = (await res.json()) as Record<string, unknown>[];
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(Object.keys(row)).not.toContain('password_hash');
      expect(Object.keys(row)).not.toContain('password');
    }
  });

  it('creates a user with a chosen password who can then sign in', async () => {
    const res = await call(adminToken, 'POST', '/users', {
      email: 'Divya@Test.Local',
      name: 'Divya',
      role: 'agent',
      password: 'divya-secret-12345',
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { user: { email: string }; generatedPassword?: string };
    expect(body.user.email).toBe('divya@test.local');
    expect(body.generatedPassword).toBeUndefined();
    expect(await login('divya@test.local', 'divya-secret-12345')).toBeTruthy();
  });

  it('generates a password when none is given, returns it once, and it works', async () => {
    const res = await call(adminToken, 'POST', '/users', { email: 'new@test.local', name: 'New Person', role: 'manager' });
    const body = (await res.json()) as { generatedPassword: string };
    expect(body.generatedPassword.length).toBeGreaterThanOrEqual(12);
    expect(await login('new@test.local', body.generatedPassword)).toBeTruthy();
  });

  it('rejects a short password, a bad email, a bad role and a duplicate', async () => {
    const short = await call(adminToken, 'POST', '/users', { email: 'a@test.local', name: 'Aaa', role: 'agent', password: 'short' });
    expect(short.status).toBe(422);
    expect(((await short.json()) as { fields: Record<string, string> }).fields.password).toBeTruthy();

    const badEmail = await call(adminToken, 'POST', '/users', { email: 'nope', name: 'Aaa', role: 'agent' });
    expect(((await badEmail.json()) as { fields: Record<string, string> }).fields.email).toBeTruthy();

    const badRole = await call(adminToken, 'POST', '/users', { email: 'b@test.local', name: 'Bbb', role: 'god' });
    expect(((await badRole.json()) as { fields: Record<string, string> }).fields.role).toBeTruthy();

    const dup = await call(adminToken, 'POST', '/users', { email: 'KARTHIK@test.local', name: 'Karthik Two', role: 'agent' });
    expect(dup.status).toBe(409);
  });

  it('applies a deactivation on the very next request, not when the token expires', async () => {
    const token = await login(agent.email);
    expect((await fetch(`${base}/api/entities`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);

    const res = await call(adminToken, 'PATCH', `/users/${agent.id}`, { active: false });
    expect(res.status).toBe(200);

    expect((await fetch(`${base}/api/entities`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
  });

  it('applies a role change on the very next request', async () => {
    const token = await login(agent.email);
    expect((await call(token, 'GET', '/users')).status).toBe(403);
    await call(adminToken, 'PATCH', `/users/${agent.id}`, { role: 'admin' });
    expect((await call(token, 'GET', '/users')).status).toBe(200);
  });

  it('will not let an admin demote or deactivate themselves', async () => {
    const demote = await call(adminToken, 'PATCH', `/users/${admin.id}`, { role: 'agent' });
    expect(demote.status).toBe(400);
    const off = await call(adminToken, 'PATCH', `/users/${admin.id}`, { active: false });
    expect(off.status).toBe(400);
    // Renaming oneself is fine.
    expect((await call(adminToken, 'PATCH', `/users/${admin.id}`, { name: 'The Boss' })).status).toBe(200);
  });

  it('resets a password: the old one stops working, the new one works', async () => {
    const res = await call(adminToken, 'POST', `/users/${agent.id}/reset-password`, { password: 'brand-new-password-1' });
    expect(res.status).toBe(200);
    await expect(login(agent.email, PASSWORD)).rejects.toThrow();
    expect(await login(agent.email, 'brand-new-password-1')).toBeTruthy();
  });

  it('generates a reset password when none is given', async () => {
    const res = await call(adminToken, 'POST', `/users/${agent.id}/reset-password`, {});
    const body = (await res.json()) as { generatedPassword: string };
    expect(await login(agent.email, body.generatedPassword)).toBeTruthy();
  });

  it('answers 404 for an unknown or malformed user id', async () => {
    expect((await call(adminToken, 'PATCH', '/users/00000000-0000-0000-0000-000000000000', { name: 'Zed Zed' })).status).toBe(404);
    expect((await call(adminToken, 'PATCH', '/users/not-a-uuid', { name: 'Zed Zed' })).status).toBe(404);
    expect((await call(adminToken, 'POST', '/users/not-a-uuid/reset-password', {})).status).toBe(404);
  });

  it('audits each change and never writes a password into the trail', async () => {
    const created = await call(adminToken, 'POST', '/users', { email: 'z@test.local', name: 'Zed Zed', role: 'agent', password: 'zed-very-secret-123' });
    const id = ((await created.json()) as { user: { id: string } }).user.id;
    await call(adminToken, 'PATCH', `/users/${id}`, { role: 'manager' });
    await call(adminToken, 'POST', `/users/${id}/reset-password`, { password: 'zed-another-secret-1' });

    const rows = (await query<{ action: string; summary: string }>(`SELECT action, summary FROM audit_log WHERE entity_key = 'users' ORDER BY id`)).rows;
    expect(rows.map((r) => r.action)).toEqual(['user_create', 'user_update', 'password_reset']);
    const all = JSON.stringify(rows);
    expect(all).not.toContain('secret');
  });
});

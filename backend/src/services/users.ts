/**
 * services/users.ts - Account management for administrators.
 *
 * Add a user, change a name or role, deactivate, reset a password. Routing and
 * the admin-only check live in api/users.ts; the rules live here so they can be
 * tested without HTTP.
 *
 * Rules worth knowing:
 *   - Passwords are never returned, logged or put in the audit trail. The one
 *     exception is a password WE generated: it is returned once to the admin who
 *     asked for it, because that is the only moment it can be handed over.
 *   - An administrator cannot change their own role or deactivate themselves.
 *     That is how a system ends up with no admin and no way back in.
 *   - Deactivating takes effect on the next request (middleware re-reads the
 *     user), not when the old token expires.
 */

import { query } from '../db/index.js';
import { generatePassword, hashPassword } from './auth.js';

export const ROLES = ['admin', 'manager', 'agent'] as const;
export type Role = (typeof ROLES)[number];

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export class UserError extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 422,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = 'UserError';
  }
}

export interface UserAccount {
  id: string;
  email: string;
  name: string;
  role: string;
  active: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface AdminActor {
  id: string;
  name: string;
}

const COLUMNS = 'id, email, name, role, active, last_login_at, created_at';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function audit(actor: AdminActor, action: string, userId: string, summary: string) {
  await query(
    `INSERT INTO audit_log (actor_id, actor_name, action, entity_key, record_id, summary)
     VALUES ($1, $2, $3, 'users', $4, $5)`,
    [actor.id, actor.name, action, userId, summary],
  );
}

export async function listUsers(): Promise<UserAccount[]> {
  const result = await query<UserAccount>(`SELECT ${COLUMNS} FROM users ORDER BY active DESC, name`);
  return result.rows;
}

export async function createUser(
  input: { email?: unknown; name?: unknown; role?: unknown; password?: unknown },
  actor: AdminActor,
): Promise<{ user: UserAccount; generatedPassword?: string }> {
  const email = String(input.email ?? '').trim().toLowerCase();
  const name = String(input.name ?? '').trim();
  const role = String(input.role ?? '');

  const fields: Record<string, string> = {};
  if (!EMAIL_RE.test(email)) fields.email = 'Enter a valid email address';
  if (name.length < 2 || name.length > 120) fields.name = 'Name must be 2 to 120 characters';
  if (!(ROLES as readonly string[]).includes(role)) fields.role = `Role must be one of: ${ROLES.join(', ')}`;
  if (Object.keys(fields).length > 0) throw new UserError(422, 'Validation failed', fields);

  const supplied = typeof input.password === 'string' && input.password !== '' ? input.password : undefined;
  const password = supplied ?? generatePassword();

  let hash: string;
  try {
    hash = await hashPassword(password);
  } catch (err) {
    throw new UserError(422, 'Validation failed', { password: (err as Error).message });
  }

  const taken = await query('SELECT 1 FROM users WHERE email = $1', [email]);
  if (taken.rows.length > 0) {
    throw new UserError(409, 'A user with that email already exists', { email: 'Already in use' });
  }

  const result = await query<UserAccount>(
    `INSERT INTO users (email, name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
    [email, name, role, hash],
  );
  const user = result.rows[0];
  await audit(actor, 'user_create', user.id, `Created ${role} account for ${email}`);
  return { user, ...(supplied ? {} : { generatedPassword: password }) };
}

export async function updateUser(
  id: string,
  patch: { name?: unknown; role?: unknown; active?: unknown },
  actor: AdminActor,
): Promise<UserAccount> {
  if (!UUID_RE.test(id)) throw new UserError(404, 'User not found');
  const existing = await query<UserAccount>(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [id]);
  const current = existing.rows[0];
  if (!current) throw new UserError(404, 'User not found');

  const fields: Record<string, string> = {};
  let name = current.name;
  let role = current.role;
  let active = current.active;

  if (patch.name !== undefined) {
    name = String(patch.name).trim();
    if (name.length < 2 || name.length > 120) fields.name = 'Name must be 2 to 120 characters';
  }
  if (patch.role !== undefined) {
    role = String(patch.role);
    if (!(ROLES as readonly string[]).includes(role)) fields.role = `Role must be one of: ${ROLES.join(', ')}`;
  }
  if (patch.active !== undefined) {
    if (typeof patch.active !== 'boolean') fields.active = 'Must be true or false';
    else active = patch.active;
  }
  if (Object.keys(fields).length > 0) throw new UserError(422, 'Validation failed', fields);

  if (id === actor.id && (role !== current.role || active !== current.active)) {
    throw new UserError(400, 'You cannot change your own role or deactivate your own account');
  }

  const result = await query<UserAccount>(
    `UPDATE users SET name = $2, role = $3, active = $4, updated_at = now()
     WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, name, role, active],
  );

  const changes: string[] = [];
  if (name !== current.name) changes.push('name');
  if (role !== current.role) changes.push(`role ${current.role} -> ${role}`);
  if (active !== current.active) changes.push(active ? 'reactivated' : 'deactivated');
  if (changes.length > 0) {
    await audit(actor, 'user_update', id, `Updated ${current.email}: ${changes.join(', ')}`);
  }
  return result.rows[0];
}

export async function resetPassword(
  id: string,
  supplied: unknown,
  actor: AdminActor,
): Promise<{ generatedPassword?: string }> {
  if (!UUID_RE.test(id)) throw new UserError(404, 'User not found');
  const existing = await query<{ email: string }>('SELECT email FROM users WHERE id = $1', [id]);
  if (existing.rows.length === 0) throw new UserError(404, 'User not found');

  const given = typeof supplied === 'string' && supplied !== '' ? supplied : undefined;
  const password = given ?? generatePassword();

  let hash: string;
  try {
    hash = await hashPassword(password);
  } catch (err) {
    throw new UserError(422, 'Validation failed', { password: (err as Error).message });
  }

  await query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [id, hash]);
  await audit(actor, 'password_reset', id, `Password reset for ${existing.rows[0].email}`);
  return given ? {} : { generatedPassword: password };
}

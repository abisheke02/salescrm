/**
 * middleware/rbac.ts - Role permission enforcement. Config-driven, three layers.
 *
 *   1. ENTITY  - may this role touch this entity at all?
 *   2. ROW     - which records of it? Becomes a WHERE clause, never a
 *                post-fetch filter: filtering after fetching still leaks
 *                through pagination counts, aggregates and exports.
 *   3. FIELD   - which fields of a visible record? `hidden` is STRIPPED from
 *                the response server-side; `readonly` is rejected on write.
 *
 * DEFAULT DENY throughout. An unknown role, permission or route is a denial.
 */

import type {
  EntityConfig,
  FieldPermission,
  PermissionConfig,
} from '../config/types.js';

export type Action = 'create' | 'read' | 'update' | 'delete';

export interface Actor {
  id: string;
  role: string;
}

export class ForbiddenError extends Error {
  readonly status = 403;
  constructor(message = 'Not permitted') {
    super(message);
    this.name = 'ForbiddenError';
  }
}

// --- layer 1: entity -------------------------------------------------------

export function can(config: EntityConfig, action: Action, actor: Actor): boolean {
  const allowed = config.permissions?.[action];
  return Array.isArray(allowed) && allowed.includes(actor.role);
}

export function assertCan(config: EntityConfig, action: Action, actor: Actor): void {
  if (!can(config, action, actor)) {
    throw new ForbiddenError(`Role "${actor.role}" may not ${action} ${config.key}`);
  }
}

// --- layer 2: row ----------------------------------------------------------

export interface SqlFragment {
  text: string;
  values: unknown[];
}

const SQL_OPERATORS: Record<string, string> = {
  '==': '=',
  eq: '=',
  '!=': '<>',
  neq: '<>',
  '>': '>',
  gt: '>',
  '<': '<',
  lt: '<',
  '>=': '>=',
  gte: '>=',
  '<=': '<=',
  lte: '<=',
};

/**
 * Build the row-scope WHERE fragment for this actor.
 *
 * Field names come from validated config (never from a request), and are
 * checked against the entity's declared fields before use. Values are always
 * parameterized — no string-concatenated SQL, ever.
 *
 * `current_user` resolves from the session actor, never from anything the
 * client sent.
 */
export function rowFilterSql(
  config: EntityConfig,
  actor: Actor,
  startIndex: number,
): SqlFragment {
  const filters = config.permissions.filters?.[actor.role];
  if (!filters || filters.length === 0) return { text: '', values: [] };

  const declared = new Set(config.fields.map((f) => f.name));
  const clauses: string[] = [];
  const values: unknown[] = [];
  let index = startIndex;

  for (const filter of filters) {
    if (!declared.has(filter.field)) {
      throw new Error(
        `Config error: permissions.filters for "${actor.role}" names unknown field "${filter.field}"`,
      );
    }
    const op = SQL_OPERATORS[filter.operator];
    if (!op) {
      throw new Error(`Config error: unsupported filter operator "${filter.operator}"`);
    }

    const value = filter.value === 'current_user' ? actor.id : filter.value;

    // Promoted columns are real columns; everything else lives in the jsonb
    // payload. Either way the identifier comes from validated config.
    const column = PROMOTED_COLUMNS.has(filter.field)
      ? `"${filter.field}"`
      : `data->>'${filter.field}'`;

    clauses.push(`${column} ${op} $${index}`);
    values.push(value);
    index += 1;
  }

  return { text: clauses.join(' AND '), values };
}

export const PROMOTED_COLUMNS = new Set([
  'full_name',
  'phone',
  'email',
  'source',
  'status',
  'owner_id',
  'next_follow_up',
]);

// --- layer 3: field --------------------------------------------------------

export function fieldPermissionsFor(
  permissions: PermissionConfig,
  actor: Actor,
): Record<string, FieldPermission> {
  return permissions.fieldPermissions?.[actor.role] ?? {};
}

export function hiddenFields(config: EntityConfig, actor: Actor): string[] {
  const perms = fieldPermissionsFor(config.permissions, actor);
  return Object.entries(perms)
    .filter(([, level]) => level === 'hidden')
    .map(([name]) => name);
}

export function readonlyFields(config: EntityConfig, actor: Actor): string[] {
  const perms = fieldPermissionsFor(config.permissions, actor);
  return Object.entries(perms)
    .filter(([, level]) => level === 'readonly')
    .map(([name]) => name);
}

/**
 * Remove hidden fields from an outgoing record.
 *
 * Stripped from the payload, not greyed out. If it reaches the browser it is
 * not hidden.
 */
export function stripHidden<T extends object>(
  config: EntityConfig,
  actor: Actor,
  record: T,
): T {
  const hidden = hiddenFields(config, actor);
  if (hidden.length === 0) return record;

  const out: Record<string, unknown> = { ...(record as Record<string, unknown>) };
  const data = out.data && typeof out.data === 'object'
    ? { ...(out.data as Record<string, unknown>) }
    : undefined;

  for (const name of hidden) {
    delete out[name];
    if (data) delete data[name];
  }
  if (data) out.data = data;

  return out as T;
}

/** The schema as this role may see it: hidden removed, readonly marked. */
export function schemaForActor(config: EntityConfig, actor: Actor): EntityConfig {
  const perms = fieldPermissionsFor(config.permissions, actor);
  if (Object.keys(perms).length === 0) return config;

  return {
    ...config,
    fields: config.fields
      .filter((field) => perms[field.name] !== 'hidden')
      .map((field) =>
        perms[field.name] ? { ...field, permission: perms[field.name] } : field,
      ) as EntityConfig['fields'],
  };
}

/**
 * Reject a write that touches a field this role may not change.
 *
 * Covers both `readonly` and `hidden` — a hidden field must not be writable
 * either, or a role could set a value it cannot see.
 */
export function assertWritableFields(
  config: EntityConfig,
  actor: Actor,
  payload: Record<string, unknown>,
): void {
  const perms = fieldPermissionsFor(config.permissions, actor);
  const blocked = Object.keys(payload).filter((name) => perms[name]);

  if (blocked.length > 0) {
    throw new ForbiddenError(
      `These fields are not writable by role "${actor.role}": ${blocked.join(', ')}`,
    );
  }
}

/**
 * Default the fields a scoped role is filtered on, so a user can always see a
 * record they have just created.
 *
 * Without this, an agent scoped to `owner_id == current_user` who leaves Owner
 * blank creates a lead owned by nobody, and it vanishes from their own list the
 * moment it is saved.
 *
 * Only EMPTY fields are defaulted. An agent who deliberately names another
 * owner is handing the lead over, which is allowed; it then leaves their view.
 */
export function applyCreatorScope(
  config: EntityConfig,
  actor: Actor,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const filters = config.permissions.filters?.[actor.role];
  if (!filters || filters.length === 0) return payload;

  const out = { ...payload };
  for (const filter of filters) {
    if (filter.value !== 'current_user') continue;
    if (filter.operator !== '==' && filter.operator !== 'eq') continue;
    const value = out[filter.field];
    if (value === undefined || value === null || value === '') {
      out[filter.field] = actor.id;
    }
  }
  return out;
}

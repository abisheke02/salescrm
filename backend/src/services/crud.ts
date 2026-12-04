/**
 * services/crud.ts - Generic create/read/update/delete for any configured
 * entity. The engine the whole product sits on.
 *
 * Hard rules enforced here, in one place, so every write path inherits them:
 *   - Parameterized queries only. Entity keys come from the config registry and
 *     are never interpolated into SQL.
 *   - Validation is authoritative (services/validation.ts).
 *   - Stage transitions are enforced (services/transitions.ts).
 *   - RBAC row filters become WHERE clauses; hidden fields are stripped from
 *     results; readonly fields are rejected on write (middleware/rbac.ts).
 *   - Calculated fields are server-owned and never taken from a payload.
 *   - Every create/update/delete writes an audit row.
 *   - Deletes are soft by default.
 */

import { getEntity } from '../config/index.js';
import type { ChartConfig, EntityConfig, FieldMap, KpiConfig } from '../config/types.js';
import { query } from '../db/index.js';
import { queueForHq } from './hqSync.js';
import {
  PROMOTED_COLUMNS,
  applyCreatorScope,
  assertCan,
  can,
  assertWritableFields,
  rowFilterSql,
  stripHidden,
  type Actor,
} from '../middleware/rbac.js';
import { compileFormula } from './formulaEngine.js';
import { routeLead } from './routingStore.js';
import { assertTransitionAllowed, assertValidInitialStage } from './transitions.js';
import { applyDefaults, normalize, validate } from './validation.js';

export class ValidationFailed extends Error {
  readonly status = 422;
  constructor(readonly fields: Record<string, string>) {
    super('Validation failed');
    this.name = 'ValidationFailed';
  }
}

/** A caller sent fields the form does not accept. Names them so their developer can fix it. */
export class RejectedFields extends Error {
  readonly status = 400;
  constructor(readonly fields: string[]) {
    super(`Fields not accepted by this form: ${fields.join(', ')}`);
    this.name = 'RejectedFields';
  }
}

export class NotFound extends Error {
  readonly status = 404;
  constructor(message = 'Record not found') {
    super(message);
    this.name = 'NotFound';
  }
}

export interface RecordRow {
  id: string;
  entity_key: string;
  entity_version: number;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  source: string | null;
  status: string | null;
  owner_id: string | null;
  next_follow_up: string | null;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface ListQuery {
  /** Tabs above a list: open = not closed; won / lost = closed green / red stages. */
  stageGroup?: 'open' | 'won' | 'lost';
  search?: string;
  status?: string;
  source?: string;
  ownerId?: string;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
  /** A date field to filter on, with an inclusive range (yyyy-mm-dd). Drives the calendar view. */
  dateField?: string;
  from?: string;
  to?: string;
  /** Lookup-field filters, `{account: <id>}`: the records linked to one record. */
  links?: Record<string, string>;
  /** Dropdown filters, `{offering: 'Billing CRM'}`, on fields marked `filterable`. */
  fields?: Record<string, string>;
  /**
   * The records a stat card counts: `kpis[kpi]` of this entity. Same rules as the
   * card, so the list total matches the card's number.
   */
  kpi?: number;
}

/**
 * SQL for a filterable select field. The name is checked against config, never
 * taken raw; promoted columns are read directly, the rest from `data`.
 */
function selectExpression(config: EntityConfig, name: string): string {
  const field = config.fields.find((f) => f.name === name);
  if (!field || field.type !== 'select' || !field.filterable || !/^[a-z_][a-z0-9_]*$/.test(name)) {
    throw new ValidationFailed({ [name]: `"${name}" cannot be filtered on ${config.key}` });
  }
  return PROMOTED_COLUMNS.has(name) ? `"${name}"` : `data->>'${name}'`;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Writes made by the engine itself (convert, stage hooks), not typed by a user. */
export interface WriteOptions {
  /**
   * Skip the actor's create permission and writable-field checks. Only for
   * records the configuration says must exist - an agent closing a deal still
   * gets the order created even though agents cannot create orders by hand.
   */
  system?: boolean;
}

/**
 * Every lookup value must be the id of a live record of the configured entity
 * that this user can see. Without this check a lookup could point at another
 * entity's record, a deleted one, or one outside the user's scope.
 */
async function checkLookups(
  config: EntityConfig,
  actor: Actor,
  payload: Record<string, unknown>,
  system: boolean,
): Promise<void> {
  const errors: Record<string, string> = {};
  for (const field of config.fields) {
    if (field.type !== 'lookup') continue;
    const value = payload[field.name];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string' || !UUID.test(value)) {
      errors[field.name] = `${field.label} must be chosen from the list`;
      continue;
    }
    const target = getEntity(field.lookupEntity!);
    if (!target) {
      errors[field.name] = `${field.label} links to an unknown record type`;
      continue;
    }
    const values: unknown[] = [target.key, value];
    let scopeClause = '';
    if (!system) {
      if (!can(target, 'read', actor)) {
        errors[field.name] = `You cannot link to ${target.labelPlural.toLowerCase()}`;
        continue;
      }
      const scope = rowFilterSql(target, actor, 3);
      if (scope.text) {
        scopeClause = ` AND ${scope.text}`;
        values.push(...scope.values);
      }
    }
    const found = await query(
      `SELECT 1 FROM records WHERE entity_key = $1 AND id = $2 AND deleted_at IS NULL${scopeClause}`,
      values,
    );
    if (found.rowCount === 0) errors[field.name] = `${field.label} was not found`;
  }
  if (Object.keys(errors).length > 0) throw new ValidationFailed(errors);
}

export function canRead(config: EntityConfig, actor: Actor): boolean {
  return can(config, 'read', actor);
}

/** A linked record's display name, as sent with each row. */
export interface LinkRef {
  id: string;
  entity: string;
  name: string;
}

/**
 * Resolve every lookup value on these rows to a name, in one query per target
 * entity. Names of records the user may not read are left out, so a link never
 * reveals a record the user could not open.
 */
export async function withLinks<T extends RecordRow>(
  config: EntityConfig,
  actor: Actor,
  rows: T[],
): Promise<(T & { links: Record<string, LinkRef> })[]> {
  const lookups = config.fields.filter((f) => f.type === 'lookup');
  const out = rows.map((r) => ({ ...r, links: {} as Record<string, LinkRef> }));
  if (lookups.length === 0 || rows.length === 0) return out;

  for (const field of lookups) {
    const target = getEntity(field.lookupEntity!);
    if (!target || !can(target, 'read', actor)) continue;
    const ids = [
      ...new Set(
        rows
          .map((r) => r.data?.[field.name])
          .filter((v): v is string => typeof v === 'string' && UUID.test(v)),
      ),
    ];
    if (ids.length === 0) continue;
    const values: unknown[] = [target.key, ids];
    const scope = rowFilterSql(target, actor, 3);
    const result = await query<{ id: string; name: string }>(
      `SELECT id, full_name AS name FROM records
       WHERE entity_key = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL
       ${scope.text ? `AND ${scope.text}` : ''}`,
      [...values, ...scope.values],
    );
    const names = new Map(result.rows.map((r) => [r.id, r.name]));
    for (const row of out) {
      const id = row.data?.[field.name];
      if (typeof id === 'string' && names.has(id)) {
        row.links[field.name] = { id, entity: target.key, name: names.get(id) ?? '' };
      }
    }
  }
  return out;
}

/** SQL for a declared date field, or null. The name comes from config, never from the caller's text. */
function dateExpression(config: EntityConfig, field: string): string | null {
  const def = config.fields.find((f) => f.name === field);
  if (!def || def.type !== 'date' || !/^[a-z_][a-z0-9_]*$/.test(field)) return null;
  return field === 'next_follow_up' ? 'next_follow_up' : `data->>'${field}'`;
}

/** Split a flat payload into promoted columns and the jsonb payload. */
function split(payload: Record<string, unknown>) {
  const promoted: Record<string, unknown> = {};
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (PROMOTED_COLUMNS.has(key)) promoted[key] = value;
    else data[key] = value;
  }
  return { promoted, data };
}

/** Flatten a row back into the shape a form and the validator work with. */
export function flatten(row: RecordRow): Record<string, unknown> {
  return {
    full_name: row.full_name ?? '',
    phone: row.phone ?? '',
    email: row.email ?? '',
    source: row.source ?? '',
    status: row.status ?? '',
    owner_id: row.owner_id ?? '',
    next_follow_up: row.next_follow_up ?? '',
    ...row.data,
  };
}

/** Strip fields the server owns, whatever the caller sent. */
function dropCalculated(
  config: EntityConfig,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...payload };
  for (const field of config.fields) {
    if (field.calculated) delete out[field.name];
  }
  return out;
}

async function audit(
  actor: Actor & { name?: string },
  action: string,
  entityKey: string,
  recordId: string | null,
  summary: string,
): Promise<void> {
  await query(
    `INSERT INTO audit_log (actor_id, actor_name, action, entity_key, record_id, summary)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [actor.id, actor.name ?? actor.role, action, entityKey, recordId, summary],
  );
}

// --- read ------------------------------------------------------------------

export async function list(
  config: EntityConfig,
  actor: Actor,
  q: ListQuery = {},
): Promise<{ rows: RecordRow[]; total: number; page: number; pageSize: number }> {
  assertCan(config, 'read', actor);

  const where: string[] = ['entity_key = $1', 'deleted_at IS NULL'];
  const values: unknown[] = [config.key];
  let i = 2;

  // Row-level scope, as SQL. Never a post-fetch filter.
  const scope = rowFilterSql(config, actor, i);
  if (scope.text) {
    where.push(scope.text);
    values.push(...scope.values);
    i += scope.values.length;
  }

  if (q.status) {
    where.push(`status = $${i}`);
    values.push(q.status);
    i += 1;
  }
  if (q.stageGroup) {
    const group = stageGroups(config);
    if (q.stageGroup === 'open') where.push(`(status IS NULL OR status <> ALL($${i}))`);
    else where.push(`status = ANY($${i})`);
    values.push(q.stageGroup === 'open' ? group.terminal : group[q.stageGroup]);
    i += 1;
  }
  if (q.source) {
    where.push(`source = $${i}`);
    values.push(q.source);
    i += 1;
  }
  if (q.ownerId === 'unassigned') {
    where.push('owner_id IS NULL');
  } else if (q.ownerId) {
    where.push(`owner_id = $${i}`);
    values.push(q.ownerId);
    i += 1;
  }
  if (q.search) {
    where.push(`(full_name ILIKE $${i} OR phone ILIKE $${i} OR email ILIKE $${i})`);
    values.push(`%${q.search}%`);
    i += 1;
  }
  for (const [name, value] of Object.entries(q.fields ?? {})) {
    where.push(`${selectExpression(config, name)} = $${i}`);
    values.push(value);
    i += 1;
  }
  for (const [name, id] of Object.entries(q.links ?? {})) {
    // The field name must be a declared lookup; it is never taken raw into SQL.
    const field = config.fields.find((f) => f.name === name && f.type === 'lookup');
    if (!field || !/^[a-z_][a-z0-9_]*$/.test(name)) {
      throw new ValidationFailed({ [name]: `"${name}" is not a link field on ${config.key}` });
    }
    where.push(`data->>'${name}' = $${i}`);
    values.push(id);
    i += 1;
  }
  if (q.kpi !== undefined) {
    const card = config.kpis?.[q.kpi];
    if (!card || !Number.isInteger(q.kpi)) throw new ValidationFailed({ kpi: 'No such card on this list' });
    const param = (v: unknown) => {
      values.push(v);
      return `$${values.length}`;
    };
    // A rate card (won of all) opens the won records.
    where.push(...kpiScope(config, card.measure === 'rate' ? { ...card, stage: 'won' } : card, param));
    where.push(...kpiWindow(config, card, param));
    i = values.length + 1;
  }
  let dateExpr: string | null = null;
  if (q.dateField) {
    dateExpr = dateExpression(config, q.dateField);
    if (!dateExpr) throw new ValidationFailed({ date_field: `"${q.dateField}" is not a date field on ${config.key}` });
    for (const [name, bound, op] of [['from', q.from, '>='], ['to', q.to, '<=']] as const) {
      if (bound === undefined || bound === '') continue;
      if (!ISO_DATE.test(bound)) throw new ValidationFailed({ [name]: 'Use a date like 2026-11-30' });
      where.push(`${dateExpr} ${op} $${i}${dateExpr === 'next_follow_up' ? '::date' : ''}`);
      values.push(bound);
      i += 1;
    }
  }

  const clause = where.join(' AND ');

  // Sort column is resolved against declared fields — never taken raw.
  const sortField = q.sortField ?? q.dateField ?? 'created_at';
  const sortable =
    sortField === 'created_at' || sortField === 'updated_at'
      ? `"${sortField}"`
      : PROMOTED_COLUMNS.has(sortField)
        ? `"${sortField}"`
        : config.fields.some((f) => f.name === sortField)
          ? `data->>'${sortField}'`
          : '"created_at"';
  const direction = q.sortDirection === 'asc' ? 'ASC' : 'DESC';

  const page = Math.max(1, q.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, q.pageSize ?? 25));

  const totalResult = await query<{ count: string }>(
    `SELECT count(*)::text AS count FROM records WHERE ${clause}`,
    values,
  );

  const rows = await query<RecordRow>(
    `SELECT * FROM records WHERE ${clause}
     ORDER BY ${sortable} ${direction}
     LIMIT $${i} OFFSET $${i + 1}`,
    [...values, pageSize, (page - 1) * pageSize],
  );

  return {
    rows: rows.rows.map((r) => stripHidden(config, actor, r)),
    total: Number(totalResult.rows[0]?.count ?? 0),
    page,
    pageSize,
  };
}

export async function get(
  config: EntityConfig,
  actor: Actor,
  id: string,
): Promise<RecordRow> {
  assertCan(config, 'read', actor);

  const values: unknown[] = [config.key, id];
  const scope = rowFilterSql(config, actor, 3);
  const scopeClause = scope.text ? ` AND ${scope.text}` : '';

  const result = await query<RecordRow>(
    `SELECT * FROM records
     WHERE entity_key = $1 AND id = $2 AND deleted_at IS NULL${scopeClause}`,
    [...values, ...scope.values],
  );

  // Out-of-scope records return 404, not 403 — a 403 confirms the record
  // exists, which is itself a leak.
  const row = result.rows[0];
  if (!row) throw new NotFound();

  return stripHidden(config, actor, row);
}

// --- write -----------------------------------------------------------------

export async function create(
  config: EntityConfig,
  actor: Actor & { name?: string },
  input: Record<string, unknown>,
  options: WriteOptions = {},
): Promise<RecordRow> {
  if (!options.system) {
    assertCan(config, 'create', actor);
    assertWritableFields(config, actor, input);
  }

  // Order matters: drop server-owned fields, then default the creator's scope
  // (so they can see what they create), then config defaults (so a required
  // field like `status: new` is satisfied), then normalize.
  const payload = applyCalculated(
    config,
    await applyAutoNumbers(
      config,
      normalize(
        config,
        applyDefaults(config, applyCreatorScope(config, actor, dropCalculated(config, input))),
      ),
    ),
  );

  const errors = validate(config, payload);
  if (Object.keys(errors).length > 0) throw new ValidationFailed(errors);
  await checkLookups(config, actor, payload, Boolean(options.system));

  const status =
    String(payload[config.pipeline.field] ?? '') || config.pipeline.stages[0].value;
  assertValidInitialStage(config, status);

  const { promoted, data } = split({ ...payload, [config.pipeline.field]: status });

  const result = await query<RecordRow>(
    `INSERT INTO records
       (entity_key, entity_version, full_name, phone, email, source, status,
        owner_id, next_follow_up, data, created_by, updated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)
     RETURNING *`,
    [
      config.key,
      config.version,
      promoted.full_name ?? null,
      promoted.phone ?? null,
      promoted.email ?? null,
      promoted.source ?? (config.fields.some((f) => f.name === 'source') ? null : 'manual'),
      status,
      promoted.owner_id || null,
      promoted.next_follow_up || null,
      JSON.stringify(data),
      actor.id,
    ],
  );

  const row = result.rows[0];
  await queueForHq(config.key, row.id);
  await audit(
    actor,
    'create',
    config.key,
    row.id,
    `${options.system ? 'Automatically created' : 'Created'} ${config.label} "${row.full_name}"`,
  );
  // A record created straight into a hooked stage (e.g. imported as Closed Won)
  // gets its follow-on record too.
  await runStageHook(config, actor, row);
  return stripHidden(config, actor, row);
}

/**
 * Resolve a FieldMap against a source record. `@self` is the source id; other
 * `@alias` values come from `created` (records made earlier in the same convert).
 */
function businessDate(offsetDays = 0): string {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: process.env.APP_TIMEZONE || 'Asia/Kolkata' });
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

/**
 * Fill calculated fields from the record's own values, in config order, so a
 * total can use a GST amount computed just above it. A formula that fails
 * leaves its field empty rather than blocking the save.
 */
export function applyCalculated(config: EntityConfig, record: Record<string, unknown>): Record<string, unknown> {
  const out = { ...record };
  for (const field of config.fields) {
    if (!field.calculated || !field.formula) continue;
    try {
      const value = compileFormula(field.formula)(out);
      if (value === null || value === '') delete out[field.name];
      else out[field.name] = typeof value === 'number' ? Math.round(value * 100) / 100 : value;
    } catch {
      delete out[field.name];
    }
  }
  return out;
}

/** Next number for an autoNumber field: PREFIX + year + '-' + 4 digits, per year. */
async function nextNumber(config: EntityConfig, name: string, prefix: string): Promise<string> {
  const stem = `${prefix}${businessDate().slice(0, 4)}-`;
  const column = PROMOTED_COLUMNS.has(name) ? `"${name}"` : `data->>'${name}'`;
  // Deleted records count too, so a number is never handed out twice.
  const result = await query<{ n: string | null }>(
    `SELECT max(substring(${column} FROM $3)::int)::text AS n FROM records
     WHERE entity_key = $1 AND ${column} LIKE $2`,
    // The prefix is letters, digits, / _ or - (checked at boot): nothing special in a regex.
    [config.key, `${stem}%`, `^${stem}([0-9]+)$`],
  );
  return `${stem}${String(Number(result.rows[0]?.n ?? 0) + 1).padStart(4, '0')}`;
}

async function applyAutoNumbers(config: EntityConfig, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const out = { ...payload };
  for (const field of config.fields) {
    if (!field.autoNumber || !/^[a-z_][a-z0-9_]*$/.test(field.name)) continue;
    const v = out[field.name];
    if (v === undefined || v === null || v === '') {
      out[field.name] = await nextNumber(config, field.name, field.autoNumber.prefix);
    }
  }
  return out;
}

export function applyFieldMap(
  map: FieldMap,
  source: Record<string, unknown>,
  sourceId: string,
  created: Record<string, string> = {},
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [to, from] of Object.entries(map)) {
    let value: unknown;
    if (from === '=true') value = true;
    else if (from === '=false') value = false;
    else if (from.startsWith('=')) value = from.slice(1);
    else if (from === '@self') value = sourceId;
    // The business's calendar day, not UTC's: before 5:30 am IST, UTC is still yesterday.
    // `@today+15`: fifteen days on, e.g. an invoice's due date.
    else if (/^@today([+-]\d{1,3})?$/.test(from)) value = businessDate(Number(from.slice(6) || 0));
    else if (from.startsWith('@')) value = created[from.slice(1)];
    // `company|full_name`: the first of these fields that has a value.
    else value = from.split('|').map((f) => source[f]).find((v) => v !== undefined && v !== null && v !== '');
    if (value !== undefined && value !== null && value !== '') out[to] = value;
  }
  return out;
}

/**
 * onStage: when a record reaches a configured stage, create the follow-on
 * record (an opportunity reaching Closed Won creates its order). Runs once per
 * source record: if a target already links back via linkField, nothing happens,
 * so moving a deal out of Closed Won and back cannot create a second order.
 */
async function runStageHook(
  config: EntityConfig,
  actor: Actor & { name?: string },
  row: RecordRow,
): Promise<void> {
  const hook = config.onStage?.[row.status ?? ''];
  if (!hook) return;
  const target = getEntity(hook.create.entity);
  if (!target) return;

  const linkField = hook.create.linkField;
  if (!/^[a-z_][a-z0-9_]*$/.test(linkField)) return;
  const existing = await query(
    `SELECT 1 FROM records WHERE entity_key = $1 AND deleted_at IS NULL AND data->>'${linkField}' = $2 LIMIT 1`,
    [target.key, row.id],
  );
  if ((existing.rowCount ?? 0) > 0) return;

  const payload = applyFieldMap(hook.create.map, flatten(row), row.id);
  try {
    await create(target, actor, payload, { system: true });
  } catch (err) {
    // The stage change is already saved; failing the request now would tell the
    // user their edit was lost when it was not. Record why in the history so it
    // is visible on the record, and let the user create the order by hand.
    const detail =
      err instanceof ValidationFailed
        ? Object.values(err.fields).join('; ')
        : 'unexpected error';
    if (!(err instanceof ValidationFailed)) console.error(err);
    await audit(
      actor,
      'hook_failed',
      config.key,
      row.id,
      `Could not create ${target.label} automatically: ${detail}`,
    );
  }
}

export async function update(
  config: EntityConfig,
  actor: Actor & { name?: string },
  id: string,
  input: Record<string, unknown>,
): Promise<RecordRow> {
  assertCan(config, 'update', actor);
  assertWritableFields(config, actor, input);

  // Read through the same scoped path, so an agent cannot update a record they
  // are not allowed to see.
  const existing = await get(config, actor, id);

  const patch = normalize(config, dropCalculated(config, input));
  // flatten() always emits the promoted columns (phone, source, owner_id...).
  // An entity that does not declare one of them - a campaign has no phone - must
  // not have it re-validated as an unknown field, or it can never be edited.
  const declared = new Set(config.fields.map((f) => f.name));
  const current = Object.fromEntries(
    Object.entries(flatten(existing)).filter(([key]) => !PROMOTED_COLUMNS.has(key) || declared.has(key)),
  );
  const merged = applyCalculated(config, { ...current, ...patch });

  // Only fields this edit changes are held to the current rules. A record saved
  // before a field became required, or before a dropdown option was retired,
  // must still be editable: otherwise fixing a phone number on an old account
  // means first filling in every field added since (the UX review, item 9).
  const allErrors = validate(config, merged);
  const differs = (name: string) =>
    name in patch && JSON.stringify(patch[name] ?? '') !== JSON.stringify(current[name] ?? '');
  // A linked dropdown counts as changed when the field it depends on changes:
  // switching Product → Service must not leave "Billing CRM" standing unchecked.
  const changed = (name: string) => {
    if (differs(name)) return true;
    const field = config.fields.find((f) => f.name === name);
    const parent = field?.optionsBy?.field;
    if (parent !== undefined && differs(parent)) return true;
    // A conditional requirement counts when its trigger changes: moving an
    // enquiry to Lost must ask for the reason even though the reason was not edited.
    const trigger = field?.requiredWhen?.field;
    return trigger !== undefined && differs(trigger);
  };
  const errors = Object.fromEntries(Object.entries(allErrors).filter(([name]) => changed(name)));
  if (Object.keys(errors).length > 0) throw new ValidationFailed(errors);
  // Only lookups this edit touches are re-checked: an old link the user can no
  // longer see must not block saving an unrelated field.
  await checkLookups(config, actor, patch, false);

  const nextStatus = String(merged[config.pipeline.field] ?? existing.status ?? '');
  const stageChanged = nextStatus !== existing.status;
  if (stageChanged) {
    assertTransitionAllowed(config, existing.status ?? '', nextStatus);
  }

  const { promoted, data } = split(merged);

  const result = await query<RecordRow>(
    `UPDATE records SET
       full_name = $3, phone = $4, email = $5, source = $6, status = $7,
       owner_id = $8, next_follow_up = $9, data = $10,
       updated_at = now(), updated_by = $11
     WHERE entity_key = $1 AND id = $2 AND deleted_at IS NULL
     RETURNING *`,
    [
      config.key,
      id,
      promoted.full_name ?? null,
      promoted.phone ?? null,
      promoted.email ?? null,
      promoted.source ?? null,
      nextStatus,
      promoted.owner_id || null,
      promoted.next_follow_up || null,
      JSON.stringify(data),
      actor.id,
    ],
  );

  const row = result.rows[0];
  if (!row) throw new NotFound();
  await queueForHq(config.key, id);

  await audit(
    actor,
    stageChanged ? 'stage_change' : 'update',
    config.key,
    id,
    stageChanged
      ? `Moved "${row.full_name}" from ${existing.status} to ${nextStatus}`
      : `Updated ${config.label} "${row.full_name}"`,
  );

  if (stageChanged) await runStageHook(config, actor, row);

  return stripHidden(config, actor, row);
}

export async function remove(
  config: EntityConfig,
  actor: Actor & { name?: string },
  id: string,
): Promise<void> {
  assertCan(config, 'delete', actor);

  const existing = await get(config, actor, id);

  await query(
    `UPDATE records SET deleted_at = now(), updated_by = $3
     WHERE entity_key = $1 AND id = $2`,
    [config.key, id, actor.id],
  );
  await queueForHq(config.key, id);

  await audit(actor, 'delete', config.key, id, `Deleted ${config.label} "${existing.full_name}"`);
}

// --- reports ---------------------------------------------------------------

/**
 * The WHERE clause every report uses: this entity, not deleted, and the
 * caller's row scope. Built the same way as list(), so a report can never count
 * a record the same user could not see in the list.
 */
function scopedWhere(config: EntityConfig, actor: Actor): { text: string; values: unknown[] } {
  const clauses = ['entity_key = $1', 'deleted_at IS NULL'];
  const values: unknown[] = [config.key];
  const scope = rowFilterSql(config, actor, 2);
  if (scope.text) {
    clauses.push(scope.text);
    values.push(...scope.values);
  }
  return { text: clauses.join(' AND '), values };
}

function stageGroups(config: EntityConfig) {
  const stages = config.pipeline.stages;
  return {
    terminal: stages.filter((s) => s.terminal).map((s) => s.value),
    won: stages.filter((s) => s.terminal && s.color === 'green').map((s) => s.value),
    lost: stages.filter((s) => s.terminal && s.color === 'red').map((s) => s.value),
  };
}

export interface KpiValue {
  label: string;
  value: number;
  format: 'number' | 'currency' | 'percent';
  hint?: string;
  icon?: string;
  tone?: string;
  /** Six weekly values, oldest first, the last ending today. */
  spark?: number[];
  /** Position in the entity's `kpis`: open its records with `?kpi=<index>`. */
  index?: number;
}

const kpiTz = () => (process.env.APP_TIMEZONE || 'Asia/Kolkata').replace(/[^A-Za-z_/+-]/g, '');

/** SQL for a card's date: created_at (in the business timezone) or a date field. */
function kpiDateOf(config: EntityConfig, field?: string): string {
  return !field || field === 'created_at'
    ? `(created_at AT TIME ZONE '${kpiTz()}')::date`
    : `NULLIF(${dateExpression(config, field)}::text, '')::date`;
}

type Param = (v: unknown) => string;

/** A card's stage / status rules (everything except its time window). */
function kpiScope(config: EntityConfig, kpi: KpiConfig, param: Param): string[] {
  const groups = stageGroups(config);
  const out: string[] = [];
  if (kpi.stage === 'open') out.push(`(status IS NULL OR status <> ALL(${param(groups.terminal)}))`);
  if (kpi.stage === 'won') out.push(`status = ANY(${param(groups.won)})`);
  if (kpi.stage === 'lost') out.push(`status = ANY(${param(groups.lost)})`);
  if (kpi.status?.length) out.push(`status = ANY(${param(kpi.status)})`);
  return out;
}

/** A card's time rules: its period, follow-up due, overdue. */
function kpiWindow(config: EntityConfig, kpi: KpiConfig, param: Param): string[] {
  const groups = stageGroups(config);
  const today = businessDate();
  const [y, m] = today.split('-').map(Number);
  const starts: Record<string, string> = {
    today,
    last_7_days: businessDate(-6),
    this_month: `${today.slice(0, 7)}-01`,
    // Indian financial year: April to March.
    this_fy: `${m >= 4 ? y : y - 1}-04-01`,
  };
  const open = () => `(status IS NULL OR status <> ALL(${param(groups.terminal)}))`;
  const out: string[] = [];
  if (kpi.period) {
    out.push(`${kpiDateOf(config, kpi.periodField)} BETWEEN ${param(starts[kpi.period])}::date AND ${param(today)}::date`);
  }
  if (kpi.followUpDue) out.push(`next_follow_up <= ${param(today)}::date`, open());
  if (kpi.overdue) out.push(`${kpiDateOf(config, kpi.overdue)} < ${param(today)}::date`, open());
  return out;
}

/** The stat cards configured on an entity (`kpis`), in the user's row scope. */
export async function kpis(
  config: EntityConfig,
  actor: Actor,
  cards: KpiConfig[] = config.kpis ?? [],
): Promise<KpiValue[]> {
  assertCan(config, 'read', actor);
  const groups = stageGroups(config);
  const dateOf = (field?: string) => kpiDateOf(config, field);
  const numberOf = (field: string) =>
    `CASE WHEN data->>'${field}' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (data->>'${field}')::numeric END`;

  const out: KpiValue[] = [];
  for (const kpi of cards) {
    const base = scopedWhere(config, actor);
    const clauses = [base.text];
    const values = [...base.values];
    const param = (v: unknown) => {
      values.push(v);
      return `$${values.length}`;
    };
    clauses.push(...kpiScope(config, kpi, param));
    // The spark (six weekly windows) uses every filter except the time window.
    const sparkClauses = [...clauses];
    const sparkValues = [...values];
    clauses.push(...kpiWindow(config, kpi, param));
    const measure =
      kpi.measure === 'sum' && kpi.field && /^[a-z_][a-z0-9_]*$/.test(kpi.field)
        ? `COALESCE(sum(${numberOf(kpi.field)}), 0)`
        : kpi.measure === 'rate'
          ? `COALESCE(round(100.0 * count(*) FILTER (WHERE status = ANY(${param(groups.won)})) / NULLIF(count(*), 0)), 0)`
          : 'count(*)';
    const result = await query<{ v: string }>(
      `SELECT (${measure})::text AS v FROM records WHERE ${clauses.join(' AND ')}`,
      values,
    );
    let spark: number[] | undefined;
    if (kpi.spark && kpi.measure !== 'rate') {
      const date = dateOf(kpi.periodField);
      const inner = kpi.measure === 'sum' && kpi.field ? `sum(${numberOf(kpi.field)})` : 'count(*)';
      // Its own parameter list: the period's parameters are not in this query,
      // and Postgres refuses parameters it cannot type.
      const sp = (v: unknown) => {
        sparkValues.push(v);
        return `$${sparkValues.length}`;
      };
      const windows = [5, 4, 3, 2, 1, 0].map(
        (w) =>
          `COALESCE(${inner} FILTER (WHERE ${date} BETWEEN ${sp(businessDate(-7 * w - 6))}::date AND ${sp(businessDate(-7 * w))}::date), 0)::text`,
      );
      const r = await query<Record<string, string>>(
        `SELECT ${windows.map((w, i) => `${w} AS w${i}`).join(', ')} FROM records WHERE ${sparkClauses.join(' AND ')}`,
        sparkValues,
      );
      spark = windows.map((_, i) => Number(r.rows[0]?.[`w${i}`] ?? 0));
    }
    out.push({
      label: kpi.label,
      value: Number(result.rows[0]?.v ?? 0),
      format: kpi.measure === 'rate' ? 'percent' : kpi.measure === 'sum' ? 'currency' : 'number',
      hint: kpi.hint,
      icon: kpi.icon,
      tone: kpi.tone,
      ...(spark ? { spark } : {}),
      ...((config.kpis ?? []).includes(kpi) ? { index: (config.kpis ?? []).indexOf(kpi) } : {}),
    })
  }
  return out;
}

const numericOf = (field: string) =>
  `CASE WHEN data->>'${field}' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (data->>'${field}')::numeric END`;

export interface MonthValue {
  /** yyyy-mm */
  month: string;
  value: number;
  count: number;
}

/**
 * Sum of a money field per calendar month for the last `months` months,
 * including the current one; empty months are 0, so the chart has no gaps.
 */
export async function monthlyTotals(
  config: EntityConfig,
  actor: Actor,
  opts: { field: string; dateField: string; status?: string[]; months: number },
): Promise<MonthValue[]> {
  assertCan(config, 'read', actor);
  const date = dateExpression(config, opts.dateField);
  if (!date || !/^[a-z_][a-z0-9_]*$/.test(opts.field)) throw new ValidationFailed({ chart: 'Bad chart fields' });
  const today = businessDate();
  const [y, m] = today.split('-').map(Number);
  const keys: string[] = [];
  for (let i = opts.months - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    keys.push(d.toISOString().slice(0, 7));
  }
  const base = scopedWhere(config, actor);
  const values = [...base.values, `${keys[0]}-01`, today];
  const clauses = [
    base.text,
    `NULLIF(${date}::text, '')::date BETWEEN $${values.length - 1}::date AND $${values.length}::date`,
  ];
  if (opts.status?.length) {
    values.push(opts.status);
    clauses.push(`status = ANY($${values.length})`);
  }
  const result = await query<{ month: string; value: string; count: string }>(
    `SELECT to_char(NULLIF(${date}::text, '')::date, 'YYYY-MM') AS month,
            COALESCE(sum(${numericOf(opts.field)}), 0)::text AS value, count(*)::text AS count
     FROM records WHERE ${clauses.join(' AND ')} GROUP BY 1`,
    values,
  );
  const byMonth = new Map(result.rows.map((r) => [r.month, r]));
  return keys.map((month) => ({
    month,
    value: Number(byMonth.get(month)?.value ?? 0),
    count: Number(byMonth.get(month)?.count ?? 0),
  }));
}

/** Month names for chart labels: three letters always (en-IN writes "Sept"). */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface SeriesPoint {
  /** Stage value, yyyy-mm, "past" (already past the date), a dropdown option or a record id. */
  key: string;
  label: string;
  value: number;
  /** compare charts: the second field (e.g. collected). */
  value2?: number;
  count: number;
}

/**
 * The numbers for a `stageValue` or `upcoming` list chart (see ChartConfig),
 * in the caller's row scope. Empty stages and months come back as 0.
 */
export async function chartSeries(config: EntityConfig, actor: Actor, chart: ChartConfig): Promise<SeriesPoint[]> {
  assertCan(config, 'read', actor);
  if (!/^[a-z_][a-z0-9_]*$/.test(chart.field)) throw new ValidationFailed({ chart: 'Bad chart field' });
  const groups = stageGroups(config);
  const base = scopedWhere(config, actor);
  // Open records, or the stages the chart names (invoices: sent and part paid).
  const values = [...base.values, chart.status?.length ? chart.status : groups.terminal];
  const clauses = [
    base.text,
    chart.status?.length ? `status = ANY($${values.length})` : `(status IS NULL OR status <> ALL($${values.length}))`,
  ];
  const sum = `COALESCE(sum(${numericOf(chart.field)}), 0)::text`;

  if (chart.kind === 'stageValue') {
    const result = await query<{ status: string; value: string; count: string }>(
      `SELECT status, ${sum} AS value, count(*)::text AS count
       FROM records WHERE ${clauses.join(' AND ')} GROUP BY status`,
      values,
    );
    const by = new Map(result.rows.map((r) => [r.status, r]));
    return config.pipeline.stages
      .filter((s) => !s.terminal)
      .map((s) => ({
        key: s.value,
        label: s.label,
        value: Number(by.get(s.value)?.value ?? 0),
        count: Number(by.get(s.value)?.count ?? 0),
      }));
  }

  if (chart.kind === 'upcoming') {
    const date = chart.dateField ? dateExpression(config, chart.dateField) : null;
    if (!date) throw new ValidationFailed({ chart: 'Bad chart date field' });
    const today = businessDate();
    const [y, m] = today.split('-').map(Number);
    const keys: string[] = [];
    for (let i = 0; i < (chart.months ?? 6); i += 1) {
      keys.push(new Date(Date.UTC(y, m - 1 + i, 1)).toISOString().slice(0, 7));
    }
    values.push(today);
    const d = `NULLIF(${date}::text, '')::date`;
    const result = await query<{ bucket: string; value: string; count: string }>(
      `SELECT CASE WHEN ${d} < $${values.length}::date THEN 'past' ELSE to_char(${d}, 'YYYY-MM') END AS bucket,
              ${sum} AS value, count(*)::text AS count
       FROM records WHERE ${clauses.join(' AND ')} AND ${d} IS NOT NULL GROUP BY 1`,
      values,
    );
    const by = new Map(result.rows.map((r) => [r.bucket, r]));
    const point = (key: string, label: string) => ({
      key,
      label,
      value: Number(by.get(key)?.value ?? 0),
      count: Number(by.get(key)?.count ?? 0),
    });
    const monthLabel = (k: string) =>
      `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(2, 4)}`;
    return [point('past', 'Date passed'), ...keys.map((k) => point(k, monthLabel(k)))];
  }

  if (chart.kind === 'compare') {
    if (!chart.compareField || !/^[a-z_][a-z0-9_]*$/.test(chart.compareField)) {
      throw new ValidationFailed({ chart: 'Bad chart field' });
    }
    const date = chart.dateField ? dateExpression(config, chart.dateField) : null;
    if (!date) throw new ValidationFailed({ chart: 'Bad chart date field' });
    const today = businessDate();
    const [y, m] = today.split('-').map(Number);
    const keys: string[] = [];
    for (let k = (chart.months ?? 6) - 1; k >= 0; k -= 1) {
      keys.push(new Date(Date.UTC(y, m - 1 - k, 1)).toISOString().slice(0, 7));
    }
    values.push(`${keys[0]}-01`, today);
    const d = `NULLIF(${date}::text, '')::date`;
    const result = await query<{ month: string; value: string; value2: string; count: string }>(
      `SELECT to_char(${d}, 'YYYY-MM') AS month, ${sum} AS value,
              COALESCE(sum(${numericOf(chart.compareField)}), 0)::text AS value2, count(*)::text AS count
       FROM records WHERE ${clauses.join(' AND ')}
         AND ${d} BETWEEN $${values.length - 1}::date AND $${values.length}::date
       GROUP BY 1`,
      values,
    );
    const by = new Map(result.rows.map((r) => [r.month, r]));
    return keys.map((k) => ({
      key: k,
      label: `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(2, 4)}`,
      value: Number(by.get(k)?.value ?? 0),
      value2: Number(by.get(k)?.value2 ?? 0),
      count: Number(by.get(k)?.count ?? 0),
    }));
  }

  if (chart.kind === 'monthly') {
    const months = await monthlyTotals(config, actor, {
      field: chart.field,
      dateField: chart.dateField ?? '',
      status: chart.status?.length
        ? chart.status
        : config.pipeline.stages.filter((s) => !s.terminal).map((s) => s.value),
      months: chart.months ?? 12,
    });
    const monthLabel = (k: string) =>
      `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(2, 4)}`;
    return months.map((m) => ({ key: m.month, label: monthLabel(m.month), value: m.value, count: m.count }));
  }

  if (chart.kind === 'valueBy') {
    const by = config.fields.find((f) => f.name === chart.groupBy);
    if (!by) throw new ValidationFailed({ chart: 'Bad chart group' });
    const expr = by.type === 'lookup' ? `data->>'${by.name}'` : selectExpression(config, by.name);
    values.push(chart.limit ?? 10);
    const result = await query<{ key: string; value: string; count: string }>(
      `SELECT ${expr} AS key, ${sum} AS value, count(*)::text AS count
       FROM records WHERE ${clauses.join(' AND ')} AND COALESCE(${expr}, '') <> ''
       GROUP BY 1 ORDER BY sum(${numericOf(chart.field)}) DESC NULLS LAST, count(*) DESC, 1
       LIMIT $${values.length}`,
      values,
    );
    const points = result.rows.map((r) => ({ key: r.key, label: r.key, value: Number(r.value), count: Number(r.count) }));
    if (by.type === 'lookup') {
      // Names of the linked records, only where this user may see them.
      const linked = await withLinks(
        config,
        actor,
        points.map((p) => ({ data: { [by.name]: p.key } }) as unknown as RecordRow),
      );
      linked.forEach((row, i) => {
        points[i].label = row.links[by.name]?.name ?? 'Not visible to you';
      });
    }
    return points;
  }

  throw new ValidationFailed({ chart: 'Not a series chart' });
}

export interface AgeBucket {
  label: string;
  amount: number;
  count: number;
}

/** Money still owed, by how far past its due date: not yet due, 1-30, 31-60, 61-90, 90+ days. */
export async function ageing(
  config: EntityConfig,
  actor: Actor,
  opts: { amountField: string; dueField: string; status?: string[] },
): Promise<AgeBucket[]> {
  assertCan(config, 'read', actor);
  const due = dateExpression(config, opts.dueField);
  if (!due || !/^[a-z_][a-z0-9_]*$/.test(opts.amountField)) throw new ValidationFailed({ chart: 'Bad chart fields' });
  const base = scopedWhere(config, actor);
  const values = [...base.values, businessDate()];
  const late = `($${values.length}::date - NULLIF(${due}::text, '')::date)`;
  const clauses = [base.text, `${numericOf(opts.amountField)} > 0`];
  if (opts.status?.length) {
    values.push(opts.status);
    clauses.push(`status = ANY($${values.length})`);
  }
  const result = await query<{ bucket: string; amount: string; count: string }>(
    `SELECT CASE WHEN ${late} IS NULL OR ${late} <= 0 THEN 0
                 WHEN ${late} <= 30 THEN 1 WHEN ${late} <= 60 THEN 2
                 WHEN ${late} <= 90 THEN 3 ELSE 4 END::text AS bucket,
            sum(${numericOf(opts.amountField)})::text AS amount, count(*)::text AS count
     FROM records WHERE ${clauses.join(' AND ')} GROUP BY 1`,
    values,
  );
  const labels = ['Not yet due', '1–30 days late', '31–60 days late', '61–90 days late', '90+ days late'];
  const byBucket = new Map(result.rows.map((r) => [Number(r.bucket), r]));
  return labels.map((label, i) => ({
    label,
    amount: Number(byBucket.get(i)?.amount ?? 0),
    count: Number(byBucket.get(i)?.count ?? 0),
  }));
}

export interface StageCount {
  stage: string;
  label: string;
  count: number;
}

/**
 * Records per pipeline stage, in pipeline order, including stages with none.
 *
 * Records whose status is no longer in the pipeline - left behind by a config
 * change - are counted under `_other` rather than dropped. A report whose total
 * quietly shrinks after someone edits the config is worse than one that says
 * "these don't fit any more".
 */
export async function pipelineCounts(config: EntityConfig, actor: Actor): Promise<StageCount[]> {
  assertCan(config, 'read', actor);
  const where = scopedWhere(config, actor);

  const result = await query<{ status: string | null; count: string }>(
    `SELECT status, count(*)::text AS count FROM records WHERE ${where.text} GROUP BY status`,
    where.values,
  );

  const byStatus = new Map(result.rows.map((r) => [r.status ?? '', Number(r.count)]));
  const rows: StageCount[] = config.pipeline.stages.map((stage) => ({
    stage: stage.value,
    label: stage.label,
    count: byStatus.get(stage.value) ?? 0,
  }));

  const known = new Set(config.pipeline.stages.map((s) => s.value));
  const other = [...byStatus.entries()]
    .filter(([status]) => !known.has(status))
    .reduce((sum, [, n]) => sum + n, 0);
  if (other > 0) {
    rows.push({ stage: '_other', label: 'Other (not in current pipeline)', count: other });
  }

  return rows;
}

/** Records per source, largest first. Same scope as everything else. */
export async function sourceCounts(
  config: EntityConfig,
  actor: Actor,
): Promise<{ source: string; count: number }[]> {
  assertCan(config, 'read', actor);
  const where = scopedWhere(config, actor);

  const result = await query<{ source: string; count: string }>(
    `SELECT COALESCE(NULLIF(source, ''), 'unknown') AS source, count(*)::text AS count
     FROM records WHERE ${where.text}
     GROUP BY 1 ORDER BY count(*) DESC, 1`,
    where.values,
  );

  return result.rows.map((r) => ({ source: r.source, count: Number(r.count) }));
}

export interface DashboardSummary {
  /** Every record in scope. */
  total: number;
  /** Not yet in a terminal stage. */
  open: number;
  won: number;
  lost: number;
  /** Created in the last 7 days. */
  newThisWeek: number;
  /** Open records whose next follow-up date has passed. */
  overdue: number;
  /** Open records with a follow-up due today. */
  dueToday: number;
}

/**
 * Headline numbers for one entity, in the caller's row scope.
 *
 * "Won" and "lost" are the terminal stages coloured green and red, the same
 * convention the Reports page uses. A terminal stage of any other colour counts
 * as closed (not open) but is neither.
 */
export interface BreakdownRow {
  value: string;
  total: number;
  open: number;
  won: number;
  lost: number;
}

/**
 * Counts per option of one filterable dropdown (e.g. per product), split into
 * open / won / lost, in the caller's row scope. Feeds the share and
 * conversion charts. Records with no value come back as value "".
 */
export async function breakdown(
  config: EntityConfig,
  actor: Actor,
  field: string,
  q: { fields?: Record<string, string>; from?: string; to?: string } = {},
): Promise<BreakdownRow[]> {
  assertCan(config, 'read', actor);
  const expr = selectExpression(config, field);
  const where = scopedWhere(config, actor);
  const clauses = [where.text];
  const values = [...where.values];

  for (const [name, value] of Object.entries(q.fields ?? {})) {
    values.push(value);
    clauses.push(`${selectExpression(config, name)} = $${values.length}`);
  }
  if (q.from) {
    if (!ISO_DATE.test(q.from)) throw new ValidationFailed({ from: 'Use a date like 2026-11-30' });
    values.push(q.from);
    clauses.push(`created_at >= $${values.length}::date`);
  }
  if (q.to) {
    if (!ISO_DATE.test(q.to)) throw new ValidationFailed({ to: 'Use a date like 2026-11-30' });
    values.push(q.to);
    // Inclusive for the user: everything created before the next day.
    clauses.push(`created_at < ($${values.length}::date + 1)`);
  }

  const stages = config.pipeline.stages;
  const terminal = stages.filter((s) => s.terminal).map((s) => s.value);
  const won = stages.filter((s) => s.terminal && s.color === 'green').map((s) => s.value);
  const lost = stages.filter((s) => s.terminal && s.color === 'red').map((s) => s.value);
  const n = values.length;

  const result = await query<{ value: string; total: string; open: string; won: string; lost: string }>(
    `SELECT COALESCE(${expr}, '') AS value,
       count(*)::text AS total,
       count(*) FILTER (WHERE status IS NULL OR status <> ALL($${n + 1}))::text AS open,
       count(*) FILTER (WHERE status = ANY($${n + 2}))::text AS won,
       count(*) FILTER (WHERE status = ANY($${n + 3}))::text AS lost
     FROM records WHERE ${clauses.join(' AND ')}
     GROUP BY 1 ORDER BY count(*) DESC, 1`,
    [...values, terminal, won, lost],
  );
  return result.rows.map((r) => ({
    value: r.value,
    total: Number(r.total),
    open: Number(r.open),
    won: Number(r.won),
    lost: Number(r.lost),
  }));
}

export async function dashboardSummary(
  config: EntityConfig,
  actor: Actor,
): Promise<DashboardSummary> {
  assertCan(config, 'read', actor);
  const where = scopedWhere(config, actor);

  const stages = config.pipeline.stages;
  const terminal = stages.filter((s) => s.terminal).map((s) => s.value);
  const won = stages.filter((s) => s.terminal && s.color === 'green').map((s) => s.value);
  const lost = stages.filter((s) => s.terminal && s.color === 'red').map((s) => s.value);

  const n = where.values.length;
  const result = await query<Record<string, string>>(
    `SELECT
       count(*)::text AS total,
       count(*) FILTER (WHERE status IS NULL OR status <> ALL($${n + 1}))::text AS open,
       count(*) FILTER (WHERE status = ANY($${n + 2}))::text AS won,
       count(*) FILTER (WHERE status = ANY($${n + 3}))::text AS lost,
       count(*) FILTER (WHERE created_at >= now() - interval '7 days')::text AS new_this_week,
       count(*) FILTER (WHERE next_follow_up < CURRENT_DATE
         AND (status IS NULL OR status <> ALL($${n + 1})))::text AS overdue,
       count(*) FILTER (WHERE next_follow_up = CURRENT_DATE
         AND (status IS NULL OR status <> ALL($${n + 1})))::text AS due_today
     FROM records WHERE ${where.text}`,
    [...where.values, terminal, won, lost],
  );

  const row = result.rows[0];
  return {
    total: Number(row.total),
    open: Number(row.open),
    won: Number(row.won),
    lost: Number(row.lost),
    newThisWeek: Number(row.new_this_week),
    overdue: Number(row.overdue),
    dueToday: Number(row.due_today),
  };
}

export interface FollowUp {
  id: string;
  entityKey: string;
  full_name: string;
  phone: string;
  status: string;
  owner_id: string | null;
  /** YYYY-MM-DD */
  next_follow_up: string;
}

/**
 * Open records with a follow-up date up to `daysAhead` days out, overdue ones
 * included, soonest first. Same row scope and hidden-field rules as list(), so
 * a role never gets a name or phone number it could not see in the list.
 */
export async function followUps(
  config: EntityConfig,
  actor: Actor,
  daysAhead = 7,
): Promise<FollowUp[]> {
  assertCan(config, 'read', actor);
  const where = scopedWhere(config, actor);

  const terminal = config.pipeline.stages.filter((s) => s.terminal).map((s) => s.value);
  const n = where.values.length;

  const result = await query<RecordRow & { follow_up_date: string }>(
    `SELECT *, to_char(next_follow_up, 'YYYY-MM-DD') AS follow_up_date
     FROM records
     WHERE ${where.text}
       AND next_follow_up IS NOT NULL
       AND next_follow_up <= CURRENT_DATE + $${n + 1}::int
       AND (status IS NULL OR status <> ALL($${n + 2}))
     ORDER BY next_follow_up, created_at
     LIMIT 200`,
    [...where.values, daysAhead, terminal],
  );

  return result.rows.map((r) => {
    const row = stripHidden(config, actor, r);
    return {
      id: row.id,
      entityKey: config.key,
      full_name: row.full_name ?? '',
      phone: row.phone ?? '',
      status: row.status ?? '',
      owner_id: row.owner_id ?? null,
      next_follow_up: r.follow_up_date,
    };
  });
}

// --- public form submission --------------------------------------------------

/**
 * Create a record from an UNAUTHENTICATED public form submission.
 *
 * There is no actor and no RBAC here by design: the form's own config is the
 * permission. What a stranger can do is exactly publicForm.writableFields, and
 * nothing else - anything outside that list is refused by name. Source, status
 * and owner are set by the server and can never come from the submitter.
 *
 * Returns null for a phone number that already exists on this entity. The
 * caller treats that exactly like a success, so the response never reveals
 * whether a person is already in the CRM (no enumeration), and a double-click
 * on Submit does not create two leads.
 */
const PAID_MEDIUM = /^(cpc|ppc|paid|paid[_-]?social|paidsocial|display|ads?)$/i;

/** A submission that came from an ad: an ad click id was seen, or the campaign medium is paid. */
export function cameFromAd(payload: Record<string, unknown>): boolean {
  if (typeof payload.ad_click === 'string' && payload.ad_click.trim()) return true;
  return typeof payload.utm_medium === 'string' && PAID_MEDIUM.test(payload.utm_medium.trim());
}

export async function createFromPublic(
  config: EntityConfig,
  input: Record<string, unknown>,
  via = 'public form',
  opts: { api?: boolean } = {},
): Promise<{ id: string } | null> {
  const form = config.publicForm;
  if (!form?.enabled) throw new NotFound('No public form for this entity');
  // An API-only form has no hosted page: nothing reaches it but a website key.
  if (form.hosted === false && !opts.api) throw new NotFound('No public form for this entity');

  // A website API key may also send the form's apiFields (campaign tags, etc.).
  const accepted = [...form.writableFields, ...(opts.api ? form.apiFields ?? [] : [])];
  const writable = new Set(accepted);
  const rejected = Object.keys(input).filter((k) => !writable.has(k));
  if (rejected.length > 0) throw new RejectedFields(rejected);

  const errors = validate(config, input, { onlyFields: accepted });
  if (Object.keys(errors).length > 0) throw new ValidationFailed(errors);

  const status = form.onSubmit.setStatus ?? config.pipeline.stages[0].value;
  assertValidInitialStage(config, status);

  const payload = normalize(config, applyDefaults(config, dropCalculated(config, input)));
  const phone = typeof payload.phone === 'string' ? payload.phone : null;

  if (phone) {
    const existing = await query(
      `SELECT 1 FROM records WHERE entity_key = $1 AND phone = $2 AND deleted_at IS NULL LIMIT 1`,
      [config.key, phone],
    );
    if (existing.rows.length > 0) return null;
  }

  const routed = form.onSubmit.route ? await routeLead(config.key) : null;

  const source =
    form.onSubmit.paidSource && cameFromAd(payload)
      ? form.onSubmit.paidSource
      : form.onSubmit.setSource ?? 'web_form';
  const { promoted, data } = split({
    ...payload,
    ...(form.onSubmit.setFields ?? {}),
    ...(config.fields.some((f) => f.name === 'source') ? { source } : {}),
    [config.pipeline.field]: status,
  });

  let row: RecordRow;
  try {
    const result = await query<RecordRow>(
      `INSERT INTO records
         (entity_key, entity_version, full_name, phone, email, source, status,
          owner_id, next_follow_up, data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING *`,
      [
        config.key,
        config.version,
        promoted.full_name ?? null,
        promoted.phone ?? null,
        promoted.email ?? null,
        source,
        status,
        routed?.ownerId ?? null,
        null,
        JSON.stringify(data),
      ],
    );
    row = result.rows[0];
  } catch (err) {
    // Two identical submissions racing past the check above: the unique index
    // on (entity, phone) decides, and the loser is a duplicate, not an error.
    if ((err as { code?: string }).code === '23505') return null;
    throw err;
  }

  const what = via === 'public form' ? 'Public form submission' : `Submission via ${via}`;
  const summary = routed
    ? `${what} from "${row.full_name}". ${routed.reason}`
    : `${what} from "${row.full_name}"`;
  await query(
    `INSERT INTO audit_log (actor_id, actor_name, action, entity_key, record_id, summary)
     VALUES (NULL, $4, 'create', $1, $2, $3)`,
    [config.key, row.id, summary, via],
  );

  return { id: row.id };
}

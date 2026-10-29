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

import type { EntityConfig } from '../config/types.js';
import { query } from '../db/index.js';
import {
  PROMOTED_COLUMNS,
  applyCreatorScope,
  assertCan,
  assertWritableFields,
  rowFilterSql,
  stripHidden,
  type Actor,
} from '../middleware/rbac.js';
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
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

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
): Promise<RecordRow> {
  assertCan(config, 'create', actor);
  assertWritableFields(config, actor, input);

  // Order matters: drop server-owned fields, then default the creator's scope
  // (so they can see what they create), then config defaults (so a required
  // field like `status: new` is satisfied), then normalize.
  const payload = normalize(
    config,
    applyDefaults(config, applyCreatorScope(config, actor, dropCalculated(config, input))),
  );

  const errors = validate(config, payload);
  if (Object.keys(errors).length > 0) throw new ValidationFailed(errors);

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
  await audit(actor, 'create', config.key, row.id, `Created ${config.label} "${row.full_name}"`);
  return stripHidden(config, actor, row);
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
  const merged = { ...current, ...patch };

  const errors = validate(config, merged);
  if (Object.keys(errors).length > 0) throw new ValidationFailed(errors);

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

  await audit(
    actor,
    stageChanged ? 'stage_change' : 'update',
    config.key,
    id,
    stageChanged
      ? `Moved "${row.full_name}" from ${existing.status} to ${nextStatus}`
      : `Updated ${config.label} "${row.full_name}"`,
  );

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
export async function createFromPublic(
  config: EntityConfig,
  input: Record<string, unknown>,
  via = 'public form',
): Promise<{ id: string } | null> {
  const form = config.publicForm;
  if (!form?.enabled) throw new NotFound('No public form for this entity');

  const writable = new Set(form.writableFields);
  const rejected = Object.keys(input).filter((k) => !writable.has(k));
  if (rejected.length > 0) throw new RejectedFields(rejected);

  const errors = validate(config, input, { onlyFields: form.writableFields });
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

  const source = form.onSubmit.setSource ?? 'web_form';
  const { promoted, data } = split({
    ...payload,
    ...(form.onSubmit.setFields ?? {}),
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

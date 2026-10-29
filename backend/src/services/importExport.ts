/**
 * services/importExport.ts - Bulk CSV import and export.
 *
 * IMPORT IS TWO PHASES, on purpose. `planImport` works out what WOULD happen to every
 * row and writes nothing. `commitImport` then creates the rows the plan approved.
 *
 *   - The browser parses the file; the server never trusts what comes back. The
 *     commit step does not believe a plan: each row goes through the ordinary
 *     `crud.create`, so the same role check, field permissions, validation and audit
 *     apply as for a record typed in by hand. A forged plan gains nothing.
 *   - An unmapped column is an explicit "ignore", listed in the plan, never a silent
 *     drop.
 *   - A phone already in the CRM is a duplicate and is skipped. The existing record's
 *     name is only revealed if the importer is allowed to see that record; otherwise
 *     the row is simply marked duplicate, so an import cannot be used to probe for
 *     people outside your own leads.
 *   - A contact who unsubscribed is never re-added.
 *
 * EXPORT goes through `crud.list`, so row scope and hidden fields apply: an agent
 * exports their own records, and never a field they cannot see. Cells that a
 * spreadsheet would run as a formula are neutralised.
 */

import type { EntityConfig, FieldConfig } from '../config/types.js';
import { query } from '../db/index.js';
import {
  assertCan,
  fieldPermissionsFor,
  rowFilterSql,
  schemaForActor,
  type Actor,
} from '../middleware/rbac.js';
import * as crud from './crud.js';
import { applyDefaults, normalizePhone, validate } from './validation.js';

export const MAX_IMPORT_ROWS = 1000;
const MAX_EXPORT_ROWS = 20_000;

export class ImportError extends Error {
  constructor(
    readonly status: 400 | 413 | 422,
    message: string,
  ) {
    super(message);
    this.name = 'ImportError';
  }
}

export type ImportAction = 'create' | 'duplicate' | 'error' | 'blocked';

export interface ColumnMapping {
  column: string;
  field: string | null;
}

export interface ImportRowPlan {
  row: number;
  action: ImportAction;
  values: Record<string, unknown>;
  errors: Record<string, string>;
  duplicateOfId?: string;
  duplicateOfName?: string;
  blockedReason?: string;
}

export interface ImportPlan {
  entityKey: string;
  totalRows: number;
  create: number;
  duplicate: number;
  error: number;
  blocked: number;
  rows: ImportRowPlan[];
  ignoredColumns: string[];
}

export interface ImportResult {
  created: number;
  skipped: number;
  failures: { row: number; message: string }[];
}

type ImportActor = Actor & { name?: string };

// --- which fields a file may set --------------------------------------------

/**
 * Whether `source` is the server's to set on import. Lead types list `import` among
 * their sources (provenance, stamped by us). Other entities use `source` for a real
 * business answer (Opportunity: "Source channel") and a file may fill it in.
 */
function sourceIsServerSet(config: EntityConfig): boolean {
  const source = config.fields.find((f) => f.name === 'source');
  return !source || (source.options ?? []).includes('import');
}

function ownsOwnRecords(config: EntityConfig, actor: Actor): boolean {
  return (config.permissions.filters?.[actor.role] ?? []).some(
    (f) => f.field === 'owner_id' && f.value === 'current_user',
  );
}

export function importableFields(config: EntityConfig, actor: Actor): FieldConfig[] {
  assertCan(config, 'create', actor);
  const restricted = fieldPermissionsFor(config.permissions, actor);
  return config.fields.filter(
    (f) =>
      !f.calculated &&
      !(f.name === 'owner_id' && ownsOwnRecords(config, actor)) &&
      !(f.name === 'source' && sourceIsServerSet(config)) &&
      !restricted[f.name],
  );
}

// --- reading cells -----------------------------------------------------------

/** A spreadsheet cell, as a person typed it, into what its field expects. */
export function coerceValue(field: FieldConfig, raw: string): unknown {
  const value = raw.trim();
  if (value === '') return '';

  switch (field.type) {
    case 'number':
    case 'currency': {
      const n = Number(value.replace(/[,\s₹]/g, '').replace(/^INR/i, ''));
      return Number.isNaN(n) ? value : n;
    }
    case 'boolean':
      return ['yes', 'true', '1', 'y'].includes(value.toLowerCase());
    case 'phone':
      return normalizePhone(value);
    case 'email':
      return value.toLowerCase();
    case 'select': {
      // Accept the stored value, or the label a person would type ("Proposal Submitted").
      const slug = value.toLowerCase().replace(/[\s/]+/g, '_');
      return (
        field.options?.find(
          (o) => o === value || o.toLowerCase() === value.toLowerCase() || o === slug,
        ) ?? value
      );
    }
    case 'date': {
      // dd-mm-yyyy and dd/mm/yyyy are what Indian spreadsheets contain.
      const m = value.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
      if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      return value;
    }
    default:
      return value;
  }
}

// --- phase 1: plan -----------------------------------------------------------

interface ExistingMatch {
  id: string;
  full_name: string | null;
  phone: string;
  unsubscribed: boolean;
}

/**
 * What makes two rows "the same record": the phone number, or for entities without
 * one (Opportunity, Order) the `legacy_id` carried over from the old system. The
 * second is what makes re-running a migration safe.
 */
export function dedupeKey(config: EntityConfig): { field: string; sql: string } | null {
  const names = new Set(config.fields.map((f) => f.name));
  if (names.has('phone')) return { field: 'phone', sql: 'phone' };
  if (names.has('legacy_id')) return { field: 'legacy_id', sql: "data->>'legacy_id'" };
  return null;
}

async function findExisting(
  config: EntityConfig,
  actor: Actor,
  keys: string[],
): Promise<{ all: Map<string, ExistingMatch>; visible: Set<string> }> {
  const all = new Map<string, ExistingMatch>();
  const visible = new Set<string>();
  const key = dedupeKey(config);
  if (keys.length === 0 || !key) return { all, visible };

  const found = await query<{ id: string; full_name: string | null; k: string; unsub: string | null }>(
    `SELECT id, full_name, ${key.sql} AS k, data->>'unsubscribed_at' AS unsub
       FROM records
      WHERE entity_key = $1 AND ${key.sql} = ANY($2) AND deleted_at IS NULL`,
    [config.key, keys],
  );
  for (const r of found.rows) {
    all.set(r.k, { id: r.id, full_name: r.full_name, phone: r.k, unsubscribed: Boolean(r.unsub) });
  }

  // Which of those may this person see? Same row filter as a normal list.
  const scope = rowFilterSql(config, actor, 3);
  const seen = await query<{ id: string }>(
    `SELECT id FROM records
      WHERE entity_key = $1 AND id = ANY($2) AND deleted_at IS NULL${scope.text ? ` AND ${scope.text}` : ''}`,
    [config.key, found.rows.map((r) => r.id), ...scope.values],
  );
  for (const r of seen.rows) visible.add(r.id);
  return { all, visible };
}

export async function planImport(
  config: EntityConfig,
  actor: ImportActor,
  rows: unknown,
  mapping: unknown,
  assignTo: string | null,
): Promise<ImportPlan> {
  assertCan(config, 'create', actor);
  if (!Array.isArray(rows) || !Array.isArray(mapping)) {
    throw new ImportError(400, 'Expected "rows" and "mapping" lists');
  }
  if (rows.length === 0) throw new ImportError(400, 'The file has no data rows');
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new ImportError(413, `Import at most ${MAX_IMPORT_ROWS} rows at a time (this file has ${rows.length})`);
  }

  const allowed = new Map(importableFields(config, actor).map((f) => [f.name, f]));
  const cols = mapping as ColumnMapping[];
  for (const m of cols) {
    if (m?.field && !allowed.has(m.field)) {
      throw new ImportError(400, `"${m.field}" cannot be set by an import on ${config.key}`);
    }
  }

  // A user who only sees their own records owns what they import; nobody else decides that.
  let owner: string | null = null;
  const hasOwner = config.fields.some((f) => f.name === 'owner_id');
  if (hasOwner) {
    if (ownsOwnRecords(config, actor)) owner = actor.id;
    else if (assignTo) {
      const ok = await query('SELECT 1 FROM users WHERE id::text = $1 AND active', [assignTo]);
      if (ok.rows.length === 0) throw new ImportError(400, 'The user to assign these to was not found');
      owner = assignTo;
    }
  }

  const built = (rows as Record<string, unknown>[]).map((raw) => {
    const values: Record<string, unknown> = {};
    for (const m of cols) {
      if (!m?.field) continue;
      const field = allowed.get(m.field)!;
      const cell = String((raw ?? {})[m.column] ?? '').trim();
      if (cell === '') continue;
      values[m.field] = coerceValue(field, cell);
    }
    if (sourceIsServerSet(config) && config.fields.some((f) => f.name === 'source')) {
      values.source = 'import';
    }
    if (!values[config.pipeline.field]) values[config.pipeline.field] = config.pipeline.stages[0].value;
    return values;
  });

  // An owner column holds a person's name or email; turn it into a user id.
  const ownerErrors = new Map<number, string>();
  if (cols.some((m) => m?.field === 'owner_id')) {
    const people = await query<{ id: string; name: string; email: string }>(
      'SELECT id, name, email FROM users WHERE active',
    );
    const byLabel = new Map<string, string | null>();
    for (const u of people.rows) {
      for (const label of [u.name.toLowerCase(), u.email.toLowerCase()]) {
        // Two people with one name cannot be told apart: refuse rather than guess.
        byLabel.set(label, byLabel.has(label) && byLabel.get(label) !== u.id ? null : u.id);
      }
    }
    built.forEach((values, index) => {
      const given = values.owner_id;
      if (typeof given !== 'string' || given === '') return;
      const id = byLabel.get(given.toLowerCase());
      if (id) values.owner_id = id;
      else {
        delete values.owner_id;
        ownerErrors.set(
          index,
          id === null ? `More than one user is called "${given}"; use their email` : `No active user called "${given}"`,
        );
      }
    });
  }
  built.forEach((values) => {
    if (owner && !values.owner_id) values.owner_id = owner;
  });

  const key = dedupeKey(config);
  const keyOf = (v: Record<string, unknown>): string => {
    const k = key ? v[key.field] : undefined;
    return typeof k === 'string' ? k : typeof k === 'number' ? String(k) : '';
  };
  const { all, visible } = await findExisting(config, actor, [...new Set(built.map(keyOf).filter(Boolean))]);

  const seenInFile = new Map<string, number>();

  const planRows: ImportRowPlan[] = built.map((values, index) => {
    const rowNo = index + 1;
    const errors = validate(config, applyDefaults(config, values));
    const ownerError = ownerErrors.get(index);
    if (ownerError) errors.owner_id = ownerError;
    const phone = keyOf(values);
    const existing = phone ? all.get(phone) : undefined;

    const plan: ImportRowPlan = { row: rowNo, action: 'create', values, errors };

    if (Object.keys(errors).length > 0) {
      plan.action = 'error';
    } else if (existing?.unsubscribed) {
      plan.action = 'blocked';
      plan.blockedReason = 'This contact unsubscribed and cannot be re-added by an import.';
    } else if (existing) {
      plan.action = 'duplicate';
      if (visible.has(existing.id)) {
        plan.duplicateOfId = existing.id;
        plan.duplicateOfName = existing.full_name ?? undefined;
      }
    } else if (phone && seenInFile.has(phone)) {
      plan.action = 'duplicate';
      plan.duplicateOfName = `row ${seenInFile.get(phone)} of this file`;
    }

    if (plan.action === 'create' && phone) seenInFile.set(phone, rowNo);
    return plan;
  });

  const count = (a: ImportAction) => planRows.filter((r) => r.action === a).length;
  return {
    entityKey: config.key,
    totalRows: planRows.length,
    create: count('create'),
    duplicate: count('duplicate'),
    error: count('error'),
    blocked: count('blocked'),
    rows: planRows,
    ignoredColumns: cols.filter((m) => m && !m.field).map((m) => m.column),
  };
}

// --- phase 2: commit ---------------------------------------------------------

export async function commitImport(
  config: EntityConfig,
  actor: ImportActor,
  plan: unknown,
): Promise<ImportResult> {
  assertCan(config, 'create', actor);
  const rows = (plan as ImportPlan | undefined)?.rows;
  if (!Array.isArray(rows)) throw new ImportError(400, 'Expected a plan with rows');
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new ImportError(413, `Import at most ${MAX_IMPORT_ROWS} rows at a time`);
  }

  let created = 0;
  const failures: { row: number; message: string }[] = [];

  for (const row of rows) {
    if (row?.action !== 'create') continue;
    try {
      // Not trusted: the ordinary create path re-checks role, fields and validation.
      await crud.create(config, actor, { ...(row.values ?? {}) });
      created += 1;
    } catch (err) {
      const e = err as { code?: string; fields?: Record<string, string>; message?: string };
      const message =
        e.code === '23505'
          ? 'A record with this phone number already exists'
          : e.fields
            ? Object.values(e.fields).join(' ')
            : (e.message ?? 'Could not be saved');
      failures.push({ row: row.row, message });
    }
  }

  await query(
    `INSERT INTO audit_log (actor_id, actor_name, action, entity_key, record_id, summary)
     VALUES ($1, $2, 'import', $3, NULL, $4)`,
    [
      actor.id,
      actor.name ?? actor.role,
      config.key,
      `Imported ${created} ${config.labelPlural} from a file (${rows.length} rows, ${failures.length} failed)`,
    ],
  );

  return { created, skipped: rows.length - created, failures };
}

// --- template and export -----------------------------------------------------

/** Quote a cell, and defuse anything a spreadsheet would execute as a formula. */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=@\t\r]/.test(text) || /^[+-](?![0-9])/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** BOM and CRLF so Excel opens Indian names and rupee symbols correctly. */
export function toCsv(rows: unknown[][]): string {
  return `﻿${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export function templateCsv(config: EntityConfig, actor: Actor): string {
  const fields = importableFields(config, actor);
  const example = fields.map((f) => {
    if (f.name === 'full_name') return 'Meera Nataraj';
    if (f.type === 'phone') return '+919000001042';
    if (f.type === 'email') return 'meera@example.com';
    if (f.type === 'select') return f.options?.[0] ?? '';
    if (f.type === 'number' || f.type === 'currency') return '1';
    if (f.type === 'date') return '2026-09-30';
    if (f.type === 'boolean') return 'yes';
    return '';
  });
  return toCsv([fields.map((f) => f.name), example]);
}

/** A date column arrives as a JS Date at local midnight; write it back as yyyy-mm-dd. */
function cellValue(field: FieldConfig, value: unknown): unknown {
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (field.type === 'boolean') return value ? 'yes' : 'no';
  return value;
}

export async function exportCsv(
  config: EntityConfig,
  actor: ImportActor,
  q: crud.ListQuery,
): Promise<{ csv: string; count: number }> {
  assertCan(config, 'read', actor);
  const fields = schemaForActor(config, actor).fields;

  const names = new Map(
    (await query<{ id: string; name: string }>('SELECT id, name FROM users')).rows.map((u) => [u.id, u.name]),
  );

  const lines: unknown[][] = [];
  for (let page = 1; lines.length < MAX_EXPORT_ROWS; page += 1) {
    const result = await crud.list(config, actor, { ...q, page, pageSize: 200 });
    for (const row of result.rows) {
      const flat = crud.flatten(row) as Record<string, unknown>;
      lines.push([
        row.id,
        ...fields.map((f) => {
          const value = flat[f.name];
          if (value === undefined || value === null || value === '') return '';
          if (f.name === 'owner_id') return names.get(String(value)) ?? '';
          return cellValue(f, value);
        }),
        new Date(row.created_at).toISOString(),
      ]);
    }
    if (result.rows.length < 200) break;
  }

  const header = ['id', ...fields.map((f) => (f.name === 'owner_id' ? 'owner' : f.name)), 'created_at'];
  await query(
    `INSERT INTO audit_log (actor_id, actor_name, action, entity_key, record_id, summary)
     VALUES ($1, $2, 'export', $3, NULL, $4)`,
    [actor.id, actor.name ?? actor.role, config.key, `Exported ${lines.length} ${config.labelPlural} to CSV`],
  );
  return { csv: toCsv([header, ...lines]), count: lines.length };
}

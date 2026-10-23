/**
 * mocks/server.ts - In-memory stand-in for the backend API.
 *
 * TEMPORARY. It exists so the frontend can be run and reviewed before Phase 1
 * backend work lands. It deliberately mimics the real contract, including the
 * parts that are security controls, so the frontend is written against honest
 * behaviour rather than a permissive fake:
 *
 *   - An unknown entity key is rejected before any lookup (404), the same way
 *     the real API resolves it through the config registry.
 *   - Validation runs here, server-side of the boundary, and the form treats it
 *     as authoritative. Client validation stays UX-only.
 *   - RBAC scope `own` is applied as a filter INSIDE this module, before rows
 *     are returned - never by the caller after the fact.
 *   - The public schema exposes only publicForm.writableFields.
 *
 * State is in memory and resets on reload. Delete this module once the real API
 * is up; services/api.ts switches over by flipping USE_MOCK.
 */

import { entityConfigs } from './entityConfigs';
import { seedRecords, users } from './seed';
import {
  seedBroadcasts,
  seedConsent,
  seedDeliveryRows,
  seedLimits,
  seedTemplates,
} from './broadcasts';
import {
  formTemplates,
  providers,
  seedApiKeys,
  seedConnections,
  seedDeliveries,
  seedExternalForms,
  seedForms,
} from './integrations';
import type {
  ApiError,
  ApiKey,
  ColumnMapping,
  ImportAction,
  ImportPlan,
  ImportResult,
  ImportRowPlan,
  AudiencePreview,
  AudienceRule,
  Broadcast,
  BroadcastChannel,
  ConsentState,
  DeliveryRow,
  FieldPermission,
  MessageTemplate,
  SendingLimits,
  AuditEntry,
  AvailableFormField,
  Delivery,
  DeliveryOutcome,
  Connection,
  CrmRecord,
  EntityConfig,
  ExternalForm,
  FieldConfig,
  FieldMapping,
  FormDefinition,
  FormTemplate,
  ListQuery,
  Paginated,
  ProviderManifest,
  PublicEntitySchema,
  RecordPayload,
  Role,
  User,
} from '../types';

const LATENCY_MS = 180;
const MASK_CHAR = '•';

let records: CrmRecord[] = [...seedRecords];
let audit: AuditEntry[] = [];
let auditCounter = 0;

let connections: Connection[] = [...seedConnections];
let externalForms: ExternalForm[] = [...seedExternalForms];
let forms: FormDefinition[] = [...seedForms];
let apiKeys: ApiKey[] = [...seedApiKeys];
let broadcasts: Broadcast[] = [...seedBroadcasts];
let templates: MessageTemplate[] = [...seedTemplates];
let limits: SendingLimits[] = [...seedLimits];
let consent: ConsentState[] = [...seedConsent];
let deliveryRows: DeliveryRow[] = [...seedDeliveryRows];
let deliveries: Delivery[] = [...seedDeliveries];
let deliveryCounter = 100;

// Date.now() alone collides inside a tight loop, which a 200-row CSV import is.
let recordCounter = 0;
const nextRecordId = () => `r${Date.now()}-${(recordCounter += 1)}`;

/** The role the demo is currently acting as. Drives RBAC behaviour. */
let actingRole: Role = 'manager';
let actingUserId = 'u1';

export function setActor(userId: string) {
  const user = users.find((u) => u.id === userId);
  if (!user) return;
  actingUserId = user.id;
  actingRole = user.role;
}

export function getActor(): User {
  return users.find((u) => u.id === actingUserId) ?? users[0];
}

function delay<T>(value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), LATENCY_MS));
}

function fail(status: number, message: string, fields?: Record<string, string>): never {
  const error: ApiError = { status, message, fields };
  throw error;
}

/**
 * THE security boundary. A caller-supplied entity key is resolved here against
 * loaded config and rejected if unknown - it never reaches a data lookup.
 */
function resolveEntity(entityKey: string): EntityConfig {
  const config = entityConfigs.find((c) => c.key === entityKey);
  if (!config) fail(404, `Unknown entity "${entityKey}"`);
  return config;
}

function can(config: EntityConfig, action: keyof EntityConfig['permissions']): boolean {
  const allowed = config.permissions[action];
  return Array.isArray(allowed) && allowed.includes(actingRole);
}

/** Applied as a filter here, server-side. Never left to the caller. */
function applyScope(config: EntityConfig, rows: CrmRecord[]): CrmRecord[] {
  const scope = config.permissions.scope?.[actingRole];
  if (scope === 'own') return rows.filter((r) => r.owner_id === actingUserId);
  return rows;
}

function logAudit(entry: Omit<AuditEntry, 'id' | 'at' | 'actor'>) {
  audit = [
    {
      id: `a${++auditCounter}`,
      at: new Date().toISOString(),
      actor: getActor().name,
      ...entry,
    },
    ...audit,
  ];
}

/**
 * Server-side validation against the entity config. The single source of truth
 * for what a valid record is; the form mirrors it for UX only.
 */
function validate(
  config: EntityConfig,
  payload: RecordPayload,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const declared = new Set(config.fields.map((f) => f.name));

  // Unknown fields are REJECTED, not silently dropped.
  for (const key of Object.keys(payload)) {
    if (!declared.has(key)) {
      errors[key] = `Field "${key}" is not declared on ${config.key}`;
    }
  }

  for (const field of config.fields) {
    const raw = payload[field.name];
    const empty = raw === undefined || raw === null || raw === '';

    if (field.required && empty) {
      errors[field.name] = `${field.label} is required`;
      continue;
    }
    if (empty) continue;

    const v = field.validation;
    if (field.type === 'number') {
      const num = Number(raw);
      if (Number.isNaN(num)) {
        errors[field.name] = `${field.label} must be a number`;
        continue;
      }
      if (v?.min !== undefined && num < v.min)
        errors[field.name] = `${field.label} must be at least ${v.min}`;
      if (v?.max !== undefined && num > v.max)
        errors[field.name] = `${field.label} must be at most ${v.max}`;
    } else if (typeof raw === 'string') {
      if (v?.minLength && raw.length < v.minLength)
        errors[field.name] = `${field.label} must be at least ${v.minLength} characters`;
      if (v?.maxLength && raw.length > v.maxLength)
        errors[field.name] = `${field.label} must be at most ${v.maxLength} characters`;
      if (v?.pattern && !new RegExp(v.pattern).test(raw))
        errors[field.name] = `${field.label} is not in a valid format`;
      if (field.type === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw))
        errors[field.name] = `${field.label} is not a valid email address`;
      if (field.options && !field.options.includes(raw))
        errors[field.name] = `${field.label} is not one of the allowed options`;
    }

    // Cross-field rule, e.g. budget_max >= budget_min.
    if (field.mustBeGreaterThanOrEqual) {
      const other = payload[field.mustBeGreaterThanOrEqual];
      if (other !== undefined && other !== null && other !== '') {
        if (Number(raw) < Number(other)) {
          const otherField = config.fields.find(
            (f) => f.name === field.mustBeGreaterThanOrEqual,
          );
          errors[field.name] =
            `${field.label} must be greater than or equal to ${otherField?.label ?? 'the minimum'}`;
        }
      }
    }
  }

  return errors;
}

/**
 * Stage transition enforcement.
 *
 * Not UI politeness: without this a lead jumps `new` -> `won` from a mis-drag,
 * a bad import or any API caller, and every funnel metric built on stage
 * history becomes fiction. Enforced here, in the one write path, so the kanban,
 * the form, the importer and the capture API all inherit it.
 */
function assertTransitionAllowed(
  config: EntityConfig,
  from: string,
  to: string,
): void {
  const transitions = config.pipeline.transitions;
  if (!transitions?.enforce || from === to) return;

  const rule = transitions.rules[from];
  if (!rule) return;

  if (!rule.allowedNext.includes(to)) {
    const label = (value: string) =>
      config.pipeline.stages.find((stage) => stage.value === value)?.label ?? value;

    if (rule.allowedNext.length === 0) {
      fail(
        422,
        `"${label(from)}" is a terminal stage. Reopening this record is an admin action, not a stage change.`,
      );
    }
    fail(
      422,
      `Cannot move from "${label(from)}" to "${label(to)}". Allowed from here: ${rule.allowedNext
        .map(label)
        .join(', ')}.`,
    );
  }
}

/** The field permissions that apply to the acting role, if any. */
function fieldPermissionsFor(config: EntityConfig): Record<string, FieldPermission> {
  return config.permissions.fieldPermissions?.[actingRole] ?? {};
}

/**
 * Strips `hidden` fields from an outgoing record and marks `readonly` ones.
 *
 * A hidden field is REMOVED from the payload server-side. Not greyed out, not
 * CSS-hidden - if it reaches the browser it is not hidden.
 */
function applyFieldPermissions(config: EntityConfig, record: CrmRecord): CrmRecord {
  const perms = fieldPermissionsFor(config);
  const hidden = Object.entries(perms)
    .filter(([, level]) => level === 'hidden')
    .map(([field]) => field);
  if (hidden.length === 0) return record;

  const data = { ...record.data };
  for (const field of hidden) delete data[field];

  const out: CrmRecord = { ...record, data };
  for (const field of hidden) {
    if (field in out) delete (out as unknown as Record<string, unknown>)[field];
  }
  return out;
}

/** The schema as this role may see it: hidden removed, readonly marked. */
function schemaForRole(config: EntityConfig): EntityConfig {
  const perms = fieldPermissionsFor(config);
  if (Object.keys(perms).length === 0) return config;

  return {
    ...config,
    fields: config.fields
      .filter((field) => perms[field.name] !== 'hidden')
      .map((field) =>
        perms[field.name] ? { ...field, permission: perms[field.name] } : field,
      ),
  };
}

const PROMOTED = [
  'full_name',
  'phone',
  'email',
  'source',
  'status',
  'owner_id',
  'next_follow_up',
] as const;

/** Splits a flat payload into promoted columns + the jsonb `data` blob. */
function split(payload: RecordPayload) {
  const promoted: Record<string, unknown> = {};
  const data: RecordPayload = {};
  for (const [key, value] of Object.entries(payload)) {
    if ((PROMOTED as readonly string[]).includes(key)) promoted[key] = value;
    else data[key] = value;
  }
  return { promoted, data };
}

/** Flattens a record back into the shape a form works with. */
export function flatten(record: CrmRecord): RecordPayload {
  return {
    full_name: record.full_name,
    phone: record.phone,
    email: record.email ?? '',
    source: record.source,
    status: record.status,
    owner_id: record.owner_id ?? '',
    next_follow_up: record.next_follow_up ?? '',
    ...record.data,
  };
}

/** Shows at most the last 4 characters. A real secret never reaches the browser. */
function maskSecret(value: string): string {
  if (!value) return '';
  const tail = value.slice(-4);
  return `••••••••••••${tail}`;
}

/**
 * THE place a record is written. create() and the CSV importer both come
 * through here, so an import gets the same shape and the same audit entry.
 *
 * Validation and the terminal-stage check stay in the callers: the importer
 * reports them per row rather than throwing on the first bad one.
 */
function insertRecord(config: EntityConfig, payload: RecordPayload): CrmRecord {
  const { promoted, data } = split(payload);
  const now = new Date().toISOString();

  const record: CrmRecord = {
    id: nextRecordId(),
    entityKey: config.key,
    entityVersion: config.version,
    full_name: String(promoted.full_name ?? ''),
    phone: String(promoted.phone ?? ''),
    email: (promoted.email as string) || undefined,
    source: String(promoted.source ?? 'manual'),
    status: String(promoted.status ?? config.pipeline.stages[0].value),
    owner_id: (promoted.owner_id as string) || null,
    next_follow_up: (promoted.next_follow_up as string) || null,
    data,
    created_at: now,
    updated_at: now,
  };

  records = [record, ...records];
  logAudit({
    action: 'create',
    entityKey: config.key,
    recordId: record.id,
    summary: `Created ${config.label} "${record.full_name}"`,
  });
  return record;
}

/**
 * Fields a CSV row may set.
 *
 * `owner_id` and `source` are excluded deliberately: the owner is chosen once
 * for the whole file, and the source is stamped `import` so attribution stays
 * honest. Fields this role cannot see or edit are excluded too.
 */
function importableFields(config: EntityConfig): FieldConfig[] {
  const perms = fieldPermissionsFor(config);
  return config.fields.filter(
    (f) => !f.calculated && f.name !== 'owner_id' && f.name !== 'source' && !perms[f.name],
  );
}

/** A spreadsheet phone number, as a person typed it, into E.164. */
function importPhone(input: string): string {
  const hadPlus = input.trim().startsWith('+');
  const digits = input.replace(/\D/g, '');
  if (hadPlus) return `+${digits}`;
  if (digits.length === 10) return `+91${digits}`;
  return `+${digits}`;
}

/** CSV gives strings. Turn each one into what its field actually expects. */
function coerceImportValue(field: FieldConfig, raw: string): unknown {
  const value = raw.trim();
  if (value === '') return '';

  switch (field.type) {
    case 'number': {
      const n = Number(value.replace(/[, ]/g, ''));
      return Number.isNaN(n) ? value : n;
    }
    case 'boolean':
      return ['yes', 'true', '1', 'y'].includes(value.toLowerCase());
    case 'phone':
      return importPhone(value);
    case 'email':
      return value.toLowerCase();
    case 'select': {
      // Accept the stored value OR the label a person would actually type,
      // so "Personal Training" lands as personal_training.
      const slug = value.toLowerCase().replace(/\s+/g, '_');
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

// --- API surface -----------------------------------------------------------

const mockServerImpl = {
  listEntities(): Promise<EntityConfig[]> {
    return delay(entityConfigs.filter((c) => can(c, 'read')));
  },

  getSchema(entityKey: string): Promise<EntityConfig> {
    return delay(schemaForRole(resolveEntity(entityKey)));
  },

  /** Only publicForm.writableFields. The full schema is never exposed here. */
  getPublicSchema(entityKey: string): Promise<PublicEntitySchema> {
    const config = resolveEntity(entityKey);
    if (!config.publicForm?.enabled) fail(404, 'No public form for this entity');
    const writable = new Set(config.publicForm.writableFields);
    return delay({
      key: config.key,
      label: config.label,
      fields: config.fields.filter((f) => writable.has(f.name)),
      rateLimitPerMinute: config.publicForm.onSubmit.rateLimitPerMinute ?? 10,
    });
  },

  list(entityKey: string, query: ListQuery = {}): Promise<Paginated<CrmRecord>> {
    const config = resolveEntity(entityKey);
    if (!can(config, 'read')) fail(403, 'Not permitted');

    let rows = applyScope(
      config,
      records.filter((r) => r.entityKey === entityKey),
    );

    if (query.search) {
      const q = query.search.toLowerCase();
      rows = rows.filter(
        (r) =>
          r.full_name.toLowerCase().includes(q) ||
          r.phone.includes(q) ||
          (r.email ?? '').toLowerCase().includes(q),
      );
    }
    if (query.status) rows = rows.filter((r) => r.status === query.status);
    if (query.source) rows = rows.filter((r) => r.source === query.source);
    if (query.owner_id) {
      rows =
        query.owner_id === 'unassigned'
          ? rows.filter((r) => !r.owner_id)
          : rows.filter((r) => r.owner_id === query.owner_id);
    }

    const field = query.sortField ?? 'created_at';
    const dir = query.sortDirection === 'asc' ? 1 : -1;
    rows = [...rows].sort((a, b) => {
      const av = (flatten(a)[field] ?? a[field as keyof CrmRecord] ?? '') as string;
      const bv = (flatten(b)[field] ?? b[field as keyof CrmRecord] ?? '') as string;
      return String(av).localeCompare(String(bv)) * dir;
    });

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const start = (page - 1) * pageSize;

    return delay({
      rows: rows.slice(start, start + pageSize).map((row) => applyFieldPermissions(config, row)),
      total: rows.length,
      page,
      pageSize,
    });
  },

  get(entityKey: string, id: string): Promise<CrmRecord> {
    const config = resolveEntity(entityKey);
    if (!can(config, 'read')) fail(403, 'Not permitted');
    const found = applyScope(config, records).find(
      (r) => r.id === id && r.entityKey === entityKey,
    );
    // Out-of-scope records return 404, not 403 - a 403 confirms the record
    // exists, which is itself a leak.
    if (!found) fail(404, 'Record not found');
    return delay(applyFieldPermissions(config, found));
  },

  create(entityKey: string, payload: RecordPayload): Promise<CrmRecord> {
    const config = resolveEntity(entityKey);
    if (!can(config, 'create')) fail(403, 'Not permitted');

    // A scoped user must be able to see what they just created. Without this an
    // agent who leaves Owner blank creates a lead owned by nobody, and it
    // vanishes from their own list the instant it is saved.
    if (config.permissions.scope?.[actingRole] === 'own' && !payload.owner_id) {
      payload = { ...payload, owner_id: actingUserId };
    }

    const errors = validate(config, payload);
    if (Object.keys(errors).length) fail(422, 'Validation failed', errors);

    // A record cannot be created directly into a terminal stage - that is how
    // an import writes 400 "won" leads that were never worked.
    const initial = String(payload.status ?? config.pipeline.stages[0].value);
    const initialStage = config.pipeline.stages.find((st) => st.value === initial);
    if (config.pipeline.transitions?.enforce && initialStage?.terminal) {
      fail(422, `Cannot create a record directly in the terminal stage "${initialStage.label}".`);
    }

    return delay(insertRecord(config, payload));
  },

  update(entityKey: string, id: string, payload: RecordPayload): Promise<CrmRecord> {
    const config = resolveEntity(entityKey);
    if (!can(config, 'update')) fail(403, 'Not permitted');

    const existing = applyScope(config, records).find((r) => r.id === id);
    if (!existing) fail(404, 'Record not found');

    const merged = { ...flatten(existing), ...payload };
    const errors = validate(config, merged);
    if (Object.keys(errors).length) fail(422, 'Validation failed', errors);

    const { promoted, data } = split(merged);
    const stageChanged = existing.status !== promoted.status;

    if (stageChanged) {
      assertTransitionAllowed(config, existing.status, String(promoted.status));
    }

    // Calculated fields are never accepted from a payload; the server owns them.
    for (const field of config.fields) {
      if (field.calculated) delete data[field.name];
    }

    // A readonly field for this role is rejected on write, not silently kept.
    const perms = fieldPermissionsFor(config);
    for (const [field, level] of Object.entries(perms)) {
      if (level !== 'readonly') continue;
      const before = flatten(existing)[field];
      const after = merged[field];
      if (after !== undefined && String(after ?? '') !== String(before ?? '')) {
        fail(403, `"${field}" is read-only for your role.`);
      }
    }
    const updated: CrmRecord = {
      ...existing,
      full_name: String(promoted.full_name ?? ''),
      phone: String(promoted.phone ?? ''),
      email: (promoted.email as string) || undefined,
      source: String(promoted.source ?? existing.source),
      status: String(promoted.status ?? existing.status),
      owner_id: (promoted.owner_id as string) || null,
      next_follow_up: (promoted.next_follow_up as string) || null,
      data,
      updated_at: new Date().toISOString(),
    };

    records = records.map((r) => (r.id === id ? updated : r));
    logAudit({
      action: stageChanged ? 'stage_change' : 'update',
      entityKey,
      recordId: id,
      summary: stageChanged
        ? `Moved "${updated.full_name}" from ${existing.status} to ${updated.status}`
        : `Updated ${config.label} "${updated.full_name}"`,
    });
    return delay(updated);
  },

  remove(entityKey: string, id: string): Promise<void> {
    const config = resolveEntity(entityKey);
    if (!can(config, 'delete')) fail(403, 'Only an admin can delete records');
    const existing = records.find((r) => r.id === id);
    if (!existing) fail(404, 'Record not found');
    records = records.filter((r) => r.id !== id);
    logAudit({
      action: 'delete',
      entityKey,
      recordId: id,
      summary: `Deleted ${config.label} "${existing.full_name}"`,
    });
    return delay(undefined);
  },

  /**
   * Public, unauthenticated submission. Only writableFields are accepted;
   * anything else is a 400. This is what stops a stranger setting status or
   * owner_id from a form they can read the source of.
   */
  submitPublic(entityKey: string, payload: RecordPayload): Promise<{ id: string }> {
    const config = resolveEntity(entityKey);
    if (!config.publicForm?.enabled) fail(404, 'No public form for this entity');

    const writable = new Set(config.publicForm.writableFields);
    const rejected = Object.keys(payload).filter((k) => !writable.has(k));
    if (rejected.length) {
      fail(400, `Fields not accepted by this form: ${rejected.join(', ')}`);
    }

    const errors = validate(
      { ...config, fields: config.fields.filter((f) => writable.has(f.name)) },
      payload,
    );
    if (Object.keys(errors).length) fail(422, 'Validation failed', errors);

    const now = new Date().toISOString();
    const { data } = split(payload);
    const record: CrmRecord = {
      id: `r${Date.now()}`,
      entityKey,
      entityVersion: config.version,
      full_name: String(payload.full_name ?? ''),
      phone: String(payload.phone ?? ''),
      email: (payload.email as string) || undefined,
      // Set by the server, never by the submitter.
      source: config.publicForm.onSubmit.setSource ?? 'web_form',
      status: config.publicForm.onSubmit.setStatus ?? config.pipeline.stages[0].value,
      owner_id: null, // leadRouting.ts assigns this
      next_follow_up: null,
      data,
      created_at: now,
      updated_at: now,
    };

    records = [record, ...records];
    logAudit({
      action: 'create',
      entityKey,
      recordId: record.id,
      summary: `Public form submission from "${record.full_name}"`,
    });
    return delay({ id: record.id });
  },

  // --- CSV import / export --------------------------------------------------

  /** A CSV with the right headers and one example row, so nobody guesses. */
  importTemplate(entityKey: string): Promise<string> {
    const config = resolveEntity(entityKey);
    if (!can(config, 'create')) fail(403, 'Not permitted');

    const fields = importableFields(config);
    const example = fields.map((f) => {
      if (f.name === 'full_name') return 'Meera Nataraj';
      if (f.type === 'phone') return '+919000001042';
      if (f.type === 'email') return 'meera@example.com';
      if (f.type === 'select') return f.options?.[0] ?? '';
      if (f.type === 'number') return '1';
      if (f.type === 'date') return '2026-09-30';
      if (f.type === 'boolean') return 'yes';
      return '';
    });

    return delay(`\ufeff${fields.map((f) => f.name).join(',')}\r\n${example.join(',')}\r\n`);
  },

  /** Which fields this role may set from a file. */
  importableFields(entityKey: string): Promise<FieldConfig[]> {
    return delay(importableFields(resolveEntity(entityKey)));
  },

  /**
   * PHASE 1 of an import: work out what WOULD happen, and write nothing.
   *
   * Every row is validated, checked for a duplicate phone, and checked against
   * consent. The caller sees the whole picture before committing, because a bad
   * import into a live client's data is expensive to undo.
   */
  planImport(
    entityKey: string,
    rows: Record<string, string>[],
    mapping: ColumnMapping[],
    assignTo: string | null,
  ): Promise<ImportPlan> {
    const config = resolveEntity(entityKey);
    if (!can(config, 'create')) fail(403, 'Only a role that can create leads may import');

    const allowed = new Set(importableFields(config).map((f) => f.name));
    for (const m of mapping) {
      if (m.field && !allowed.has(m.field)) {
        fail(400, `"${m.field}" cannot be set by an import on ${config.key}`);
      }
    }

    // A scoped user owns what they import; nobody else can decide that for them.
    const scopedOwn = config.permissions.scope?.[actingRole] === 'own';
    const owner = scopedOwn ? actingUserId : assignTo;

    const planRows: ImportRowPlan[] = rows.map((raw, index) => {
      const values: Record<string, unknown> = {};
      for (const m of mapping) {
        if (!m.field) continue;
        const field = config.fields.find((f) => f.name === m.field);
        if (!field) continue;
        const cell = (raw[m.column] ?? '').trim();
        if (cell === '') continue;
        values[m.field] = coerceImportValue(field, cell);
      }

      // Server-controlled, exactly as for a public form submission.
      values.source = 'import';
      if (!values.status) values.status = config.pipeline.stages[0].value;
      if (owner) values.owner_id = owner;

      const errors = validate(config, values);
      const phone = typeof values.phone === 'string' ? values.phone : '';
      const existing = phone
        ? records.find((r) => r.entityKey === entityKey && r.phone === phone)
        : undefined;
      const unsubscribed =
        existing && consent.find((c) => c.recordId === existing.id)?.unsubscribedAt;

      let action: ImportAction = 'create';
      let blockedReason: string | undefined;

      if (Object.keys(errors).length > 0) {
        action = 'error';
      } else if (unsubscribed) {
        // An import must never put an unsubscribed contact back on a list.
        action = 'blocked';
        blockedReason = `${existing?.full_name ?? 'This contact'} unsubscribed and cannot be re-added by an import.`;
      } else if (existing) {
        action = 'duplicate';
      }

      return {
        row: index + 1,
        action,
        values,
        errors,
        duplicateOfId: existing?.id,
        duplicateOfName: existing?.full_name,
        blockedReason,
      };
    });

    return delay({
      entityKey,
      totalRows: planRows.length,
      create: planRows.filter((r) => r.action === 'create').length,
      duplicate: planRows.filter((r) => r.action === 'duplicate').length,
      error: planRows.filter((r) => r.action === 'error').length,
      blocked: planRows.filter((r) => r.action === 'blocked').length,
      rows: planRows,
      ignoredColumns: mapping.filter((m) => !m.field).map((m) => m.column),
    });
  },

  /** PHASE 2: write only the rows the plan marked `create`. */
  commitImport(entityKey: string, plan: ImportPlan): Promise<ImportResult> {
    const config = resolveEntity(entityKey);
    if (!can(config, 'create')) fail(403, 'Not permitted');

    let created = 0;
    for (const row of plan.rows) {
      if (row.action !== 'create') continue;
      insertRecord(config, row.values);
      created += 1;
    }

    logAudit({
      action: 'create',
      entityKey,
      summary: `Imported ${created} ${config.labelPlural} from a file`,
    });
    return delay({ created, skipped: plan.totalRows - created });
  },

  /**
   * Export whatever the current filters show.
   *
   * Goes through list(), so the row scope and hidden-field rules apply: an
   * agent exports their own leads only, and never a field they cannot see.
   * An export that ignored scope would be the easiest way around it.
   */
  async exportRecords(entityKey: string, query: ListQuery = {}): Promise<string> {
    const config = resolveEntity(entityKey);
    const page = await mockServer.list(entityKey, { ...query, page: 1, pageSize: 10000 });
    const fields = schemaForRole(config).fields;

    const headers = [
      'id',
      ...fields.map((f) => (f.name === 'owner_id' ? 'owner' : f.name)),
      'created_at',
    ];

    const lines = page.rows.map((record) => {
      const flat = flatten(record);
      const cells = fields.map((f) => {
        const value = flat[f.name];
        if (value === undefined || value === null || value === '') return '';
        if (f.name === 'owner_id') return users.find((u) => u.id === value)?.name ?? '';
        if (f.type === 'boolean') return value ? 'yes' : 'no';
        return String(value);
      });
      return [record.id, ...cells, record.created_at];
    });

    const quote = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const csv = [headers, ...lines]
      .map((row) => row.map((cell) => quote(String(cell ?? ''))).join(','))
      .join('\r\n');

    // BOM + CRLF so Excel opens Indian names and rupee symbols correctly.
    return `\ufeff${csv}\r\n`;
  },

  listUsers(): Promise<User[]> {
    return delay(users);
  },

  /**
   * Audit entries, scoped.
   *
   * An admin or manager may read the whole log. Anyone else may only ask for ONE
   * record's history, and only for a record they can see. Returning the full
   * log and filtering it in the browser - which is what this used to do - hands
   * an agent the names on every record they are not allowed to see.
   */
  listAudit(recordId?: string): Promise<AuditEntry[]> {
    if (actingRole === 'admin' || actingRole === 'manager') {
      return delay(recordId ? audit.filter((e) => e.recordId === recordId) : audit);
    }
    if (!recordId) fail(403, 'Only an admin or manager can read the full audit log');

    const record = records.find((r) => r.id === recordId);
    if (!record) fail(404, 'Record not found');
    // Same scope as reading the record itself; out of scope is a 404, not 403.
    if (applyScope(resolveEntity(record.entityKey), [record]).length === 0) {
      fail(404, 'Record not found');
    }
    return delay(audit.filter((e) => e.recordId === recordId));
  },

  /** Aggregation happens here, not in the browser. */
  pipelineReport(entityKey: string): Promise<{ stage: string; label: string; count: number }[]> {
    const config = resolveEntity(entityKey);
    const rows = applyScope(
      config,
      records.filter((r) => r.entityKey === entityKey),
    );
    return delay(
      config.pipeline.stages.map((stage) => ({
        stage: stage.value,
        label: stage.label,
        count: rows.filter((r) => r.status === stage.value).length,
      })),
    );
  },

  // --- integrations --------------------------------------------------------

  listProviders(): Promise<ProviderManifest[]> {
    return delay(providers);
  },

  listConnections(): Promise<Connection[]> {
    // Connection config is restricted: it carries credentials, even masked.
    if (actingRole !== 'admin' && actingRole !== 'manager') {
      fail(403, 'Integrations are restricted to admin and manager roles');
    }
    return delay(connections);
  },

  getConnection(id: string): Promise<Connection> {
    if (actingRole !== 'admin' && actingRole !== 'manager') {
      fail(403, 'Integrations are restricted to admin and manager roles');
    }
    const found = connections.find((c) => c.id === id);
    if (!found) fail(404, 'Connection not found');
    return delay(found);
  },

  /**
   * Save connection config.
   *
   * In the real API the secret values never come back out, so the client either
   * sends a NEW value or sends back the masked one. A masked value means
   * "unchanged" and is never written literally - otherwise the first save after
   * opening the page would overwrite a live credential with a row of dots.
   */
  saveConnection(id: string, config: Record<string, string>): Promise<Connection> {
    if (actingRole !== 'admin') fail(403, 'Only an admin can change a connection');
    const existing = connections.find((c) => c.id === id);
    if (!existing) fail(404, 'Connection not found');

    const manifest = providers.find((p) => p.key === existing.provider);
    const next: Record<string, string> = { ...existing.config };

    for (const [key, value] of Object.entries(config)) {
      const field = manifest?.configFields.find((f) => f.name === key);
      if (!field) fail(400, `Field "${key}" is not part of this provider config`);
      if (field.kind === 'readonly') continue;
      if (field.kind === 'secret' && value.startsWith(MASK_CHAR)) continue;
      next[key] = field.kind === 'secret' ? maskSecret(value) : value;
    }

    const updated: Connection = { ...existing, config: next };
    connections = connections.map((c) => (c.id === id ? updated : c));
    logAudit({
      action: 'update',
      entityKey: `integration:${existing.provider}`,
      summary: `Updated connection "${existing.label}"`,
    });
    return delay(updated);
  },

  testConnection(id: string): Promise<{ ok: boolean; detail: string }> {
    const existing = connections.find((c) => c.id === id);
    if (!existing) fail(404, 'Connection not found');

    // Outcomes that mirror the real failure modes worth designing for.
    if (existing.status === 'error') {
      return delay({ ok: false, detail: existing.statusDetail ?? 'Connection test failed' });
    }
    if (existing.status === 'pending_verification') {
      return delay({
        ok: false,
        detail:
          'Credentials are valid, but Meta business verification is still pending. Templates cannot be sent yet.',
      });
    }
    if (existing.status === 'disconnected') {
      return delay({ ok: false, detail: 'Not connected.' });
    }
    return delay({ ok: true, detail: 'Reachable. Credentials accepted.' });
  },

  disconnect(id: string): Promise<Connection> {
    if (actingRole !== 'admin') fail(403, 'Only an admin can disconnect');
    const existing = connections.find((c) => c.id === id);
    if (!existing) fail(404, 'Connection not found');

    const updated: Connection = {
      ...existing,
      status: 'disconnected',
      statusDetail: 'Disconnected. Stored credentials were revoked and cleared.',
      config: Object.fromEntries(
        Object.entries(existing.config).map(([k, v]) => [
          k,
          v.startsWith(MASK_CHAR) ? '' : v,
        ]),
      ),
      lastSyncAt: undefined,
    };
    connections = connections.map((c) => (c.id === id ? updated : c));
    logAudit({
      action: 'update',
      entityKey: `integration:${existing.provider}`,
      summary: `Disconnected "${existing.label}"`,
    });
    return delay(updated);
  },

  // --- external forms (Meta Instant Forms) ---------------------------------

  listExternalForms(): Promise<ExternalForm[]> {
    if (actingRole !== 'admin' && actingRole !== 'manager') fail(403, 'Not permitted');
    return delay(externalForms);
  },

  /**
   * Update the field mapping for an imported external form.
   *
   * The CRM side of every mapping must name a field that exists on the target
   * entity - the same registry check that protects the record routes. An
   * unmapped external field is allowed and means the value is dropped, which is
   * a legitimate choice and is shown as such rather than hidden.
   */
  saveMapping(formId: string, mappings: FieldMapping[]): Promise<ExternalForm> {
    if (actingRole !== 'admin' && actingRole !== 'manager') fail(403, 'Not permitted');
    const form = externalForms.find((f) => f.id === formId);
    if (!form) fail(404, 'Form not found');

    const config = resolveEntity(form.targetEntity);
    const declared = new Set(config.fields.map((f) => f.name));

    const seen = new Set<string>();
    for (const mapping of mappings) {
      if (!mapping.crmField) continue;
      if (!declared.has(mapping.crmField)) {
        fail(400, `"${mapping.crmField}" is not a field on ${config.key}`);
      }
      if (seen.has(mapping.crmField)) {
        fail(400, `Two external fields are mapped to "${mapping.crmField}"`);
      }
      seen.add(mapping.crmField);
    }

    // Complete means every required field on the entity has a source.
    const requiredNames = config.fields.filter((f) => f.required).map((f) => f.name);
    const mappingComplete = requiredNames.every((name) => seen.has(name));

    const updated: ExternalForm = { ...form, mappings, mappingComplete };
    externalForms = externalForms.map((f) => (f.id === formId ? updated : f));
    logAudit({
      action: 'update',
      entityKey: `integration:${form.provider}`,
      summary: `Updated field mapping for "${form.name}"`,
    });
    return delay(updated);
  },

  // --- broadcasts (bulk WhatsApp + email) ----------------------------------

  listTemplates_messaging(): Promise<MessageTemplate[]> {
    if (actingRole !== 'admin' && actingRole !== 'manager') fail(403, 'Not permitted');
    return delay(templates);
  },

  listBroadcasts(): Promise<Broadcast[]> {
    if (actingRole !== 'admin' && actingRole !== 'manager') fail(403, 'Not permitted');
    return delay(broadcasts);
  },

  getSendingLimits(): Promise<SendingLimits[]> {
    return delay(limits);
  },

  /** Recipient names and numbers across every owner: admin/manager only. */
  listDeliveryRows(broadcastId: string): Promise<DeliveryRow[]> {
    if (actingRole !== 'admin' && actingRole !== 'manager') fail(403, 'Not permitted');
    return delay(deliveryRows.filter((r) => r.broadcastId === broadcastId));
  },

  /**
   * Resolve an audience rule to real numbers.
   *
   * The gap between `matched` and `sendable` is the whole point of this call.
   * A tool that only shows "1,000 contacts selected" is lying by omission: the
   * number that will actually receive the message is usually much smaller, and
   * the client needs to see that BEFORE they promise a campaign to someone.
   */
  previewAudience(
    rule: AudienceRule,
    channel: BroadcastChannel,
  ): Promise<AudiencePreview> {
    // Sizing an audience is admin/manager only, like broadcasting itself. The
    // preview counts and samples across ALL records regardless of row scope, so
    // an agent reaching it would see names and numbers outside their own book.
    if (actingRole !== 'admin' && actingRole !== 'manager') {
      fail(403, 'Only an admin or manager can build a broadcast audience');
    }
    const config = resolveEntity(rule.entityKey);
    if (!can(config, 'read')) fail(403, 'Not permitted');

    let rows = records.filter((r) => r.entityKey === rule.entityKey);

    for (const clause of rule.filters) {
      const flat = (r: CrmRecord) => flatten(r)[clause.field];
      if (clause.operator === 'eq') rows = rows.filter((r) => flat(r) === clause.value);
      else if (clause.operator === 'in')
        rows = rows.filter((r) => (clause.value as unknown[]).includes(flat(r)));
      else if (clause.operator === 'not_in')
        rows = rows.filter((r) => !(clause.value as unknown[]).includes(flat(r)));
      else if (clause.operator === 'is_empty') rows = rows.filter((r) => !flat(r));
      else if (clause.operator === 'not_empty') rows = rows.filter((r) => Boolean(flat(r)));
    }

    const matched = rows.length;
    const excluded = {
      noConsent: 0,
      unsubscribed: 0,
      missingChannel: 0,
      invalidFormat: 0,
      recentlyMessaged: 0,
    };
    const sendableRows: CrmRecord[] = [];

    for (const row of rows) {
      const c = consent.find((x) => x.recordId === row.id);

      // An unsubscribe is permanent and is checked FIRST. It outranks every
      // other consideration, including a later opt-in flag left set by mistake.
      if (c?.unsubscribedAt) {
        excluded.unsubscribed += 1;
        continue;
      }

      if (channel === 'whatsapp') {
        if (!row.phone) {
          excluded.missingChannel += 1;
          continue;
        }
        if (!/^\+?[0-9]{10,15}$/.test(row.phone)) {
          excluded.invalidFormat += 1;
          continue;
        }
        // Meta policy: opt-in required before messaging.
        if (!c?.whatsappOptIn) {
          excluded.noConsent += 1;
          continue;
        }
      } else {
        if (!row.email) {
          excluded.missingChannel += 1;
          continue;
        }
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(row.email)) {
          excluded.invalidFormat += 1;
          continue;
        }
        if (!c?.emailOptIn) {
          excluded.noConsent += 1;
          continue;
        }
      }

      sendableRows.push(row);
    }

    return delay({
      matched,
      sendable: sendableRows.length,
      excluded,
      sample: sendableRows.slice(0, 5).map((r) => ({
        id: r.id,
        name: r.full_name,
        to: channel === 'whatsapp' ? r.phone : (r.email ?? ''),
      })),
    });
  },

  /**
   * Everything that must be true before a broadcast can send.
   *
   * Returned as a list rather than a single boolean so the composer can show
   * WHAT to fix. "Cannot send" with no reason is the most common failure of
   * tools like this.
   */
  checkBroadcast(input: {
    channel: BroadcastChannel;
    templateId: string;
    audience: AudienceRule;
  }): Promise<{ blockers: string[]; warnings: string[]; estimatedWindows: number }> {
    const blockers: string[] = [];
    const warnings: string[] = [];

    const template = templates.find((t) => t.id === input.templateId);
    const limit = limits.find((l) => l.channel === input.channel);

    if (!template) {
      blockers.push('No message template selected.');
    } else if (template.approval === 'pending') {
      blockers.push(
        `Template "${template.name}" is still pending Meta approval and cannot be sent yet.`,
      );
    } else if (template.approval === 'rejected') {
      blockers.push(
        `Template "${template.name}" was rejected by Meta. It must be rewritten and resubmitted.`,
      );
    } else if (template.approval === 'paused') {
      blockers.push(
        `Template "${template.name}" is paused by Meta, usually after negative feedback.`,
      );
    }

    if (limit?.restriction) {
      blockers.push(limit.restriction);
    }

    const preview = records.length
      ? undefined
      : undefined; /* audience is previewed separately by the caller */

    void preview;

    let estimatedWindows = 1;
    if (limit?.tierLimit != null) {
      const remaining = Math.max(0, limit.tierLimit - limit.usedInWindow);
      if (remaining === 0) {
        blockers.push(
          `The 24-hour sending limit of ${limit.tierLimit} is already used up. Sending resumes when the window rolls over.`,
        );
      }
      if (limit.qualityRating === 'low') {
        blockers.push(
          'Quality rating is LOW. Sending marketing messages now risks the number being restricted by Meta. Fix quality before broadcasting.',
        );
      } else if (limit.qualityRating === 'medium') {
        warnings.push(
          'Quality rating is MEDIUM. Blocks or reports from this send could drop it further and cut your tier.',
        );
      }
    }

    if (input.channel === 'email' && limit?.domainAuthenticated === false) {
      blockers.push(
        'Sending domain is not authenticated (SPF/DKIM/DMARC). Bulk email will land in spam.',
      );
    }

    if (template?.category === 'marketing') {
      warnings.push(
        'Marketing templates are the most likely to trigger blocks. Send to engaged contacts first, not the whole list.',
      );
    }

    return delay({ blockers, warnings, estimatedWindows });
  },

  saveBroadcast(input: Broadcast): Promise<Broadcast> {
    if (actingRole !== 'admin' && actingRole !== 'manager') {
      fail(403, 'Only an admin or manager can create a broadcast');
    }
    if (!input.name.trim()) fail(400, 'Give the broadcast a name');
    resolveEntity(input.audience.entityKey);

    const isNew = !broadcasts.some((b) => b.id === input.id);
    broadcasts = isNew
      ? [input, ...broadcasts]
      : broadcasts.map((b) => (b.id === input.id ? input : b));

    logAudit({
      action: isNew ? 'create' : 'update',
      entityKey: `broadcast:${input.channel}`,
      summary: `${isNew ? 'Created' : 'Updated'} broadcast "${input.name}"`,
    });
    return delay(input);
  },

  /**
   * Queue a broadcast. It does NOT send inline - a broadcast is a background
   * job that may span several 24-hour windows, and nothing about it belongs in
   * a request/response cycle.
   */
  queueBroadcast(id: string, preview: AudiencePreview): Promise<Broadcast> {
    if (actingRole !== 'admin' && actingRole !== 'manager') fail(403, 'Not permitted');
    const existing = broadcasts.find((b) => b.id === id);
    if (!existing) fail(404, 'Broadcast not found');

    if (preview.sendable === 0) {
      fail(422, 'Nobody in this audience can be messaged. Nothing would be sent.');
    }

    const limit = limits.find((l) => l.channel === existing.channel);
    const remaining =
      limit?.tierLimit != null ? Math.max(0, limit.tierLimit - limit.usedInWindow) : null;
    const windows =
      remaining != null && remaining > 0 ? Math.ceil(preview.sendable / remaining) : 1;

    const updated: Broadcast = {
      ...existing,
      status: 'scheduled',
      audienceSnapshot: preview,
      estimatedWindows: windows,
      stats: { ...existing.stats, queued: preview.sendable },
    };

    broadcasts = broadcasts.map((b) => (b.id === id ? updated : b));
    logAudit({
      action: 'update',
      entityKey: `broadcast:${existing.channel}`,
      summary: `Queued broadcast "${existing.name}" to ${preview.sendable} recipients`,
    });
    return delay(updated);
  },

  /** An in-flight broadcast can always be stopped. This is a safety control. */
  pauseBroadcast(id: string): Promise<Broadcast> {
    if (actingRole !== 'admin' && actingRole !== 'manager') fail(403, 'Not permitted');
    const existing = broadcasts.find((b) => b.id === id);
    if (!existing) fail(404, 'Broadcast not found');
    const updated: Broadcast = { ...existing, status: 'paused' };
    broadcasts = broadcasts.map((b) => (b.id === id ? updated : b));
    logAudit({
      action: 'update',
      entityKey: `broadcast:${existing.channel}`,
      summary: `Paused broadcast "${existing.name}"`,
    });
    return delay(updated);
  },

  /** Consent state for every record: admin/manager only. */
  listConsent(): Promise<ConsentState[]> {
    if (actingRole !== 'admin' && actingRole !== 'manager') fail(403, 'Not permitted');
    return delay(consent);
  },

  /** Recording an unsubscribe. Permanent - we never clear it ourselves. */
  unsubscribe(recordId: string, reason: string): Promise<ConsentState> {
    const existing = consent.find((c) => c.recordId === recordId);
    const updated: ConsentState = {
      ...(existing ?? { recordId, whatsappOptIn: false, emailOptIn: false }),
      whatsappOptIn: false,
      emailOptIn: false,
      unsubscribedAt: new Date().toISOString(),
      unsubscribeReason: reason,
    };
    consent = existing
      ? consent.map((c) => (c.recordId === recordId ? updated : c))
      : [...consent, updated];
    logAudit({
      action: 'update',
      entityKey: 'consent',
      recordId,
      summary: `Unsubscribed: ${reason}`,
    });
    return delay(updated);
  },

  // --- website lead-capture API --------------------------------------------

  listApiKeys(): Promise<ApiKey[]> {
    if (actingRole !== 'admin' && actingRole !== 'manager') fail(403, 'Not permitted');
    return delay(apiKeys);
  },

  /**
   * Creates a key and returns the plaintext ONCE.
   *
   * In the real API only a hash is stored. There is no endpoint that can show
   * this value again - a lost key is rotated, not recovered. That is a
   * deliberate constraint, and the UI has to make it obvious at creation time
   * rather than letting someone close the dialog and lose it.
   */
  createApiKey(input: {
    label: string;
    kind: ApiKey['kind'];
    targetEntity: string;
    allowedOrigins: string[];
    rateLimitPerMinute: number;
    requireSignature: boolean;
  }): Promise<{ key: ApiKey; plaintext: string }> {
    if (actingRole !== 'admin') fail(403, 'Only an admin can create an API key');
    resolveEntity(input.targetEntity);

    if (!input.label.trim()) fail(400, 'Give the key a label so it can be identified later');

    // A browser-facing key with no origin allowlist is open to the internet.
    if (input.kind === 'publishable' && input.allowedOrigins.length === 0) {
      fail(400, 'A publishable key must list at least one allowed origin');
    }
    for (const origin of input.allowedOrigins) {
      if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin)) {
        fail(400, `"${origin}" is not a valid https origin (no path, no trailing slash)`);
      }
    }

    const prefix = input.kind === 'publishable' ? 'pk_live_' : 'sk_live_';
    const body = Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
    const plaintext = prefix + body;

    const key: ApiKey = {
      id: `k${Date.now()}`,
      label: input.label.trim(),
      kind: input.kind,
      maskedKey: plaintext.slice(0, 12) + MASK_CHAR.repeat(12),
      targetEntity: input.targetEntity,
      allowedOrigins: input.allowedOrigins,
      rateLimitPerMinute: input.rateLimitPerMinute,
      requireSignature: input.kind === 'secret' ? input.requireSignature : false,
      createdAt: new Date().toISOString(),
      status: 'active',
    };

    apiKeys = [key, ...apiKeys];
    logAudit({
      action: 'create',
      entityKey: `integration:website-api`,
      summary: `Created ${input.kind} API key "${key.label}"`,
    });
    return delay({ key, plaintext });
  },

  revokeApiKey(id: string): Promise<ApiKey> {
    if (actingRole !== 'admin') fail(403, 'Only an admin can revoke an API key');
    const existing = apiKeys.find((k) => k.id === id);
    if (!existing) fail(404, 'Key not found');

    const updated: ApiKey = { ...existing, status: 'revoked' };
    apiKeys = apiKeys.map((k) => (k.id === id ? updated : k));
    logAudit({
      action: 'update',
      entityKey: 'integration:website-api',
      summary: `Revoked API key "${existing.label}"`,
    });
    return delay(updated);
  },

  listDeliveries(): Promise<Delivery[]> {
    if (actingRole !== 'admin' && actingRole !== 'manager') fail(403, 'Not permitted');
    return delay(deliveries);
  },

  /**
   * THE capture endpoint, as the client's website hits it.
   *
   * Modelled honestly, because the whole point of exposing this to a third
   * party is that we do not control the caller:
   *
   *   1. Key must exist and be active.
   *   2. Payload may only contain fields in publicForm.writableFields. Unknown
   *      fields are REJECTED with a message naming them - not dropped. Their
   *      developer needs to know, and silently swallowing utm_source is how a
   *      client believes data is being captured when it is not.
   *   3. Validation is the same validator every other write uses.
   *   4. source and status are set by us; owner_id comes from lead routing. A
   *      caller can never set them.
   *   5. Every attempt is logged, accepted or refused, with a reason.
   */
  captureLead(keyId: string, payload: Record<string, unknown>): Promise<Delivery> {
    const key = apiKeys.find((k) => k.id === keyId);
    if (!key) fail(404, 'Key not found');

    const record = (
      outcome: DeliveryOutcome,
      httpStatus: number,
      error?: string,
      recordId?: string,
    ): Delivery => {
      const entry: Delivery = {
        id: `d${++deliveryCounter}`,
        at: new Date().toISOString(),
        keyId: key.id,
        targetEntity: key.targetEntity,
        origin: key.kind === 'secret' ? 'server-to-server' : (key.allowedOrigins[0] ?? 'unknown'),
        ip: '103.21.244.18',
        outcome,
        httpStatus,
        payload,
        error,
        recordId,
      };
      deliveries = [entry, ...deliveries];
      return entry;
    };

    if (key.status === 'revoked') {
      return delay(record('rejected_auth', 401, 'This key has been revoked and is no longer accepted.'));
    }

    const config = resolveEntity(key.targetEntity);
    const writable = new Set(config.publicForm?.writableFields ?? []);

    const unknown = Object.keys(payload).filter((f) => !writable.has(f));
    if (unknown.length > 0) {
      const internal = unknown.filter((f) => f === 'status' || f === 'owner_id' || f === 'source');
      const detail = internal.length
        ? ` "${internal.join('", "')}" ${internal.length === 1 ? 'is' : 'are'} set by the CRM and can never be sent from outside.`
        : '';
      return delay(
        record(
          'rejected_unknown_field',
          400,
          `Fields not accepted by this key: ${unknown.join(', ')}.${detail}`,
        ),
      );
    }

    const errors = validate(
      { ...config, fields: config.fields.filter((f) => writable.has(f.name)) },
      payload,
    );
    if (Object.keys(errors).length > 0) {
      return delay(record('rejected_validation', 422, Object.values(errors).join(' ')));
    }

    const now = new Date().toISOString();
    const { data } = split(payload);
    const created: CrmRecord = {
      id: `r${Date.now()}`,
      entityKey: key.targetEntity,
      entityVersion: config.version,
      full_name: String(payload.full_name ?? ''),
      phone: String(payload.phone ?? ''),
      email: (payload.email as string) || undefined,
      source: 'web_form',
      status: config.pipeline.stages[0].value,
      owner_id: null,
      next_follow_up: null,
      data,
      created_at: now,
      updated_at: now,
    };

    records = [created, ...records];
    apiKeys = apiKeys.map((k) => (k.id === key.id ? { ...k, lastUsedAt: now } : k));
    logAudit({
      action: 'create',
      entityKey: key.targetEntity,
      recordId: created.id,
      summary: `Lead captured from website API via "${key.label}"`,
    });

    return delay(record('accepted', 201, undefined, created.id));
  },

  // --- native forms --------------------------------------------------------

  listForms(): Promise<FormDefinition[]> {
    return delay(forms);
  },

  getForm(id: string): Promise<FormDefinition> {
    const found = forms.find((f) => f.id === id);
    if (!found) fail(404, 'Form not found');
    return delay(found);
  },

  listTemplates(): Promise<FormTemplate[]> {
    return delay(formTemplates);
  },

  /**
   * Which entity fields this form may include, and why any are blocked.
   *
   * A form can only offer fields the entity config marks publicly writable.
   * That is what stops a form writing status, owner_id or any internal field -
   * the same rule the submission endpoint enforces, surfaced in the builder so
   * the restriction is visible rather than mysterious.
   */
  availableFormFields(entityKey: string): Promise<AvailableFormField[]> {
    const config = resolveEntity(entityKey);
    const writable = new Set(config.publicForm?.writableFields ?? []);

    return delay(
      config.fields.map((field: FieldConfig) => ({
        name: field.name,
        label: field.label,
        type: field.type,
        requiredByConfig: Boolean(field.required),
        blockedReason: writable.has(field.name)
          ? undefined
          : field.name === 'status' || field.name === 'owner_id'
            ? 'Set by the server on submission - a public form must never write this'
            : 'Not listed in publicForm.writableFields for this entity',
      })),
    );
  },

  saveForm(form: FormDefinition): Promise<FormDefinition> {
    if (actingRole !== 'admin' && actingRole !== 'manager') {
      fail(403, 'Only an admin or manager can edit forms');
    }
    const config = resolveEntity(form.targetEntity);
    const writable = new Set(config.publicForm?.writableFields ?? []);

    if (form.fields.length === 0) fail(400, 'A form needs at least one field');

    for (const field of form.fields) {
      if (!writable.has(field.entityField)) {
        fail(400, `"${field.entityField}" is not writable by a public form on ${config.key}`);
      }
    }

    // A form may tighten required, never loosen what the config demands.
    for (const configField of config.fields) {
      if (!configField.required || !writable.has(configField.name)) continue;
      const onForm = form.fields.find((f) => f.entityField === configField.name);
      if (!onForm) {
        fail(
          400,
          `${configField.label} is required by ${config.key} and cannot be left off this form`,
        );
      }
    }

    if (!/^[a-z0-9-]+$/.test(form.slug)) {
      fail(400, 'Slug may contain only lowercase letters, numbers and hyphens');
    }
    const clash = forms.find((f) => f.slug === form.slug && f.id !== form.id);
    if (clash) fail(400, `Slug "${form.slug}" is already used by "${clash.name}"`);

    const now = new Date().toISOString();
    const isNew = !forms.some((f) => f.id === form.id);
    const saved: FormDefinition = { ...form, updatedAt: now };

    forms = isNew ? [saved, ...forms] : forms.map((f) => (f.id === form.id ? saved : f));
    logAudit({
      action: isNew ? 'create' : 'update',
      entityKey: form.targetEntity,
      summary: `${isNew ? 'Created' : 'Updated'} form "${form.name}"`,
    });
    return delay(saved);
  },

  deleteForm(id: string): Promise<void> {
    if (actingRole !== 'admin') fail(403, 'Only an admin can delete a form');
    const existing = forms.find((f) => f.id === id);
    if (!existing) fail(404, 'Form not found');
    forms = forms.filter((f) => f.id !== id);
    logAudit({
      action: 'delete',
      entityKey: existing.targetEntity,
      summary: `Deleted form "${existing.name}"`,
    });
    return delay(undefined);
  },

  sourceReport(entityKey: string): Promise<{ source: string; count: number }[]> {
    const config = resolveEntity(entityKey);
    const rows = applyScope(
      config,
      records.filter((r) => r.entityKey === entityKey),
    );
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.source, (counts.get(row.source) ?? 0) + 1);
    return delay(
      [...counts.entries()]
        .map(([source, count]) => ({ source, count }))
        .sort((a, b) => b.count - a.count),
    );
  },
};

/**
 * Every mock method, made async-safe.
 *
 * The methods above call fail() - a plain `throw` - before they return a
 * promise. A synchronous throw escapes `.then().catch()` entirely, so any page
 * that asked the mock about something it did not know crashed outright. That
 * is exactly what took the Reports page down once the entity list started
 * coming from the real API, which knows about `campaign` and the mock does not.
 *
 * Wrapped here, once, so a throw always becomes a rejected promise and lands in
 * the caller's .catch() like a real HTTP failure would.
 */
function asyncSafe<T extends object>(impl: T): T {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(impl)) {
    safe[key] =
      typeof value === 'function'
        ? (...args: unknown[]) => {
            try {
              return (value as (...a: unknown[]) => unknown).apply(impl, args);
            } catch (err) {
              return Promise.reject(err);
            }
          }
        : value;
  }
  return safe as T;
}

export const mockServer = asyncSafe(mockServerImpl);

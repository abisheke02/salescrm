/**
 * types/ - Shared TypeScript types.
 *
 * These mirror the backend contract exactly. When a field is added to a YAML
 * entity config, it is added to FieldConfig here in the same change. A drifting
 * type here means the frontend renders against a schema the server does not
 * actually send.
 *
 * Worth doing once the shapes settle: generate these from the backend rather
 * than maintaining two copies by hand.
 */

export * from './integrations';
export * from './broadcasts';
export * from './importExport';

export type FieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'date'
  | 'select'
  | 'boolean'
  | 'phone'
  | 'email'
  | 'user';

export interface FieldValidation {
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  pattern?: string;
}

export interface FieldConfig {
  name: string;
  label: string;
  type: FieldType;
  required?: boolean;
  /** Included in free-text search. */
  searchable?: boolean;
  /** Server-computed via formulaEngine. Never accepted from a payload. */
  calculated?: boolean;
  formula?: string;
  /** Applied by the server for the acting role; the UI reflects it. */
  permission?: FieldPermission;
  default?: unknown;
  options?: string[];
  validation?: FieldValidation;
  showInList?: boolean;
  pipelineStage?: boolean;
  whatsappIdentity?: boolean;
  /** Cross-field rule: this field must be >= the named field. */
  mustBeGreaterThanOrEqual?: string;
}

export interface PipelineStage {
  value: string;
  label: string;
  color: StageColor;
  terminal?: boolean;
}

export type StageColor =
  | 'slate'
  | 'blue'
  | 'indigo'
  | 'violet'
  | 'amber'
  | 'green'
  | 'red';

/**
 * Stage transition rules. When `enforce` is true a status change is only
 * allowed if the target is in the current stage's `allowedNext`.
 *
 * A stage with an empty `allowedNext` is terminal.
 */
export interface TransitionConfig {
  enforce: boolean;
  rules: Record<string, { allowedNext: string[] }>;
}

export interface PipelineConfig {
  field: string;
  stages: PipelineStage[];
  transitions?: TransitionConfig;
}

export interface PublicFormConfig {
  enabled: boolean;
  writableFields: string[];
  onSubmit: {
    setSource?: string;
    setStatus?: string;
    route?: boolean;
    rateLimitPerMinute?: number;
  };
}

export type PermissionScope = 'all' | 'team' | 'own';

/** hidden = stripped from the response. readonly = returned, rejected on write. */
export type FieldPermission = 'hidden' | 'readonly';

/** One row-level filter clause. `current_user` is resolved server-side. */
export interface RowFilter {
  field: string;
  operator: string;
  value: string;
}

export interface PermissionConfig {
  create: string[];
  read: string[];
  update: string[];
  delete: string[];
  scope?: Record<string, PermissionScope>;
  /** Row-level scoping per role, as generic filter clauses. */
  filters?: Record<string, RowFilter[]>;
  /** Field-level visibility per role. */
  fieldPermissions?: Record<string, Record<string, FieldPermission>>;
}

export interface WhatsAppHook {
  template: string;
  variables: string[];
}

export interface WhatsAppConfig {
  onCreate?: WhatsAppHook;
  onStageChange?: Record<string, WhatsAppHook>;
}

export interface FollowUp {
  id: string;
  entityKey: string;
  entityLabel: string;
  full_name: string;
  phone: string;
  status: string;
  owner_id: string | null;
  /** YYYY-MM-DD */
  next_follow_up: string;
}

/** A user as the administrator sees them. Never carries any password material. */
export interface ManagedUser {
  id: string;
  email: string;
  name: string;
  role: string;
  active: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface DashboardCounts {
  total: number;
  open: number;
  won: number;
  lost: number;
  newThisWeek: number;
  overdue: number;
  dueToday: number;
}

export interface DashboardData {
  totals: DashboardCounts;
  entities: (DashboardCounts & { key: string; label: string })[];
}

/** One sidebar link, already filtered for the signed-in role by the server. */
export interface NavLink {
  label: string;
  path: string;
  /** Customer-facing page outside the CRM shell: open in a new tab. */
  external?: boolean;
}

export interface NavGroup {
  label: string;
  links: NavLink[];
}

export interface EntityConfig {
  key: string;
  version: number;
  label: string;
  labelPlural: string;
  icon?: string;
  description?: string;
  /** Resolved server-side before the config reaches the client. */
  extends?: string;
  fields: FieldConfig[];
  pipeline: PipelineConfig;
  publicForm?: PublicFormConfig;
  permissions: PermissionConfig;
  whatsapp?: WhatsAppConfig;
  /** Optional extra views. A calendar needs a date field to place records by. */
  views?: { calendar?: { dateField: string; timeField?: string } };
}

/** The reduced schema served to unauthenticated public forms. */
export interface PublicEntitySchema {
  key: string;
  label: string;
  fields: FieldConfig[];
  rateLimitPerMinute: number;
}

export type RecordPayload = Record<string, unknown>;

export interface CrmRecord {
  id: string;
  entityKey: string;
  entityVersion: number;
  full_name: string;
  phone: string;
  email?: string;
  source: string;
  status: string;
  owner_id?: string | null;
  next_follow_up?: string | null;
  data: RecordPayload;
  created_at: string;
  updated_at: string;
}

export interface ListQuery {
  search?: string;
  status?: string;
  source?: string;
  owner_id?: string;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
  /** Only records whose date field falls in [from, to] (yyyy-mm-dd). Used by the calendar. */
  dateField?: string;
  from?: string;
  to?: string;
}

export interface Paginated<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface User {
  id: string;
  name: string;
  role: Role;
  active: boolean;
}

export type Role = 'admin' | 'manager' | 'agent' | 'viewer';

export interface ApiError {
  status: number;
  message: string;
  /** Field-level errors keyed by field name, for form display. */
  fields?: Record<string, string>;
}

export interface AuditEntry {
  id: string;
  at: string;
  actor: string;
  action: 'create' | 'update' | 'delete' | 'login' | 'stage_change';
  entityKey: string;
  recordId?: string;
  summary: string;
}

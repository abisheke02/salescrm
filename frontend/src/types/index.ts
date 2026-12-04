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
  | 'user'
  | 'lookup'
  | 'currency';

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
  /** For lookup fields: the entity whose records this field links to. */
  lookupEntity?: string;
  lookupDisplayField?: string;
  /** Linked dropdown: allowed options depend on another select's value. */
  optionsBy?: { field: string; options: Record<string, string[]> };
  /** Offered as a list filter and as a breakdown in Reports. */
  filterable?: boolean;
  /** Filled by the server when left empty on create, e.g. INV-2026-0001. */
  autoNumber?: { prefix: string };
  /** A checkbox drawn beside another field, e.g. "18% GST" beside the GST amount. */
  besideField?: string;
  /**
   * Required only while another field holds one of these values, e.g. a
   * follow-up date while the enquiry is open, a reason once it is lost.
   */
  requiredWhen?: { field: string; in: string[] };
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
  /** Accepted only through a website API key, never on the hosted form. */
  apiFields?: string[];
  /** false = API-only, no hosted form page. */
  hosted?: boolean;
  onSubmit: {
    setSource?: string;
    paidSource?: string;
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
  /** Present when records can be converted (lead → account + contact + deal). */
  convert?: { label?: string; fromStatus?: string[]; setStatus: string };
  notes?: { enabled: boolean; autoStatus?: unknown };
  /** Stat cards; the numbers come from GET /:entity/reports/kpis. */
  kpis?: { label: string }[];
  /** Charts under the stat cards on the list page. */
  charts?: ChartConfig[];
}

/** One list chart: see backend config/types.ts ChartConfig. */
export interface ChartConfig {
  kind?: 'share' | 'stageValue' | 'upcoming' | 'monthly' | 'valueBy' | 'compare';
  compareField?: string;
  status?: string[];
  field: string;
  title: string;
  stage?: 'lost';
  dateField?: string;
  months?: number;
  groupBy?: string;
  limit?: number;
}

/** One bar of a stageValue / upcoming chart. key: a stage, yyyy-mm, or "past". */
export interface SeriesPoint {
  key: string;
  label: string;
  value: number;
  /** compare charts: the second field (e.g. collected). */
  value2?: number;
  count: number;
}

/** GET /dashboard/charts - each chart present only when configured and readable. */
export interface DashboardCharts {
  funnel?: { title: string; steps: { label: string; entity: string; value: number }[] };
  trend?: { title: string; entity: string; months: { month: string; value: number; count: number }[] };
  ageing?: { title: string; entity: string; buckets: { label: string; amount: number; count: number }[] };
}

/** One stat card, worked out by the server. */
export interface KpiValue {
  label: string;
  value: number;
  format: 'number' | 'currency' | 'percent';
  hint?: string;
  icon?: string;
  tone?: string;
  /** Six weekly values, oldest first, the last ending today. */
  spark?: number[];
  /** Position in the entity's kpis: its records open with `?kpi=<index>`. */
  index?: number;
}

/** A linked record's name, resolved by the server for each lookup field. */
export interface LinkRef {
  id: string;
  entity: string;
  name: string;
}

export type NoteKind = 'call' | 'meeting' | 'email' | 'note';

export interface Note {
  id: string;
  kind: NoteKind;
  done_on: string;
  body: string;
  next_follow_up: string | null;
  author_name: string;
  created_at: string;
}

/** Records of another entity that link to this one (an account's contacts). */
export interface RelatedGroup {
  entity: string;
  label: string;
  field: string;
  fieldLabel: string;
  total: number;
  rows: CrmRecord[];
}

export interface ConvertResult {
  created: { entity: string; label: string; id: string; name: string }[];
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
  /** Lookup field name → the linked record's name. Missing if the user cannot see it. */
  links?: Record<string, LinkRef>;
}

export interface ListQuery {
  search?: string;
  status?: string;
  /** Tabs above a list: open, won (e.g. Converted) or lost. */
  stageGroup?: 'open' | 'won' | 'lost';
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
  /** Lookup filters: `{account: id}` lists the records linked to that account. */
  links?: Record<string, string>;
  /** Dropdown filters on `filterable` fields: `{offering: 'Billing CRM'}`. */
  fields?: Record<string, string>;
  /** The records stat card `kpis[kpi]` counts (a click on a card). */
  kpi?: number;
}

/** Open / won / lost for one option of a dropdown (one product, one industry). */
export interface BreakdownRow {
  value: string;
  total: number;
  open: number;
  won: number;
  lost: number;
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
  action: string;
  entityKey: string;
  recordId?: string;
  summary: string;
}

/** GET /api/admin/capture/connections: what came in from where, and the HQ link. */
export interface SourceStat {
  source: 'website' | 'google' | 'meta' | 'test';
  targetEntity: string;
  accepted: number;
  repeats: number;
  refused: number;
  lastAcceptedAt: string | null;
  lastRefusal: { at: string; error: string } | null;
}

export interface Connections {
  sources: SourceStat[];
  hq: {
    enabled: boolean;
    sent: number;
    waiting: number;
    failed: number;
    lastSentAt?: string;
    problems: { recordId: string; dealName: string; error: string; nextTryAt: string | null }[];
  };
  meta: { appSecret: boolean; verifyToken: boolean; pageToken: boolean; captureKey: boolean };
}

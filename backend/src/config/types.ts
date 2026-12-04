/**
 * config/types.ts - The shape of a loaded entity config.
 *
 * Mirrors the YAML in config/entities/*.yaml and the frontend's types/index.ts.
 * When a field is added to the YAML it is added here in the same change.
 */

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

export type FieldPermission = 'hidden' | 'readonly';

export interface FieldConfig {
  name: string;
  label: string;
  type: FieldType;
  required?: boolean;
  default?: unknown;
  options?: string[];
  validation?: FieldValidation;
  showInList?: boolean;
  searchable?: boolean;
  pipelineStage?: boolean;
  whatsappIdentity?: boolean;
  calculated?: boolean;
  formula?: string;
  mustBeGreaterThanOrEqual?: string;
  lookupEntity?: string;
  lookupDisplayField?: string;
  /** Set per-request by RBAC for the acting role. Not authored in YAML. */
  permission?: FieldPermission;
  /**
   * Linked dropdown: which of `options` are allowed depends on another select's
   * value. `{ field: offering_type, options: { product: [...], service: [...] } }`.
   * `options` must still list every value (the union).
   */
  optionsBy?: { field: string; options: Record<string, string[]> };
  /** Offered as a filter on the list page and as a breakdown in Reports. */
  filterable?: boolean;
  /**
   * Required only while another field holds one of these values, e.g. a
   * follow-up date while the enquiry is open, a reason once it is lost.
   */
  requiredWhen?: { field: string; in: string[] };
  /**
   * Filled by the server when left empty on create: `{ prefix: "INV-" }` gives
   * INV-2026-0001, INV-2026-0002... counting per calendar year.
   */
  autoNumber?: { prefix: string };
  /**
   * A boolean drawn as a small checkbox beside another field in the form,
   * e.g. "18% GST" beside the GST amount it switches on.
   */
  besideField?: string;
}

export interface PipelineStage {
  value: string;
  label: string;
  color: string;
  terminal?: boolean;
}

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
  /**
   * Extra fields accepted only through a website API key (api/leadCapture.ts),
   * never on the hosted form: campaign tags, which form on the site, etc.
   */
  apiFields?: string[];
  /** false = no hosted form page; submissions only through a website API key. Default true. */
  hosted?: boolean;
  onSubmit: {
    setSource?: string;
    /**
     * Channel used instead of setSource when the submission came from an ad:
     * an `ad_click` value, or a paid `utm_medium` (cpc, ppc, paid, paid_social, display).
     */
    paidSource?: string;
    setStatus?: string;
    route?: boolean;
    rateLimitPerMinute?: number;
    setFields?: Record<string, string>;
    successMessage?: string;
    notifyOnSubmit?: string[];
  };
}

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
  filters?: Record<string, RowFilter[]>;
  fieldPermissions?: Record<string, Record<string, FieldPermission>>;
}

/**
 * How one record's values become another record's values, used by convert and
 * by stage hooks. Each entry is `targetField: source`, where source is:
 *   - a field name on the source record   e.g. `full_name: company`
 *   - `=literal`, a fixed value            e.g. `type: =prospect`
 *   - `@self`, the source record's id      (stage hooks)
 *   - `@today`, today's date (yyyy-mm-dd)
 *   - `a|b`, the first of these source fields that has a value
 *   - `@alias`, the id of a record created earlier in the same convert
 */
export type FieldMap = Record<string, string>;

export interface ConvertTarget {
  entity: string;
  /** Name later targets use to link to this one with `@alias`. */
  as: string;
  map: FieldMap;
  /** Skip this target when this source field is empty (e.g. no contact name). */
  skipIfEmpty?: string;
}

/** A lead → account + contact + opportunity style conversion. */
export interface ConvertConfig {
  label?: string;
  /** Stages a record may be converted from. Omitted = any non-terminal stage. */
  fromStatus?: string[];
  /** Stage the source record moves to once converted. */
  setStatus: string;
  targets: ConvertTarget[];
}

/** Create a record automatically when this entity reaches a stage. */
export interface StageHook {
  create: {
    entity: string;
    map: FieldMap;
    /** Target field holding `@self`; makes the hook run once per source record. */
    linkField: string;
  };
}

/** Calls, meetings, emails and notes logged against a record. */
export interface NotesConfig {
  enabled: boolean;
  /** Move the record from one stage to another when a contact attempt is logged. */
  autoStatus?: { from: string; to: string; kinds: string[] };
}

/**
 * One stat card: a count, a sum or a rate over this entity's records, in the
 * user's row scope. Every part is optional and they combine with AND.
 *
 *   - { label: New this month, icon: user-plus, tone: blue, period: this_month }
 *   - { label: Order value (FY), measure: sum, field: value, period: this_fy, periodField: order_date }
 *   - { label: Overdue, stage: open, overdue: due_date, tone: red }
 */
export interface KpiConfig {
  label: string;
  /** count (default), sum of a currency/number field, or rate = won / all, in %. */
  measure?: 'count' | 'sum' | 'rate';
  field?: string;
  /** open = not in a closed stage; won / lost = closed green / red stages. */
  stage?: 'open' | 'won' | 'lost';
  /** Only these stages. */
  status?: string[];
  period?: 'today' | 'last_7_days' | 'this_month' | 'this_fy';
  /** Date field the period applies to; created_at when left out. */
  periodField?: string;
  /** Open records whose next follow-up is today or earlier. */
  followUpDue?: boolean;
  /** Open records whose date field is before today, e.g. an invoice's due date. */
  overdue?: string;
  /** Small text under the number. */
  hint?: string;
  /** Draw six weekly values (same filters, no period) as a mini chart on the card. */
  spark?: boolean;
  icon?: string;
  tone?: 'blue' | 'amber' | 'green' | 'violet' | 'teal' | 'red' | 'slate';
}

export interface EntityConfig {
  key: string;
  version: number;
  label: string;
  labelPlural: string;
  icon?: string;
  description?: string;
  /** false keeps the entity out of the lead Dashboard and Follow-ups (not a lead). */
  dashboard?: boolean;
  extends?: string;
  fields: FieldConfig[];
  pipeline: PipelineConfig;
  publicForm?: PublicFormConfig;
  permissions: PermissionConfig;
  whatsapp?: unknown;
  views?: unknown;
  convert?: ConvertConfig;
  onStage?: Record<string, StageHook>;
  notes?: NotesConfig;
  /** Stat cards at the top of the list page and in the dashboard. */
  kpis?: KpiConfig[];
  /** Charts under the stat cards on the list page. */
  charts?: ChartConfig[];
}

/**
 * One chart under a list's stat cards.
 * - `share` (default): a filterable dropdown's options as ranked bars, with each
 *   option's count, share and won %. `stage: lost` counts lost records only
 *   (e.g. lost reasons).
 * - `stageValue`: a money field summed per open pipeline stage, in pipeline order.
 * - `upcoming`: a money field on open records summed per month of `dateField`,
 *   this month and the next `months - 1`, plus the ones already past that date.
 * - `monthly`: a money field on open records summed per month of `dateField`,
 *   the last `months` months up to this one.
 * - `valueBy`: a money field on open records summed per `groupBy` (a dropdown or
 *   a lookup, e.g. product or account), largest first, top `limit`.
 * - `compare`: two money fields side by side per month of `dateField` (billed vs
 *   collected), the last `months` months.
 * `status` (any kind but share / stageValue) counts records in those stages
 * instead of the open ones.
 */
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

export interface BundleMetadata {
  template_name: string;
  template_version: string;
  engine_version: string;
  description?: string;
  /**
   * Entity types this deployment does not use. They stay loaded (templates for
   * other clients, and their old records stay readable) but drop out of the
   * sidebar, dashboard, follow-ups and entity list. Visionnex sells to many
   * industries through ONE enquiry form, so the gym/restaurant/property lead
   * types are hidden there.
   */
  hiddenEntities?: string[];
}

/** Raised for any config problem. Always fatal at boot - never a warning. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export type NavigationItemConfig =
  | { type: 'entities'; only?: string[]; except?: string[] }
  | { type: 'publicForms' }
  | { type: 'link'; label: string; path: string; roles: string[] };

export interface NavigationGroupConfig {
  label: string;
  items: NavigationItemConfig[];
}

/** dashboard.yaml: the charts on the dashboard. Every part is optional. */
export interface DashboardChartsConfig {
  /** Each step is a stat-card count on some entity; shown largest-first as a funnel. */
  funnel?: { title: string; steps: (KpiConfig & { entity: string })[] };
  /** A money field summed per month. */
  trend?: { title: string; entity: string; field: string; dateField: string; status?: string[]; months?: number };
  /** Money still owed, by days past its due date. */
  ageing?: { title: string; entity: string; amountField: string; dueField: string; status?: string[] };
}

export interface NavigationConfig {
  groups: NavigationGroupConfig[];
}

/** One resolved sidebar link, as sent to the client. */
export interface NavLink {
  label: string;
  path: string;
  /** Opens in a new tab: customer-facing pages live outside the CRM shell. */
  external?: boolean;
}

export interface NavGroup {
  label: string;
  links: NavLink[];
}

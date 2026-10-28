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
  onSubmit: {
    setSource?: string;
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
}

export interface BundleMetadata {
  template_name: string;
  template_version: string;
  engine_version: string;
  description?: string;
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

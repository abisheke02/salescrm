/**
 * config/index.ts - Entity config loader, validator and registry.
 *
 * Loads every YAML in config/entities/, validates it, resolves `extends`, and
 * exposes an immutable registry. Everything config-driven reads from here.
 *
 * FAIL FAST AND LOUDLY. An invalid config throws at boot rather than producing
 * a half-working server. A malformed entity that loads "mostly fine" is how a
 * client's form silently stops accepting a field.
 *
 * THIS IS THE SECURITY BOUNDARY. Any caller-supplied entity name is resolved
 * through `getEntity()` and rejected if unknown, before it can reach a query
 * (SECURITY.md 4.4). Entity names are never interpolated into SQL.
 */

import { compileFormula } from '../services/formulaEngine.js';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import {
  ConfigError,
  type BundleMetadata,
  type EntityConfig,
  type FieldConfig,
  type FieldMap,
  type NavigationConfig,
  DashboardChartsConfig,
} from './types.js';

const KNOWN_FIELD_TYPES = new Set([
  'text',
  'textarea',
  'number',
  'date',
  'select',
  'boolean',
  'phone',
  'email',
  'user',
  'lookup',
  'currency',
]);

/** Column names owned by the records table. A config may not redefine them. */
const RESERVED_FIELD_NAMES = new Set([
  'id',
  'entity_key',
  'entity_version',
  'created_at',
  'updated_at',
  'created_by',
  'updated_by',
  'deleted_at',
]);

export interface Registry {
  entities: Map<string, EntityConfig>;
  metadata?: BundleMetadata;
  navigation?: NavigationConfig;
  dashboard?: DashboardChartsConfig;
}

let registry: Registry = { entities: new Map() };

// --- validation ------------------------------------------------------------

function validateField(entityKey: string, field: FieldConfig): void {
  const where = `${entityKey}.${field.name}`;

  if (!field.name) throw new ConfigError(`${entityKey}: a field is missing "name"`);
  if (!field.label) throw new ConfigError(`${where}: missing "label"`);
  if (!KNOWN_FIELD_TYPES.has(field.type)) {
    throw new ConfigError(`${where}: unknown field type "${field.type}"`);
  }
  if (RESERVED_FIELD_NAMES.has(field.name)) {
    throw new ConfigError(`${where}: "${field.name}" is a reserved column name`);
  }
  if (field.type === 'select' && (!field.options || field.options.length === 0)) {
    throw new ConfigError(`${where}: a select field needs "options"`);
  }
  if (field.type === 'lookup' && !field.lookupEntity) {
    throw new ConfigError(`${where}: a lookup field needs "lookupEntity"`);
  }
  if (field.calculated && !field.formula) {
    throw new ConfigError(`${where}: a calculated field needs "formula"`);
  }
  if (field.formula) {
    // A formula that does not parse would fail on every save; refuse it at boot.
    try {
      compileFormula(field.formula);
    } catch (err) {
      throw new ConfigError(`${where}: formula does not parse (${(err as Error).message})`);
    }
  }
  if (field.autoNumber) {
    if (field.type !== 'text') throw new ConfigError(`${where}: autoNumber needs a text field`);
    if (!/^[A-Za-z0-9/_-]{1,12}$/.test(field.autoNumber.prefix ?? '')) {
      throw new ConfigError(`${where}: autoNumber.prefix must be 1-12 letters, digits, / _ or -`);
    }
  }
  if (field.validation?.pattern) {
    try {
      new RegExp(field.validation.pattern);
    } catch {
      throw new ConfigError(`${where}: validation.pattern is not a valid regular expression`);
    }
  }
}

/**
 * Cross-references that only make sense once every entity is loaded.
 * Catching these at boot is the difference between a clear error now and an
 * empty screen three weeks from now.
 */
function validateEntity(config: EntityConfig, all: Map<string, EntityConfig>): void {
  const key = config.key;
  const names = new Set<string>();

  for (const field of config.fields) {
    if (names.has(field.name)) {
      throw new ConfigError(`${key}: duplicate field "${field.name}"`);
    }
    names.add(field.name);
    validateField(key, field);

    if (field.type === 'lookup' && !all.has(field.lookupEntity!)) {
      throw new ConfigError(
        `${key}.${field.name}: lookupEntity "${field.lookupEntity}" is not a loaded entity`,
      );
    }
    if (field.mustBeGreaterThanOrEqual && !names.has(field.mustBeGreaterThanOrEqual)) {
      const declaredLater = config.fields.some(
        (f) => f.name === field.mustBeGreaterThanOrEqual,
      );
      if (!declaredLater) {
        throw new ConfigError(
          `${key}.${field.name}: mustBeGreaterThanOrEqual names unknown field "${field.mustBeGreaterThanOrEqual}"`,
        );
      }
    }
  }

  for (const field of config.fields) {
    if (!field.besideField) continue;
    const where = `${key}.${field.name}.besideField`;
    if (field.type !== 'boolean') throw new ConfigError(`${where}: only a checkbox can sit beside another field`);
    if (!names.has(field.besideField) || field.besideField === field.name) {
      throw new ConfigError(`${where}: "${field.besideField}" is not another field of ${key}`);
    }
  }

  // Linked dropdowns: the parent must be a select on this entity, and every
  // allowed value must be one of the field's own options.
  for (const field of config.fields) {
    const when = field.requiredWhen;
    if (!when) continue;
    const where = `${key}.${field.name}.requiredWhen`;
    const trigger = config.fields.find((f) => f.name === when.field);
    if (!trigger) throw new ConfigError(`${where}: "${when.field}" is not a field of ${key}`);
    if (!Array.isArray(when.in) || when.in.length === 0) {
      throw new ConfigError(`${where}: "in" must list at least one value`);
    }
    if (field.required) throw new ConfigError(`${where}: the field is already always required`);
    for (const v of when.in) {
      if (trigger.options && !trigger.options.includes(v)) {
        throw new ConfigError(`${where}: "${v}" is not an option of ${when.field}`);
      }
    }
  }

  for (const field of config.fields) {
    const by = field.optionsBy;
    if (!by) continue;
    const where = `${key}.${field.name}.optionsBy`;
    const parent = config.fields.find((f) => f.name === by.field);
    if (field.type !== 'select') throw new ConfigError(`${where}: only a select can depend on another field`);
    if (!parent || parent.type !== 'select') {
      throw new ConfigError(`${where}: "${by.field}" must be a select on ${key}`);
    }
    for (const [parentValue, values] of Object.entries(by.options ?? {})) {
      if (!parent.options?.includes(parentValue)) {
        throw new ConfigError(`${where}: "${parentValue}" is not an option of ${by.field}`);
      }
      for (const v of values) {
        if (!field.options?.includes(v)) {
          throw new ConfigError(`${where}: "${v}" is not in ${field.name}.options`);
        }
      }
    }
  }

  // Pipeline
  if (!config.pipeline) throw new ConfigError(`${key}: missing "pipeline"`);
  const stageField = config.fields.find((f) => f.name === config.pipeline.field);
  if (!stageField) {
    throw new ConfigError(
      `${key}: pipeline.field "${config.pipeline.field}" is not a field on this entity`,
    );
  }
  if (stageField.type !== 'select') {
    throw new ConfigError(`${key}: pipeline.field "${stageField.name}" must be a select`);
  }

  const stageValues = new Set(config.pipeline.stages.map((s) => s.value));
  if (stageValues.size !== config.pipeline.stages.length) {
    throw new ConfigError(`${key}: duplicate pipeline stage value`);
  }
  for (const option of stageField.options ?? []) {
    if (!stageValues.has(option)) {
      throw new ConfigError(
        `${key}: "${option}" is an option of ${stageField.name} but has no pipeline stage`,
      );
    }
  }

  // Transitions must only reference declared stages.
  const transitions = config.pipeline.transitions;
  if (transitions?.enforce) {
    for (const [from, rule] of Object.entries(transitions.rules)) {
      if (!stageValues.has(from)) {
        throw new ConfigError(`${key}: transition rule for unknown stage "${from}"`);
      }
      for (const to of rule.allowedNext) {
        if (!stageValues.has(to)) {
          throw new ConfigError(
            `${key}: transition ${from} -> "${to}" names a stage that does not exist`,
          );
        }
      }
    }
  }

  // A calendar view places records by a real date field.
  const calendar = (config.views as { calendar?: { dateField?: string; timeField?: string } } | undefined)
    ?.calendar;
  if (calendar) {
    const dateField = config.fields.find((f) => f.name === calendar.dateField);
    if (!dateField || dateField.type !== 'date') {
      throw new ConfigError(
        `${key}: views.calendar.dateField "${calendar.dateField}" must be a date field on this entity`,
      );
    }
    if (calendar.timeField && !names.has(calendar.timeField)) {
      throw new ConfigError(`${key}: views.calendar.timeField "${calendar.timeField}" is not a field`);
    }
  }

  // Public form may only expose fields that exist.
  for (const list of ['writableFields', 'apiFields'] as const) {
    for (const name of config.publicForm?.[list] ?? []) {
      if (!names.has(name)) {
        throw new ConfigError(`${key}: publicForm.${list} names unknown field "${name}"`);
      }
    }
  }
  const paid = config.publicForm?.onSubmit.paidSource;
  if (paid) {
    const sourceField = config.fields.find((f) => f.name === 'source');
    if (!(sourceField?.options ?? []).includes(paid)) {
      throw new ConfigError(`${key}: publicForm.onSubmit.paidSource "${paid}" is not a source option`);
    }
  }

  // Permissions reference fields that exist.
  for (const [role, perms] of Object.entries(config.permissions.fieldPermissions ?? {})) {
    for (const name of Object.keys(perms)) {
      if (!names.has(name)) {
        throw new ConfigError(
          `${key}: fieldPermissions.${role} names unknown field "${name}"`,
        );
      }
    }
  }
  for (const [role, filters] of Object.entries(config.permissions.filters ?? {})) {
    for (const filter of filters) {
      if (!names.has(filter.field)) {
        throw new ConfigError(
          `${key}: permissions.filters.${role} names unknown field "${filter.field}"`,
        );
      }
    }
  }

  validateAutomation(config, all, names, stageValues);

  for (const [i, chart] of (config.charts ?? []).entries()) {
    const where = `${key}.charts[${i}]`;
    const f = config.fields.find((x) => x.name === chart.field);
    if (!chart.title) throw new ConfigError(`${where}: needs a title`);
    const kind = chart.kind ?? 'share';
    if (kind === 'share') {
      if (!f || f.type !== 'select' || !f.filterable) {
        throw new ConfigError(`${where}: "${chart.field}" must be a filterable dropdown`);
      }
      if (chart.stage && chart.stage !== 'lost') throw new ConfigError(`${where}: stage can only be "lost"`);
    } else if (['stageValue', 'upcoming', 'monthly', 'valueBy', 'compare'].includes(kind)) {
      const money = (name?: string) => {
        const m = config.fields.find((x) => x.name === name);
        return Boolean(m && (m.type === 'currency' || m.type === 'number'));
      };
      if (!money(chart.field)) {
        throw new ConfigError(`${where}: "${chart.field}" must be a money or number field`);
      }
      if (kind === 'compare' && !money(chart.compareField)) {
        throw new ConfigError(`${where}: compareField must be a money or number field`);
      }
      if (chart.status) {
        const known = new Set(config.pipeline.stages.map((s) => s.value));
        if (kind === 'stageValue' || !chart.status.length || chart.status.some((v) => !known.has(v))) {
          throw new ConfigError(`${where}: status must list stages of this pipeline (not on stageValue)`);
        }
      }
      if (kind === 'upcoming' || kind === 'monthly' || kind === 'compare') {
        const d = config.fields.find((x) => x.name === chart.dateField);
        if (!d || d.type !== 'date') throw new ConfigError(`${where}: dateField must be a date field`);
        const most = kind === 'upcoming' ? 12 : 24;
        if (chart.months !== undefined && !(chart.months >= 2 && chart.months <= most)) {
          throw new ConfigError(`${where}: months must be 2 to ${most}`);
        }
      }
      if (kind === 'valueBy') {
        const g = config.fields.find((x) => x.name === chart.groupBy);
        if (!g || (g.type !== 'lookup' && !(g.type === 'select' && g.filterable))) {
          throw new ConfigError(`${where}: groupBy must be a lookup or a filterable dropdown`);
        }
        if (chart.limit !== undefined && !(chart.limit >= 3 && chart.limit <= 25)) {
          throw new ConfigError(`${where}: limit must be 3 to 25`);
        }
      }
    } else {
      throw new ConfigError(`${where}: unknown kind "${kind}"`);
    }
  }

  for (const [i, kpi] of (config.kpis ?? []).entries()) {
    const where = `${key}.kpis[${i}] (${kpi.label})`;
    if (!kpi.label) throw new ConfigError(`${where}: needs a label`);
    const fieldOf = (n: string) => config.fields.find((f) => f.name === n);
    if (kpi.measure === 'sum') {
      const f = kpi.field ? fieldOf(kpi.field) : undefined;
      if (!f || !['currency', 'number'].includes(f.type)) {
        throw new ConfigError(`${where}: a sum needs a currency or number field`);
      }
    }
    for (const s of kpi.status ?? []) {
      if (!stageValues.has(s)) throw new ConfigError(`${where}: "${s}" is not a stage`);
    }
    for (const d of [kpi.periodField, kpi.overdue]) {
      if (d === undefined || d === 'created_at') continue;
      if (fieldOf(d)?.type !== 'date') throw new ConfigError(`${where}: "${d}" is not a date field`);
    }
  }
}

/**
 * convert / onStage / notes reference other entities, fields and stages. A typo
 * there would otherwise surface as a half-created set of records at runtime.
 */
function validateAutomation(
  config: EntityConfig,
  all: Map<string, EntityConfig>,
  names: Set<string>,
  stageValues: Set<string>,
): void {
  const key = config.key;

  const checkMap = (where: string, target: EntityConfig, map: FieldMap, aliases: Set<string>) => {
    const targetNames = new Set(target.fields.map((f) => f.name));
    for (const [to, from] of Object.entries(map ?? {})) {
      if (!targetNames.has(to)) {
        throw new ConfigError(`${where}: "${to}" is not a field on ${target.key}`);
      }
      if (from.startsWith('=')) continue;
      if (from === '@self' || /^@today([+-]\d{1,3})?$/.test(from)) continue;
      if (from.startsWith('@')) {
        if (!aliases.has(from.slice(1))) {
          throw new ConfigError(`${where}: "${from}" names no earlier target`);
        }
        continue;
      }
      for (const part of from.split('|')) {
        if (!names.has(part)) {
          throw new ConfigError(`${where}: source field "${part}" is not a field on ${key}`);
        }
      }
    }
  };

  if (config.convert) {
    const c = config.convert;
    if (!stageValues.has(c.setStatus)) {
      throw new ConfigError(`${key}.convert.setStatus "${c.setStatus}" is not a stage`);
    }
    for (const s of c.fromStatus ?? []) {
      if (!stageValues.has(s)) throw new ConfigError(`${key}.convert.fromStatus "${s}" is not a stage`);
    }
    if (!Array.isArray(c.targets) || c.targets.length === 0) {
      throw new ConfigError(`${key}.convert needs at least one target`);
    }
    const aliases = new Set<string>();
    for (const t of c.targets) {
      const target = all.get(t.entity);
      if (!target) throw new ConfigError(`${key}.convert: target entity "${t.entity}" is not loaded`);
      if (!t.as) throw new ConfigError(`${key}.convert: a target needs "as"`);
      if (t.skipIfEmpty && !names.has(t.skipIfEmpty)) {
        throw new ConfigError(`${key}.convert.${t.as}.skipIfEmpty "${t.skipIfEmpty}" is not a field`);
      }
      checkMap(`${key}.convert.${t.as}`, target, t.map, aliases);
      aliases.add(t.as);
    }
  }

  for (const [stage, hook] of Object.entries(config.onStage ?? {})) {
    if (!stageValues.has(stage)) throw new ConfigError(`${key}.onStage: "${stage}" is not a stage`);
    const target = all.get(hook.create?.entity);
    if (!target) throw new ConfigError(`${key}.onStage.${stage}: target entity is not loaded`);
    checkMap(`${key}.onStage.${stage}`, target, hook.create.map, new Set());
    if (hook.create.map[hook.create.linkField] !== '@self') {
      throw new ConfigError(`${key}.onStage.${stage}: linkField "${hook.create.linkField}" must map to @self`);
    }
  }

  const auto = config.notes?.autoStatus;
  if (auto && (!stageValues.has(auto.from) || !stageValues.has(auto.to))) {
    throw new ConfigError(`${key}.notes.autoStatus names a stage that does not exist`);
  }
}

// --- inheritance -----------------------------------------------------------

/**
 * Resolves `extends`: parent fields first, child fields appended, a child field
 * of the same name overriding the parent's. The child's pipeline replaces the
 * parent's outright.
 */
export function resolveExtends(
  config: EntityConfig,
  raw: Map<string, EntityConfig>,
  seen = new Set<string>(),
): EntityConfig {
  if (!config.extends) return config;

  if (seen.has(config.key)) {
    throw new ConfigError(`${config.key}: circular "extends" chain`);
  }
  seen.add(config.key);

  const parent = raw.get(config.extends);
  if (!parent) {
    throw new ConfigError(
      `${config.key}: extends unknown entity "${config.extends}"`,
    );
  }

  const merged = [...resolveExtends(parent, raw, seen).fields];
  for (const field of config.fields) {
    const at = merged.findIndex((f) => f.name === field.name);
    if (at >= 0) merged[at] = { ...merged[at], ...field };
    else merged.push(field);
  }

  const resolvedParent = resolveExtends(parent, raw, new Set(seen));
  return {
    ...config,
    fields: merged,
    // A child that declares no publicForm/permissions inherits the parent's.
    publicForm: config.publicForm ?? resolvedParent.publicForm,
    permissions: config.permissions ?? resolvedParent.permissions,
    views: config.views ?? resolvedParent.views,
    // Logging calls suits every lead type. `convert` and `onStage` are NOT
    // inherited: a gym member is a person, not an account with a deal.
    notes: config.notes ?? resolvedParent.notes,
  };
}

// --- dashboard charts ----------------------------------------------------------

function validateDashboard(d: DashboardChartsConfig, all: Map<string, EntityConfig>): void {
  const entity = (where: string, key: string) => {
    const c = all.get(key);
    if (!c) throw new ConfigError(`dashboard.yaml ${where}: unknown entity "${key}"`);
    return c;
  };
  const fieldOf = (c: EntityConfig, where: string, name: string, types: string[]) => {
    const f = c.fields.find((x) => x.name === name);
    if (!f || !types.includes(f.type)) {
      throw new ConfigError(`dashboard.yaml ${where}: "${name}" is not a ${types.join('/')} field of ${c.key}`);
    }
  };
  const stages = (c: EntityConfig, where: string, list?: string[]) => {
    for (const s of list ?? []) {
      if (!c.pipeline.stages.some((x) => x.value === s)) {
        throw new ConfigError(`dashboard.yaml ${where}: "${s}" is not a stage of ${c.key}`);
      }
    }
  };
  for (const [i, step] of (d.funnel?.steps ?? []).entries()) {
    const where = `funnel.steps[${i}]`;
    const c = entity(where, step.entity);
    stages(c, where, step.status);
    if (step.periodField) fieldOf(c, where, step.periodField, ['date']);
  }
  if (d.trend) {
    const c = entity('trend', d.trend.entity);
    fieldOf(c, 'trend', d.trend.field, ['currency', 'number']);
    fieldOf(c, 'trend', d.trend.dateField, ['date']);
    stages(c, 'trend', d.trend.status);
  }
  if (d.ageing) {
    const c = entity('ageing', d.ageing.entity);
    fieldOf(c, 'ageing', d.ageing.amountField, ['currency', 'number']);
    fieldOf(c, 'ageing', d.ageing.dueField, ['date']);
    stages(c, 'ageing', d.ageing.status);
  }
}

// --- navigation ------------------------------------------------------------

const NAV_ITEM_TYPES = new Set(['entities', 'publicForms', 'link']);

/** Same fail-fast rule as entities: a typo here must not become a missing menu. */
export function validateNavigation(nav: NavigationConfig): void {
  if (!nav || !Array.isArray(nav.groups) || nav.groups.length === 0) {
    throw new ConfigError('navigation.yaml: needs a non-empty "groups" list');
  }
  for (const group of nav.groups) {
    if (!group.label) throw new ConfigError('navigation.yaml: a group is missing "label"');
    if (!Array.isArray(group.items) || group.items.length === 0) {
      throw new ConfigError(`navigation.yaml: group "${group.label}" has no items`);
    }
    for (const item of group.items) {
      if (!NAV_ITEM_TYPES.has(item.type)) {
        throw new ConfigError(
          `navigation.yaml: group "${group.label}" has an unknown item type "${item.type}"`,
        );
      }
      if (item.type === 'entities') {
        for (const list of [item.only, item.except]) {
          if (list !== undefined && !(Array.isArray(list) && list.every((k) => typeof k === 'string'))) {
            throw new ConfigError(
              `navigation.yaml: "only"/"except" in "${group.label}" must be lists of entity keys`,
            );
          }
        }
      }
      if (item.type !== 'link') continue;
      const where = `navigation.yaml: link "${item.label ?? '?'}" in "${group.label}"`;
      if (!item.label) throw new ConfigError(`${where} is missing "label"`);
      if (typeof item.path !== 'string' || !item.path.startsWith('/')) {
        throw new ConfigError(`${where} needs a "path" starting with "/"`);
      }
      if (!Array.isArray(item.roles) || item.roles.length === 0) {
        throw new ConfigError(`${where} needs a non-empty "roles" list`);
      }
    }
  }
}

// --- loading ---------------------------------------------------------------

export function loadConfig(configDir: string): Registry {
  const entitiesDir = join(configDir, 'entities');
  if (!existsSync(entitiesDir)) {
    throw new ConfigError(`No entities directory at ${entitiesDir}`);
  }

  const raw = new Map<string, EntityConfig>();

  for (const file of readdirSync(entitiesDir)) {
    if (!file.endsWith('.yaml') && !file.endsWith('.yml')) continue;

    const path = join(entitiesDir, file);
    let parsed: EntityConfig;
    try {
      parsed = parse(readFileSync(path, 'utf8')) as EntityConfig;
    } catch (err) {
      throw new ConfigError(`${file}: not valid YAML — ${(err as Error).message}`);
    }

    if (!parsed?.key) throw new ConfigError(`${file}: missing "key"`);
    if (typeof parsed.version !== 'number') {
      throw new ConfigError(`${file}: missing numeric "version"`);
    }
    if (raw.has(parsed.key)) {
      throw new ConfigError(`Duplicate entity key "${parsed.key}" (${file})`);
    }
    raw.set(parsed.key, parsed);
  }

  if (raw.size === 0) throw new ConfigError(`No entity configs found in ${entitiesDir}`);

  const resolved = new Map<string, EntityConfig>();
  for (const [key, config] of raw) {
    resolved.set(key, resolveExtends(config, raw));
  }
  for (const config of resolved.values()) {
    validateEntity(config, resolved);
  }

  // Bundle metadata, and the engine_version gate.
  let metadata: BundleMetadata | undefined;
  const metaPath = join(configDir, '_metadata.yaml');
  if (existsSync(metaPath)) {
    metadata = parse(readFileSync(metaPath, 'utf8')) as BundleMetadata;
    assertEngineSupported(metadata);
    for (const key of metadata.hiddenEntities ?? []) {
      if (!resolved.has(key)) {
        throw new ConfigError(`_metadata.yaml: hiddenEntities names unknown entity "${key}"`);
      }
    }
  }

  let navigation: NavigationConfig | undefined;
  const navPath = join(configDir, 'navigation.yaml');
  if (existsSync(navPath)) {
    try {
      navigation = parse(readFileSync(navPath, 'utf8')) as NavigationConfig;
    } catch (err) {
      throw new ConfigError(`navigation.yaml: not valid YAML - ${(err as Error).message}`);
    }
    validateNavigation(navigation);
    // An entity key that does not exist is a typo, and a typo here would hide a
    // menu item without any error. Catch it at boot.
    for (const group of navigation.groups) {
      for (const item of group.items) {
        if (item.type !== 'entities') continue;
        for (const key of [...(item.only ?? []), ...(item.except ?? [])]) {
          if (!resolved.has(key)) {
            throw new ConfigError(
              `navigation.yaml: group "${group.label}" names unknown entity "${key}"`,
            );
          }
        }
      }
    }
  }

  // dashboard.yaml: optional. Every entity and field it names must exist.
  let dashboard: DashboardChartsConfig | undefined;
  const dashPath = join(configDir, 'dashboard.yaml');
  if (existsSync(dashPath)) {
    try {
      dashboard = parse(readFileSync(dashPath, 'utf8')) as DashboardChartsConfig;
    } catch (err) {
      throw new ConfigError(`dashboard.yaml: not valid YAML - ${(err as Error).message}`);
    }
    validateDashboard(dashboard ?? {}, resolved);
  }

  registry = { entities: resolved, metadata, navigation, dashboard };
  return registry;
}

export const ENGINE_VERSION = '1.0.0';

/**
 * Refuse to boot a config bundle written for a newer engine.
 * Half-working config is worse than not starting.
 */
export function assertEngineSupported(
  metadata: BundleMetadata,
  engineVersion = ENGINE_VERSION,
): void {
  const required = metadata.engine_version?.trim();
  if (!required) return;

  const match = required.match(/^>=\s*(\d+)\.(\d+)\.(\d+)$/);
  if (!match) {
    throw new ConfigError(
      `_metadata.yaml: engine_version "${required}" is not understood (expected ">=x.y.z")`,
    );
  }

  const need = match.slice(1, 4).map(Number);
  const have = engineVersion.split('.').map(Number);

  for (let i = 0; i < 3; i += 1) {
    if (have[i] > need[i]) return;
    if (have[i] < need[i]) {
      throw new ConfigError(
        `This config bundle needs engine ${required}, but this engine is ${engineVersion}.`,
      );
    }
  }
}

// --- accessors -------------------------------------------------------------

export function getRegistry(): Registry {
  return registry;
}

export function listEntities(): EntityConfig[] {
  return [...registry.entities.values()];
}

/**
 * Resolve a caller-supplied entity key. THE security boundary: returns
 * undefined for anything not loaded, so an unknown key can be turned into a 404
 * before any database access.
 */
/** The entities this deployment uses: all loaded ones minus `hiddenEntities`. */
export function activeEntities(): EntityConfig[] {
  const hidden = new Set(getRegistry().metadata?.hiddenEntities ?? []);
  return listEntities().filter((e) => !hidden.has(e.key));
}

export function getEntity(key: string): EntityConfig | undefined {
  return registry.entities.get(key);
}

/** For tests: install a registry directly without touching the filesystem. */
export function __setRegistry(next: Registry): void {
  registry = next;
}

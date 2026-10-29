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

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import {
  ConfigError,
  type BundleMetadata,
  type EntityConfig,
  type FieldConfig,
  type NavigationConfig,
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
  for (const name of config.publicForm?.writableFields ?? []) {
    if (!names.has(name)) {
      throw new ConfigError(
        `${key}: publicForm.writableFields names unknown field "${name}"`,
      );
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
  };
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

  registry = { entities: resolved, metadata, navigation };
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
export function getEntity(key: string): EntityConfig | undefined {
  return registry.entities.get(key);
}

/** For tests: install a registry directly without touching the filesystem. */
export function __setRegistry(next: Registry): void {
  registry = next;
}

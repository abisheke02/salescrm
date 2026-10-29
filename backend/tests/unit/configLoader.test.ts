import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import {
  assertEngineSupported,
  getEntity,
  loadConfig,
  resolveExtends,
} from '../../src/config/index.js';
import { ConfigError, type EntityConfig } from '../../src/config/types.js';

const here = dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = join(here, '../../src/config');

describe('config loader — the real bundle', () => {
  it('loads every entity in the shipped config', () => {
    const registry = loadConfig(CONFIG_DIR);
    expect(registry.entities.size).toBeGreaterThanOrEqual(8);
    expect([...registry.entities.keys()]).toContain('gym-lead');
    expect([...registry.entities.keys()]).toContain('campaign');
    for (const key of ['appointment', 'staff', 'department']) {
      expect([...registry.entities.keys()]).toContain(key);
    }
  });

  it('gives scheduling, deals, orders and leads a calendar placed by a real date field', () => {
    loadConfig(CONFIG_DIR);
    const expected: Record<string, string> = {
      appointment: 'appointment_date',
      opportunity: 'expected_closure_date',
      order: 'order_date',
      'general-lead': 'next_follow_up',
    };
    for (const [key, dateField] of Object.entries(expected)) {
      const config = getEntity(key)!;
      const calendar = (config.views as { calendar?: { dateField: string } }).calendar;
      expect(calendar?.dateField, key).toBe(dateField);
      expect(config.fields.find((f) => f.name === dateField)?.type, key).toBe('date');
    }
  });

  it('inherits the calendar into a vertical lead type', () => {
    loadConfig(CONFIG_DIR);
    const gym = getEntity('gym-lead')!;
    expect((gym.views as { calendar?: { dateField: string } } | undefined)?.calendar?.dateField).toBe('next_follow_up');
  });

  it('keeps non-lead entities off the lead dashboard', () => {
    loadConfig(CONFIG_DIR);
    for (const key of ['appointment', 'staff', 'department', 'campaign']) {
      expect(getEntity(key)!.dashboard, key).toBe(false);
    }
    expect(getEntity('gym-lead')!.dashboard).not.toBe(false);
  });

  it('resolves extends so a vertical inherits the base fields', () => {
    loadConfig(CONFIG_DIR);
    const gym = getEntity('gym-lead')!;

    // Its own field
    expect(gym.fields.some((f) => f.name === 'interested_in')).toBe(true);
    // Inherited from general-lead
    expect(gym.fields.some((f) => f.name === 'full_name')).toBe(true);
    expect(gym.fields.some((f) => f.name === 'phone')).toBe(true);
  });

  it("keeps the child's own pipeline rather than the parent's", () => {
    loadConfig(CONFIG_DIR);
    const gym = getEntity('gym-lead')!;
    const stages = gym.pipeline.stages.map((s) => s.value);
    expect(stages).toContain('trial_booked');
    expect(stages).not.toContain('proposal');
  });

  it('returns undefined for an unknown entity key — the security boundary', () => {
    loadConfig(CONFIG_DIR);
    expect(getEntity('does-not-exist')).toBeUndefined();
    expect(getEntity("'; DROP TABLE records; --")).toBeUndefined();
  });
});

// --- validation of bad config ---------------------------------------------

function base(overrides: Partial<EntityConfig> = {}): EntityConfig {
  return {
    key: 'thing',
    version: 1,
    label: 'Thing',
    labelPlural: 'Things',
    fields: [
      { name: 'full_name', label: 'Name', type: 'text' },
      {
        name: 'status',
        label: 'Status',
        type: 'select',
        options: ['new', 'done'],
        pipelineStage: true,
      },
    ],
    pipeline: {
      field: 'status',
      stages: [
        { value: 'new', label: 'New', color: 'slate' },
        { value: 'done', label: 'Done', color: 'green', terminal: true },
      ],
    },
    permissions: { create: ['admin'], read: ['admin'], update: ['admin'], delete: ['admin'] },
    ...overrides,
  };
}

describe('config loader — extends resolution', () => {
  it('child field overrides parent field of the same name', () => {
    const parent = base({ key: 'parent' });
    const child = base({
      key: 'child',
      extends: 'parent',
      fields: [{ name: 'full_name', label: 'Renamed', type: 'text', required: true }],
    });

    const raw = new Map([
      ['parent', parent],
      ['child', child],
    ]);
    const resolved = resolveExtends(child, raw);

    const field = resolved.fields.find((f) => f.name === 'full_name')!;
    expect(field.label).toBe('Renamed');
    expect(field.required).toBe(true);
    // Not duplicated
    expect(resolved.fields.filter((f) => f.name === 'full_name')).toHaveLength(1);
  });

  it('throws on an unknown parent', () => {
    const child = base({ key: 'child', extends: 'ghost' });
    expect(() => resolveExtends(child, new Map([['child', child]]))).toThrow(ConfigError);
  });

  it('throws on a circular extends chain rather than hanging', () => {
    const a = base({ key: 'a', extends: 'b' });
    const b = base({ key: 'b', extends: 'a' });
    const raw = new Map([
      ['a', a],
      ['b', b],
    ]);
    expect(() => resolveExtends(a, raw)).toThrow(ConfigError);
  });
});

describe('engine version gate', () => {
  it('accepts a bundle the engine satisfies', () => {
    expect(() =>
      assertEngineSupported(
        { template_name: 't', template_version: '1', engine_version: '>=1.0.0' },
        '1.0.0',
      ),
    ).not.toThrow();
  });

  it('refuses a bundle written for a newer engine', () => {
    expect(() =>
      assertEngineSupported(
        { template_name: 't', template_version: '1', engine_version: '>=2.0.0' },
        '1.0.0',
      ),
    ).toThrow(/needs engine/);
  });

  it('refuses an engine_version it cannot parse rather than assuming it is fine', () => {
    expect(() =>
      assertEngineSupported(
        { template_name: 't', template_version: '1', engine_version: 'latest' },
        '1.0.0',
      ),
    ).toThrow(ConfigError);
  });
});

describe('own-only visibility reaches every lead type', () => {
  it('verticals with no permissions block inherit the agent owner filter', () => {
    loadConfig(CONFIG_DIR);
    for (const key of ['general-lead', 'gym-lead', 'restaurant-lead', 'real-estate-lead']) {
      const filters = getEntity(key)!.permissions.filters?.agent ?? [];
      expect(filters, `${key} must scope agents to their own leads`).toContainEqual({
        field: 'owner_id',
        operator: '==',
        value: 'current_user',
      });
    }
  });
});

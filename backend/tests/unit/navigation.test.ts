import { describe, expect, it } from 'vitest';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listEntities, loadConfig, validateNavigation } from '../../src/config/index.js';
import { ConfigError, type NavigationConfig } from '../../src/config/types.js';
import { buildNavigation } from '../../src/services/navigation.js';

const here = dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = join(here, '../../src/config');

function shipped() {
  const registry = loadConfig(CONFIG_DIR);
  return { nav: registry.navigation!, entities: listEntities() };
}

describe('navigation - the shipped config', () => {
  it('loads and names the entity group "Sales"', () => {
    const { nav } = shipped();
    expect(nav.groups[0].label).toBe('Sales');
  });

  it('shows an admin every workspace link', () => {
    const { nav, entities } = shipped();
    const workspace = buildNavigation(nav, entities, 'admin').find((g) => g.label === 'Workspace')!;
    expect(workspace.links.map((l) => l.path)).toEqual([
      '/reports',
      '/forms',
      '/broadcasts',
      '/integrations',
      '/admin',
    ]);
  });

  it('hides admin-only pages from an agent', () => {
    const { nav, entities } = shipped();
    const paths = buildNavigation(nav, entities, 'agent').flatMap((g) => g.links.map((l) => l.path));
    expect(paths).toContain('/reports');
    expect(paths).not.toContain('/admin');
    expect(paths).not.toContain('/integrations');
  });

  it('gives an unknown role nothing at all (default deny)', () => {
    const { nav, entities } = shipped();
    expect(buildNavigation(nav, entities, 'intruder')).toEqual([]);
  });

  it('marks public form links as opening in a new tab', () => {
    const { nav, entities } = shipped();
    const forms = buildNavigation(nav, entities, 'admin').find((g) => g.label === 'Live public forms');
    expect(forms?.links.length).toBeGreaterThan(0);
    expect(forms!.links.every((l) => l.external && l.path.startsWith('/f/'))).toBe(true);
  });
});

describe('navigation - validation', () => {
  const bad = (nav: unknown) => () => validateNavigation(nav as NavigationConfig);

  it('rejects an empty file', () => {
    expect(bad({ groups: [] })).toThrow(ConfigError);
  });

  it('rejects an unknown item type', () => {
    expect(bad({ groups: [{ label: 'X', items: [{ type: 'menu' }] }] })).toThrow(/unknown item type/);
  });

  it('rejects a link with no roles rather than showing it to everyone', () => {
    const nav = { groups: [{ label: 'X', items: [{ type: 'link', label: 'A', path: '/a' }] }] };
    expect(bad(nav)).toThrow(/roles/);
  });

  it('rejects a link path that is not absolute', () => {
    const nav = { groups: [{ label: 'X', items: [{ type: 'link', label: 'A', path: 'a', roles: ['admin'] }] }] };
    expect(bad(nav)).toThrow(/path/);
  });
});

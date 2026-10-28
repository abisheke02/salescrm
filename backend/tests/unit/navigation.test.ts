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
  it('groups the sidebar as Home, Sales, Scheduling, Marketing, Performance, Settings', () => {
    const { nav, entities } = shipped();
    expect(buildNavigation(nav, entities, 'admin').map((g) => g.label)).toEqual([
      'Home',
      'Sales',
      'Scheduling',
      'Marketing',
      'Performance',
      'Settings',
    ]);
  });

  it('shows an admin every link outside the lead types', () => {
    const { nav, entities } = shipped();
    const groups = buildNavigation(nav, entities, 'admin');
    const paths = (label: string) => groups.find((g) => g.label === label)!.links.map((l) => l.path);
    expect(paths('Home')).toEqual(['/dashboard', '/followups']);
    expect(paths('Performance')).toEqual(['/reports']);
    expect(paths('Settings')).toEqual(['/user-management', '/integrations', '/admin']);
    expect(paths('Marketing').slice(0, 2)).toEqual(['/forms', '/broadcasts']);
  });

  it('keeps appointments, staff and departments out of Sales and in Scheduling', () => {
    const { nav, entities } = shipped();
    const groups = buildNavigation(nav, entities, 'admin');
    const paths = (label: string) => groups.find((g) => g.label === label)!.links.map((l) => l.path);
    expect(paths('Scheduling').sort()).toEqual(['/appointment', '/department', '/staff']);
    expect(paths('Sales')).not.toContain('/appointment');
    expect(paths('Sales')).not.toContain('/staff');
    expect(paths('Sales')).toContain('/gym-lead');
  });

  it('hides the Settings group entirely from an agent', () => {
    const { nav, entities } = shipped();
    const labels = buildNavigation(nav, entities, 'agent').map((g) => g.label);
    expect(labels).not.toContain('Settings');
    // Agents still see the live public form links, but not the Forms or Broadcasts consoles.
    const marketing = buildNavigation(nav, entities, 'agent').find((g) => g.label === 'Marketing')!;
    expect(marketing.links.every((l) => l.external)).toBe(true);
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
    const marketing = buildNavigation(nav, entities, 'admin').find((g) => g.label === 'Marketing')!;
    const external = marketing.links.filter((l) => l.external);
    expect(external.length).toBeGreaterThan(0);
    expect(external.every((l) => l.path.startsWith('/f/'))).toBe(true);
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

  it('rejects only/except that is not a list', () => {
    const nav = { groups: [{ label: 'X', items: [{ type: 'entities', only: 'staff' }] }] };
    expect(bad(nav)).toThrow(/lists of entity keys/);
  });

  it('rejects a link path that is not absolute', () => {
    const nav = { groups: [{ label: 'X', items: [{ type: 'link', label: 'A', path: 'a', roles: ['admin'] }] }] };
    expect(bad(nav)).toThrow(/path/);
  });
});

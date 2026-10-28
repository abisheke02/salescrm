/**
 * services/navigation.ts - Resolve navigation.yaml for one role.
 *
 * Pure: config in, links out. Groups that resolve to nothing are dropped, so a
 * role never sees an empty heading.
 */

import type { EntityConfig, NavGroup, NavLink, NavigationConfig } from '../config/types.js';

export function buildNavigation(
  navigation: NavigationConfig,
  entities: EntityConfig[],
  role: string,
): NavGroup[] {
  const groups: NavGroup[] = [];

  for (const group of navigation.groups) {
    const links: NavLink[] = [];

    for (const item of group.items) {
      if (item.type === 'entities') {
        for (const entity of entities) {
          if (item.only && !item.only.includes(entity.key)) continue;
          if (item.except?.includes(entity.key)) continue;
          if (entity.permissions.read.includes(role)) {
            links.push({ label: entity.labelPlural, path: `/${entity.key}` });
          }
        }
      } else if (item.type === 'publicForms') {
        for (const entity of entities) {
          if (entity.publicForm?.enabled && entity.permissions.read.includes(role)) {
            links.push({ label: entity.label, path: `/f/${entity.key}`, external: true });
          }
        }
      } else if (item.roles.includes(role)) {
        links.push({ label: item.label, path: item.path });
      }
    }

    if (links.length > 0) groups.push({ label: group.label, links });
  }

  return groups;
}

/**
 * features/dashboard/ - The landing page.
 *
 * One section per list the user can open, in sidebar order, each with that
 * list's stat cards (its `kpis` config) and a link to the list. The numbers are
 * worked out on the server in the user's row scope: an agent sees their own
 * records, a manager the team's. A list with no stat cards is left out.
 */

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { KpiCards } from '../../components/KpiCards';
import { DashboardChartsPanel } from './Charts';
import { TopbarTitle } from '../../components/TopbarTitle';
import { api, errorMessage, session } from '../../services/api';
import type { EntityConfig } from '../../types';

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export default function DashboardPage() {
  const [sections, setSections] = useState<EntityConfig[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.listEntities(), api.getNavigation()])
      .then(([entities, nav]) => {
        // Sidebar order: the order the business works in (enquiry → deal → order → invoice).
        const order = nav.flatMap((g) => g.links.map((l) => l.path.replace(/^\//, '')));
        const rank = (key: string) => {
          const i = order.indexOf(key);
          return i === -1 ? order.length : i;
        };
        setSections(
          entities
            .filter((e) => (e.kpis?.length ?? 0) > 0)
            .sort((a, b) => rank(a.key) - rank(b.key)),
        );
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const name = session.getActor().name;

  return (
    <div className="content">
      <TopbarTitle
        title="Dashboard"
        subtitle={`${greeting()}${name ? `, ${name}` : ''}. Where things stand today, within the records you can see.`}
      />

      {error && <div className="banner error">{error}</div>}

      {sections && sections.length === 0 && <div className="empty">Nothing to show for this role.</div>}

      {/* One compact row per entity, so every row fits on one screen. A card
          opens the records it counts. */}
      <div className="dash-rows">
        {sections?.map((config) => (
          <section className="dash-row" key={config.key}>
            <div className="dash-row-head">
              <h2>
                <span className="muted-icon">
                  <Icon name="chart-bar" size={15} />
                </span>
                {config.labelPlural}
              </h2>
              <Link to={`/${config.key}`}>Open →</Link>
            </div>
            <KpiCards entity={config.key} compact />
          </section>
        ))}
      </div>

      {/* Charts after the stat-card rows: the numbers first, then the picture. */}
      <DashboardChartsPanel />
    </div>
  );
}

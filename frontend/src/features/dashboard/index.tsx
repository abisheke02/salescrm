/**
 * features/dashboard/ - The landing page.
 *
 * Numbers come from GET /dashboard, aggregated server-side in the caller's row
 * scope: an agent sees their own leads, a manager sees the team's.
 */

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../../services/api';
import type { DashboardData } from '../../types';

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getDashboard()
      .then(setData)
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const t = data?.totals;
  const closed = t ? t.won + t.lost : 0;
  const winRate = closed > 0 && t ? Math.round((t.won / closed) * 100) : 0;

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Dashboard</h1>
          <p>Where the pipeline stands today, within the records you can see.</p>
        </div>
      </div>

      {error && <div className="banner error">{error}</div>}

      <div className="stat-row">
        <Stat n={t?.open} label="Open" />
        <Stat n={t?.dueToday} label="Follow-ups due today" />
        <Stat n={t?.overdue} label="Overdue follow-ups" warn={!!t && t.overdue > 0} />
        <Stat n={t?.newThisWeek} label="New this week" />
        <Stat n={t?.won} label="Won" />
        <Stat n={t ? `${winRate}%` : undefined} label="Win rate (won / closed)" />
      </div>

      <div className="card card-pad">
        <h3 style={{ fontSize: 13, margin: '0 0 12px' }}>By lead type</h3>
        {data && data.entities.length === 0 && (
          <div className="muted" style={{ fontSize: 12.5 }}>
            Nothing readable by this role.
          </div>
        )}
        {data && data.entities.length > 0 && (
          <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Type</th>
                <th>Open</th>
                <th>Due today</th>
                <th>Overdue</th>
                <th>New this week</th>
                <th>Won</th>
                <th>Lost</th>
              </tr>
            </thead>
            <tbody>
              {data.entities.map((e) => (
                <tr key={e.key}>
                  <td>
                    <Link to={`/${e.key}`}>{e.label}</Link>
                  </td>
                  <td>{e.open}</td>
                  <td>{e.dueToday}</td>
                  <td>{e.overdue}</td>
                  <td>{e.newThisWeek}</td>
                  <td>{e.won}</td>
                  <td>{e.lost}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>
    </div>
  );
}

function Stat({ n, label, warn }: { n: number | string | undefined; label: string; warn?: boolean }) {
  return (
    <div className="stat">
      <div className="n" style={warn ? { color: 'var(--danger)' } : undefined}>
        {n ?? '-'}
      </div>
      <div className="k">{label}</div>
    </div>
  );
}

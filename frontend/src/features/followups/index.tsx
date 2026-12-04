/**
 * features/followups/ - Today's calls and visits.
 *
 * One list across every lead type: overdue first, then today, then the rest of
 * the week. Rescheduling is a plain update of next_follow_up through the normal
 * record API, so RBAC and the audit log apply exactly as they do on the detail
 * page.
 */

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../../services/api';
import type { FollowUp, User } from '../../types';

const today = () => dayOffset(0);

function dayOffset(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export default function FollowUpsPage() {
  const [rows, setRows] = useState<FollowUp[] | null>(null);
  const [users, setUsers] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .getFollowUps()
      .then(setRows)
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(() => {
    load();
    api
      .listUsers()
      .then((list: User[]) => setUsers(new Map(list.map((u) => [u.id, u.name]))))
      .catch(() => undefined);
  }, [load]);

  async function reschedule(row: FollowUp, date: string | null) {
    setBusy(row.id);
    setError(null);
    try {
      await api.update(row.entityKey, row.id, { next_follow_up: date });
      load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const t = today();
  const overdue = (rows ?? []).filter((r) => r.next_follow_up < t);
  const due = (rows ?? []).filter((r) => r.next_follow_up === t);
  const later = (rows ?? []).filter((r) => r.next_follow_up > t);

  const section = (title: string, list: FollowUp[], warn = false) => (
    <div className="card card-pad" style={{ marginBottom: 16 }}>
      <h3 style={{ fontSize: 13, margin: '0 0 12px', color: warn ? 'var(--danger)' : undefined }}>
        {title} ({list.length})
      </h3>
      {list.length === 0 ? (
        <div className="muted" style={{ fontSize: 12.5 }}>
          Nothing here.
        </div>
      ) : (
        <div className="table-wrap">
          <table className="followup-table">
            <thead>
              <tr>
                <th>Lead</th>
                <th>Type</th>
                <th>Phone</th>
                <th>Stage</th>
                <th>Owner</th>
                <th>Due</th>
                <th>Reschedule</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={`${r.entityKey}-${r.id}`}>
                  <td data-label="Lead" className="fu-lead">
                    <Link to={`/${r.entityKey}/${r.id}`}>{r.full_name || '(no name)'}</Link>
                  </td>
                  <td data-label="Type">{r.entityLabel}</td>
                  <td data-label="Phone">{r.phone ? <a href={`tel:${r.phone}`}>{r.phone}</a> : '-'}</td>
                  <td data-label="Stage">{r.status}</td>
                  <td data-label="Owner">{r.owner_id ? (users.get(r.owner_id) ?? '-') : 'Unassigned'}</td>
                  <td data-label="Due">{r.next_follow_up}</td>
                  <td data-label="Reschedule" className="fu-actions">
                    <span className="reschedule">
                      {[1, 3, 7].map((d) => (
                        <button
                          key={d}
                          className="btn btn-sm"
                          disabled={busy === r.id}
                          onClick={() => reschedule(r, dayOffset(d))}
                        >
                          +{d}d
                        </button>
                      ))}
                      <input
                        className="reschedule-date"
                        type="date"
                        aria-label={`Pick a new follow-up date for ${r.full_name}`}
                        min={t}
                        disabled={busy === r.id}
                        onChange={(e) => e.target.value && reschedule(r, e.target.value)}
                      />
                      <button
                        className="btn btn-sm"
                        disabled={busy === r.id}
                        title="Clear the follow-up date"
                        onClick={() => reschedule(r, null)}
                      >
                        Clear
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Follow-ups</h1>
          <p>Open leads due in the next 7 days, across every lead type you can see.</p>
        </div>
      </div>

      {error && <div className="banner error">{error}</div>}

      {rows === null && !error && <div className="muted">Loading...</div>}
      {rows !== null && (
        <>
          {section('Overdue', overdue, overdue.length > 0)}
          {section('Due today', due)}
          {section('Coming up', later)}
        </>
      )}
    </div>
  );
}

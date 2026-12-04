/**
 * features/websiteLeads/ - The Website leads queue.
 *
 * Everything that arrived from outside and nobody has picked up yet: website
 * forms, ads (website forms with an ad click, Google and Meta lead forms), and
 * the copy of each careers application. A lead leaves the queue the moment it
 * moves on from New: Contacted (with the next follow-up date), or Lost (spam,
 * not a fit...). Offline leads typed into the CRM never come here.
 *
 * Every action is a plain update through the normal record API, so stage rules,
 * RBAC and the audit log apply exactly as on the detail page. An agent sees only
 * the leads assigned to them (the same row filter as the lead list).
 */

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../../services/api';
import type { CrmRecord, User } from '../../types';

const LEADS = 'general-lead';
const APPLICATIONS = 'job-application';
/** Channels that mean "it came in from outside on its own". */
const INBOUND_SOURCES = ['web_form', 'ads'];

const LOST_REASONS: [string, string][] = [
  ['spam', 'Spam'],
  ['not_a_fit', 'Not a fit'],
  ['duplicate', 'Duplicate'],
  ['no_budget', 'No budget'],
  ['other', 'Other'],
];

const FORM_LABELS: Record<string, string> = {
  contact: 'Contact form',
  landing: 'Ad landing page',
  audit: 'Growth Audit',
  demo: 'Product demo',
  meta_form: 'Meta lead form',
  google_form: 'Google lead form',
};

function dayOffset(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "5 min ago", "3 h ago", "2 days ago": how long it has been waiting. */
function waiting(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Where it came from, in words: "Ad landing page · Google ad · dec-offer". */
function origin(r: CrmRecord): string {
  const d = r.data;
  const form = FORM_LABELS[str(d.website_form)] ?? (r.entityKey === APPLICATIONS ? 'Careers form' : 'Website');
  const ad = str(d.ad_click) ? `${str(d.ad_click)[0].toUpperCase()}${str(d.ad_click).slice(1)} ad` : r.source === 'ads' ? 'Ad' : '';
  return [form, ad, str(d.utm_campaign)].filter(Boolean).join(' · ');
}

export default function WebsiteLeadsPage() {
  const [leads, setLeads] = useState<CrmRecord[] | null>(null);
  const [applications, setApplications] = useState<CrmRecord[] | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [followUp, setFollowUp] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setError(null);
    try {
      const pages = await Promise.all(
        INBOUND_SOURCES.map((source) =>
          api.list(LEADS, { status: 'new', source, sortField: 'created_at', sortDirection: 'asc', pageSize: 100 }),
        ),
      );
      setLeads(pages.flatMap((p) => p.rows).sort((a, b) => a.created_at.localeCompare(b.created_at)));
    } catch (err) {
      setError(errorMessage(err));
      setLeads([]);
    }
    // Applications are for admins and managers; anyone else simply does not see the section.
    api
      .list(APPLICATIONS, { status: 'new', sortField: 'created_at', sortDirection: 'asc', pageSize: 100 })
      .then((p) => setApplications(p.rows))
      .catch(() => setApplications(null));
  }, []);

  useEffect(() => {
    load();
    api.listUsers().then((list) => setUsers(list.filter((u) => u.active))).catch(() => setUsers([]));
  }, [load]);

  async function act(r: CrmRecord, patch: Record<string, unknown>) {
    setBusy(r.id);
    setError(null);
    try {
      await api.update(r.entityKey, r.id, patch);
      await load();
    } catch (err) {
      setError(`${r.full_name}: ${errorMessage(err)}`);
    } finally {
      setBusy(null);
    }
  }

  const userName = (id?: string | null) => (id ? users.find((u) => u.id === id)?.name ?? '-' : 'Unassigned');

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Website leads</h1>
          <p>
            New enquiries from the website, ads and lead forms, oldest first. Mark each one Contacted (with the next
            follow-up) or Lost, and it moves into the normal pipeline.
          </p>
        </div>
        <button className="btn btn-sm" onClick={load}>
          Refresh
        </button>
      </div>

      {error && <div className="banner error">{error}</div>}
      {leads === null && !error && <div className="muted">Loading...</div>}

      {leads !== null && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <h3 style={{ fontSize: 13, margin: '0 0 12px' }}>Enquiries waiting ({leads.length})</h3>
          {leads.length === 0 ? (
            <div className="muted" style={{ fontSize: 12.5 }}>
              Nothing waiting. New website and ad enquiries appear here.
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Received</th>
                    <th>From</th>
                    <th>Name</th>
                    <th>Phone</th>
                    <th>Asked about</th>
                    <th>Owner</th>
                    <th>Contacted · next follow-up</th>
                    <th>Lost</th>
                  </tr>
                </thead>
                <tbody>
                  {leads.map((r) => (
                    <tr key={r.id}>
                      <td title={new Date(r.created_at).toLocaleString()}>{waiting(r.created_at)}</td>
                      <td>{origin(r)}</td>
                      <td>
                        <Link to={`/${r.entityKey}/${r.id}`}>{r.full_name || '(no name)'}</Link>
                        {str(r.data.company) && <div className="muted" style={{ fontSize: 11.5 }}>{str(r.data.company)}</div>}
                      </td>
                      <td>{r.phone}</td>
                      <td>{str(r.data.interest) || '-'}</td>
                      <td>
                        <select
                          aria-label={`Owner of ${r.full_name}`}
                          value={r.owner_id ?? ''}
                          disabled={busy === r.id}
                          onChange={(e) => act(r, { owner_id: e.target.value || null })}
                        >
                          <option value="">Unassigned</option>
                          {users.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name}
                            </option>
                          ))}
                          {r.owner_id && !users.some((u) => u.id === r.owner_id) && (
                            <option value={r.owner_id}>{userName(r.owner_id)}</option>
                          )}
                        </select>
                      </td>
                      <td>
                        <span style={{ display: 'inline-flex', gap: 4 }}>
                          <input
                            type="date"
                            aria-label={`Next follow-up for ${r.full_name}`}
                            min={dayOffset(0)}
                            value={followUp[r.id] ?? dayOffset(1)}
                            disabled={busy === r.id}
                            onChange={(e) => setFollowUp((f) => ({ ...f, [r.id]: e.target.value }))}
                          />
                          <button
                            className="btn btn-sm btn-primary"
                            disabled={busy === r.id}
                            onClick={() => act(r, { status: 'contacted', next_follow_up: followUp[r.id] ?? dayOffset(1) })}
                          >
                            Contacted
                          </button>
                        </span>
                      </td>
                      <td>
                        <select
                          aria-label={`Mark ${r.full_name} as lost`}
                          value=""
                          disabled={busy === r.id}
                          onChange={(e) => e.target.value && act(r, { status: 'lost', lost_reason: e.target.value })}
                        >
                          <option value="">Lost…</option>
                          {LOST_REASONS.map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {applications !== null && (
        <div className="card card-pad">
          <h3 style={{ fontSize: 13, margin: '0 0 4px' }}>Job applications ({applications.length})</h3>
          <p className="muted" style={{ fontSize: 12, margin: '0 0 12px' }}>
            A copy from the careers form. Hiring is run in HQ, which gets every application too.
          </p>
          {applications.length === 0 ? (
            <div className="muted" style={{ fontSize: 12.5 }}>
              No new applications.
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Received</th>
                    <th>Name</th>
                    <th>Applied for</th>
                    <th>Phone</th>
                    <th>Qualification</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {applications.map((r) => (
                    <tr key={r.id}>
                      <td title={new Date(r.created_at).toLocaleString()}>{waiting(r.created_at)}</td>
                      <td>
                        <Link to={`/${r.entityKey}/${r.id}`}>{r.full_name}</Link>
                      </td>
                      <td>{str(r.data.role_applied)}</td>
                      <td>{r.phone}</td>
                      <td>{str(r.data.qualification) || '-'}</td>
                      <td>
                        <span style={{ display: 'inline-flex', gap: 4 }}>
                          <button className="btn btn-sm" disabled={busy === r.id} onClick={() => act(r, { status: 'seen' })}>
                            Seen
                          </button>
                          <button className="btn btn-sm" disabled={busy === r.id} onClick={() => act(r, { status: 'forwarded' })}>
                            Sent to HR
                          </button>
                          <button className="btn btn-sm" disabled={busy === r.id} onClick={() => act(r, { status: 'rejected' })}>
                            Not suitable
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
      )}
    </div>
  );
}

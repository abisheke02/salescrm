/**
 * features/connections/ - Is everything connected? One page that answers it.
 *
 *   Website  -> CRM   leads and careers applications through the website API key
 *   Google   -> CRM   Google Ads lead forms (webhook)
 *   Meta     -> CRM   Facebook / Instagram Instant Forms (webhook + Graph API)
 *   CRM      -> HQ    every deal, sent and retried until HQ has it
 *
 * Counts are the last 30 days of the delivery log; the HQ figures are the outbox.
 * Nothing secret is shown: for Meta only whether each setting is present.
 */

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../../services/api';
import type { Connections, SourceStat } from '../../types';

const SOURCE_LABELS: Record<SourceStat['source'], string> = {
  website: 'Website',
  google: 'Google lead forms',
  meta: 'Meta lead forms',
  test: 'Admin test',
};

const ENTITY_LABELS: Record<string, string> = {
  'general-lead': 'Enquiries',
  'job-application': 'Job applications',
};

const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : '-');

function Dot({ ok, warn }: { ok: boolean; warn?: boolean }) {
  const colour = ok ? (warn ? '#d97706' : '#16a34a') : '#dc2626';
  return (
    <span
      aria-hidden
      style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 4, background: colour, marginRight: 6 }}
    />
  );
}

export default function ConnectionsPage() {
  const [data, setData] = useState<Connections | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.connections());
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await action());
      // The first sends happen straight away; give them a moment before re-reading.
      setTimeout(load, 1500);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const meta = data?.meta;
  const metaReady = !!meta && meta.appSecret && meta.verifyToken && meta.pageToken && meta.captureKey;
  const hq = data?.hq;

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Connections</h1>
          <p>Website, ad lead forms and HQ: what arrived in the last 30 days, and whether deals are reaching HQ.</p>
        </div>
        <button className="btn btn-sm" onClick={load}>
          Refresh
        </button>
      </div>

      {error && <div className="banner error">{error}</div>}
      {notice && <div className="banner">{notice}</div>}
      {!data && !error && <div className="muted">Loading...</div>}

      {data && (
        <>
          <div className="card card-pad" style={{ marginBottom: 16 }}>
            <h3 style={{ fontSize: 13, margin: '0 0 12px' }}>Coming in</h3>
            {data.sources.length === 0 ? (
              <div className="muted" style={{ fontSize: 12.5 }}>
                Nothing has arrived in the last 30 days. Create a key on the{' '}
                <Link to="/integrations/website">Website API</Link> page and put it in the website's settings.
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>From</th>
                      <th>Into</th>
                      <th>Received</th>
                      <th>Repeats</th>
                      <th>Refused</th>
                      <th>Last received</th>
                      <th>Last refusal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sources.map((s) => (
                      <tr key={`${s.source}-${s.targetEntity}`}>
                        <td>
                          <Dot ok={s.accepted > 0 || s.refused === 0} warn={s.refused > 0} />
                          {SOURCE_LABELS[s.source]}
                        </td>
                        <td>{ENTITY_LABELS[s.targetEntity] ?? (s.targetEntity || '-')}</td>
                        <td>{s.accepted}</td>
                        <td>{s.repeats}</td>
                        <td>{s.refused}</td>
                        <td>{when(s.lastAcceptedAt)}</td>
                        <td style={{ maxWidth: 360 }}>
                          {s.lastRefusal ? (
                            <span title={when(s.lastRefusal.at)}>{s.lastRefusal.error}</span>
                          ) : (
                            '-'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted" style={{ fontSize: 12, margin: '12px 0 0' }}>
              Every request is in the <Link to="/integrations/website">delivery log</Link>. New ones wait in{' '}
              <Link to="/website-leads">Website leads</Link>.
            </p>
          </div>

          <div className="card card-pad" style={{ marginBottom: 16 }}>
            <h3 style={{ fontSize: 13, margin: '0 0 8px' }}>
              <Dot ok={metaReady} />
              Meta lead forms
            </h3>
            {metaReady ? (
              <div style={{ fontSize: 12.5 }}>Set up. Leads arrive through the webhook at /api/capture/v1/meta.</div>
            ) : (
              <div style={{ fontSize: 12.5 }}>
                Not set up yet. Missing in backend/.env:{' '}
                {[
                  !meta?.appSecret && 'META_APP_SECRET',
                  !meta?.verifyToken && 'META_VERIFY_TOKEN',
                  !meta?.pageToken && 'META_PAGE_TOKEN',
                  !meta?.captureKey && 'META_CAPTURE_KEY',
                ]
                  .filter(Boolean)
                  .join(', ')}
                .
              </div>
            )}
          </div>

          <div className="card card-pad">
            <h3 style={{ fontSize: 13, margin: '0 0 8px' }}>
              <Dot ok={!!hq?.enabled && hq.failed === 0} warn={!!hq?.enabled && hq.waiting > 0} />
              Deals to HQ
            </h3>
            {!hq?.enabled ? (
              <div style={{ fontSize: 12.5 }}>
                Off. Set HQ_DEALS_URL and HQ_API_KEY in backend/.env (the key comes from HQ, Admin → Integrations, with
                "Sync deals" on), then restart.
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', gap: 24, fontSize: 12.5, marginBottom: 12 }}>
                  <span>
                    Sent: <b>{hq.sent}</b>
                  </span>
                  <span>
                    Waiting to retry: <b>{hq.waiting}</b>
                  </span>
                  <span>
                    Gave up: <b>{hq.failed}</b>
                  </span>
                  <span>Last sent: {when(hq.lastSentAt)}</span>
                </div>
                {hq.problems.length > 0 && (
                  <div className="table-wrap" style={{ marginBottom: 12 }}>
                    <table>
                      <thead>
                        <tr>
                          <th>Deal</th>
                          <th>Problem</th>
                          <th>Next try</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {hq.problems.map((p) => (
                          <tr key={p.recordId}>
                            <td>
                              <Link to={`/opportunity/${p.recordId}`}>{p.dealName}</Link>
                            </td>
                            <td>{p.error}</td>
                            <td>{p.nextTryAt ? when(p.nextTryAt) : 'Stopped'}</td>
                            <td>
                              <button
                                className="btn btn-sm"
                                disabled={busy}
                                onClick={() => run(async () => (await api.retryDealToHq(p.recordId), 'Sending again.'))}
                              >
                                Retry now
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <button
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const { queued } = await api.sendAllDealsToHq();
                      return `${queued} deal${queued === 1 ? '' : 's'} queued for HQ.`;
                    })
                  }
                >
                  Send all deals to HQ again
                </button>
                <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
                  Safe to repeat: HQ updates a deal it already has.
                </span>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

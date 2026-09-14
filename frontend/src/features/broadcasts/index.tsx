/**
 * features/broadcasts/ - Bulk WhatsApp and bulk email.
 *
 * A separate module over the SAME contacts as the pipeline. Pipeline is one
 * person over time; a broadcast is many people at once.
 *
 * The composer's job is not to make sending easy. It is to make the real
 * constraints visible before someone presses send:
 *
 *   - How many of the selected contacts can ACTUALLY be messaged, and why the
 *     rest cannot. "1,000 selected" is a lie if only 640 have opted in.
 *   - Whether the template is approved by Meta yet.
 *   - Whether the audience fits inside the 24-hour tier limit, and how many
 *     days the send will otherwise take.
 *   - What the quality rating is, because a bad send costs the client their
 *     business phone number.
 *
 * Every one of those is a thing a naive bulk sender hides, and every one of
 * them is discovered later at the client's expense.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { humanize } from '../../components/DynamicForm';
import { api, errorMessage, session } from '../../services/api';
import type {
  AudiencePreview,
  AudienceRule,
  Broadcast,
  BroadcastChannel,
  BroadcastStatus,
  DeliveryRow,
  EntityConfig,
  MessageTemplate,
  SendingLimits,
} from '../../types';

const STATUS: Record<BroadcastStatus, { label: string; color: string }> = {
  draft: { label: 'Draft', color: 'slate' },
  scheduled: { label: 'Scheduled', color: 'blue' },
  sending: { label: 'Sending', color: 'violet' },
  paused: { label: 'Paused', color: 'amber' },
  sent: { label: 'Sent', color: 'green' },
  failed: { label: 'Failed', color: 'red' },
  blocked: { label: 'Blocked', color: 'red' },
};

const APPROVAL: Record<string, { label: string; color: string }> = {
  approved: { label: 'Approved', color: 'green' },
  pending: { label: 'Pending Meta review', color: 'amber' },
  rejected: { label: 'Rejected', color: 'red' },
  paused: { label: 'Paused by Meta', color: 'red' },
};

function pct(part: number, whole: number): string {
  if (!whole) return '—';
  return `${Math.round((part / whole) * 100)}%`;
}

export default function BroadcastsPage() {
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [limits, setLimits] = useState<SendingLimits[]>([]);
  const [entities, setEntities] = useState<EntityConfig[]>([]);
  const [composing, setComposing] = useState<Broadcast | null>(null);
  const [reportFor, setReportFor] = useState<Broadcast | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const role = session.getActor().role;
  const canSend = role === 'admin' || role === 'manager';

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [b, t, l, e] = await Promise.all([
        api.listBroadcasts(),
        api.listMessageTemplates(),
        api.getSendingLimits(),
        api.listEntities(),
      ]);
      setBroadcasts(b);
      setTemplates(t);
      setLimits(l);
      setEntities(e);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <div className="content"><div className="empty">Loading…</div></div>;

  if (error) {
    return (
      <div className="content">
        <div className="page-head"><div><h1>Broadcasts</h1></div></div>
        <div className="banner error">{error}</div>
      </div>
    );
  }

  if (composing) {
    return (
      <Composer
        broadcast={composing}
        templates={templates}
        limits={limits}
        entities={entities}
        onClose={() => setComposing(null)}
        onSaved={async () => {
          setComposing(null);
          await load();
        }}
      />
    );
  }

  if (reportFor) {
    return <Report broadcast={reportFor} onClose={() => setReportFor(null)} />;
  }

  function newBroadcast(channel: BroadcastChannel): Broadcast {
    return {
      id: `b${Date.now()}`,
      name: '',
      channel,
      status: 'draft',
      templateId: '',
      audience: { entityKey: entities[0]?.key ?? 'general-lead', filters: [] },
      createdAt: new Date().toISOString(),
      createdBy: session.getActor().name,
      stats: { queued: 0, sent: 0, delivered: 0, read: 0, failed: 0, optedOut: 0 },
    };
  }

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Broadcasts</h1>
          <p>
            Send one message to many contacts — WhatsApp or email. Same contacts as the
            pipeline, different job.
          </p>
        </div>
        {canSend && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={() => setComposing(newBroadcast('email'))}>
              New email
            </button>
            <button className="btn btn-primary" onClick={() => setComposing(newBroadcast('whatsapp'))}>
              New WhatsApp broadcast
            </button>
          </div>
        )}
      </div>

      <LimitCards limits={limits} />

      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th style={{ cursor: 'default' }}>Broadcast</th>
              <th style={{ cursor: 'default' }}>Channel</th>
              <th style={{ cursor: 'default' }}>Status</th>
              <th style={{ cursor: 'default' }}>Sent</th>
              <th style={{ cursor: 'default' }}>Delivered</th>
              <th style={{ cursor: 'default' }}>Read</th>
              <th style={{ cursor: 'default' }}>Failed</th>
              <th style={{ cursor: 'default' }}>Opted out</th>
              <th style={{ cursor: 'default' }}></th>
            </tr>
          </thead>
          <tbody>
            {broadcasts.map((b) => {
              const status = STATUS[b.status];
              return (
                <tr key={b.id}>
                  <td>
                    <strong>{b.name}</strong>
                    <div className="muted" style={{ fontSize: 11.5 }}>
                      {b.audience.entityKey} · by {b.createdBy}
                    </div>
                    {b.blockers && b.blockers.length > 0 && (
                      <div className="provider-detail is-error" style={{ marginTop: 6 }}>
                        {b.blockers[0]}
                        {b.blockers.length > 1 && ` (+${b.blockers.length - 1} more)`}
                      </div>
                    )}
                  </td>
                  <td><span className="chip">{b.channel}</span></td>
                  <td><span className={`badge ${status.color}`}>{status.label}</span></td>
                  <td>{b.stats.sent || (b.stats.queued ? `${b.stats.queued} queued` : '—')}</td>
                  <td>{b.stats.delivered || '—'}</td>
                  <td>
                    {b.stats.read ? `${b.stats.read} (${pct(b.stats.read, b.stats.delivered)})` : '—'}
                  </td>
                  <td>{b.stats.failed || '—'}</td>
                  <td>
                    {b.stats.optedOut ? (
                      <span className={b.stats.optedOut > b.stats.sent * 0.02 ? 'badge red' : ''}>
                        {b.stats.optedOut}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {b.stats.sent > 0 && (
                      <button className="btn btn-sm" onClick={() => setReportFor(b)}>
                        Report
                      </button>
                    )}{' '}
                    {canSend && (b.status === 'draft' || b.status === 'blocked') && (
                      <button className="btn btn-sm" onClick={() => setComposing(b)}>
                        Edit
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="muted" style={{ fontSize: 12, marginTop: 14 }}>
        An opt-out rate above ~2% on WhatsApp is a warning sign: it drives the quality rating
        down, which cuts the tier and can get the number restricted.
      </p>
    </div>
  );
}

// --- sending limit cards ---------------------------------------------------

function LimitCards({ limits }: { limits: SendingLimits[] }) {
  return (
    <div className="stat-row">
      {limits.map((limit) => {
        const remaining =
          limit.tierLimit != null ? Math.max(0, limit.tierLimit - limit.usedInWindow) : null;
        const qualityColor =
          limit.qualityRating === 'high'
            ? 'green'
            : limit.qualityRating === 'medium'
              ? 'amber'
              : limit.qualityRating === 'low'
                ? 'red'
                : 'slate';

        return (
          <div className="stat" style={{ minWidth: 230 }} key={limit.channel}>
            <div className="k">{limit.channel} capacity</div>
            <div className="n">
              {remaining != null ? remaining.toLocaleString('en-IN') : '∞'}
            </div>
            <div className="muted" style={{ fontSize: 11.5 }}>
              {limit.tierLimit != null
                ? `left of ${limit.tierLimit.toLocaleString('en-IN')} per 24h`
                : `${limit.usedInWindow.toLocaleString('en-IN')} sent this window`}
            </div>
            <div style={{ marginTop: 6 }}>
              <span className={`badge ${qualityColor}`}>quality: {limit.qualityRating}</span>
              {limit.domainAuthenticated === true && (
                <span className="chip" style={{ marginLeft: 6 }}>SPF/DKIM ok</span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// --- composer --------------------------------------------------------------

function Composer({
  broadcast: initial,
  templates,
  limits,
  entities,
  onClose,
  onSaved,
}: {
  broadcast: Broadcast;
  templates: MessageTemplate[];
  limits: SendingLimits[];
  entities: EntityConfig[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [b, setB] = useState<Broadcast>(initial);
  const [preview, setPreview] = useState<AudiencePreview | null>(null);
  const [check, setCheck] = useState<{
    blockers: string[];
    warnings: string[];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const entity = entities.find((e) => e.key === b.audience.entityKey);
  const usable = templates.filter((t) => t.channel === b.channel);
  const template = templates.find((t) => t.id === b.templateId);
  const limit = limits.find((l) => l.channel === b.channel);
  const remaining =
    limit?.tierLimit != null ? Math.max(0, limit.tierLimit - limit.usedInWindow) : null;

  // Audience is re-resolved whenever the rule changes. It is a live query, not
  // a frozen list - a contact who unsubscribes between now and send is excluded
  // at send time too.
  useEffect(() => {
    let cancelled = false;
    api
      .previewAudience(b.audience, b.channel)
      .then((p) => !cancelled && setPreview(p))
      .catch(() => !cancelled && setPreview(null));
    return () => {
      cancelled = true;
    };
  }, [b.audience, b.channel]);

  useEffect(() => {
    if (!b.templateId) {
      setCheck(null);
      return;
    }
    api
      .checkBroadcast({ channel: b.channel, templateId: b.templateId, audience: b.audience })
      .then(setCheck)
      .catch(() => setCheck(null));
  }, [b.templateId, b.channel, b.audience]);

  const statusField = entity?.fields.find((f) => f.pipelineStage);
  const selectedStages = useMemo(() => {
    const clause = b.audience.filters.find((f) => f.field === statusField?.name);
    return (clause?.value as string[] | undefined) ?? [];
  }, [b.audience.filters, statusField]);

  function setStages(values: string[]) {
    const others = b.audience.filters.filter((f) => f.field !== statusField?.name);
    const next: AudienceRule = {
      ...b.audience,
      filters: values.length
        ? [...others, { field: statusField!.name, operator: 'in', value: values }]
        : others,
    };
    setB((x) => ({ ...x, audience: next }));
  }

  const windows =
    preview && remaining != null && remaining > 0
      ? Math.ceil(preview.sendable / remaining)
      : 1;

  const blockers = [...(check?.blockers ?? [])];
  if (preview && preview.sendable === 0) {
    blockers.push('Nobody in this audience can be messaged — nothing would be sent.');
  }
  const canQueue = blockers.length === 0 && Boolean(b.name.trim()) && Boolean(b.templateId);

  async function handleQueue() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      await api.saveBroadcast(b);
      await api.queueBroadcast(b.id, preview);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveDraft() {
    setBusy(true);
    setError(null);
    try {
      await api.saveBroadcast(b);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <div style={{ fontSize: 12, marginBottom: 4 }}>
            <button className="linkish" onClick={onClose}>← Broadcasts</button>
          </div>
          <h1>{b.name || `New ${b.channel} broadcast`}</h1>
          <p>Sends to <span className="chip">{b.audience.entityKey}</span> contacts</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" onClick={handleSaveDraft} disabled={busy}>
            Save draft
          </button>
          <button className="btn btn-primary" onClick={handleQueue} disabled={busy || !canQueue}>
            {busy ? 'Queueing…' : 'Queue send'}
          </button>
        </div>
      </div>

      {error && <div className="banner error">{error}</div>}

      <div className="builder-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* --- 1. basics --- */}
          <div className="card card-pad">
            <h3 style={{ fontSize: 13, margin: '0 0 12px' }}>1 · Basics</h3>
            <div className="form-field">
              <label>Broadcast name (internal)</label>
              <input
                type="text"
                value={b.name}
                placeholder="e.g. September offer — active gym leads"
                onChange={(e) => setB((x) => ({ ...x, name: e.target.value }))}
              />
            </div>
            <div className="form-field">
              <label>Contacts from</label>
              <select
                value={b.audience.entityKey}
                onChange={(e) =>
                  setB((x) => ({
                    ...x,
                    audience: { entityKey: e.target.value, filters: [] },
                  }))
                }
              >
                {entities.map((en) => (
                  <option key={en.key} value={en.key}>{en.labelPlural}</option>
                ))}
              </select>
            </div>
          </div>

          {/* --- 2. audience --- */}
          <div className="card card-pad">
            <h3 style={{ fontSize: 13, margin: '0 0 4px' }}>2 · Audience</h3>
            <p className="muted" style={{ fontSize: 11.5, marginTop: 0 }}>
              A live query, not a frozen list. Someone who unsubscribes before the send goes
              out is excluded then too.
            </p>

            {statusField && (
              <>
                <label style={{ fontSize: 12.5, fontWeight: 500 }}>Pipeline stages</label>
                <div className="chip-row" style={{ marginTop: 6 }}>
                  {entity?.pipeline.stages.map((stage) => {
                    const on = selectedStages.includes(stage.value);
                    return (
                      <button
                        key={stage.value}
                        className={`chip chip-btn${on ? ' chip-on' : ''}`}
                        onClick={() =>
                          setStages(
                            on
                              ? selectedStages.filter((v) => v !== stage.value)
                              : [...selectedStages, stage.value],
                          )
                        }
                      >
                        {stage.label}
                      </button>
                    );
                  })}
                </div>
                <p className="muted" style={{ fontSize: 11.5 }}>
                  None selected = everyone in {entity?.labelPlural.toLowerCase()}.
                </p>
              </>
            )}
          </div>

          {/* --- 3. message --- */}
          <div className="card card-pad">
            <h3 style={{ fontSize: 13, margin: '0 0 12px' }}>3 · Message</h3>

            {b.channel === 'whatsapp' && (
              <div className="banner info">
                WhatsApp requires a <strong>pre-approved template</strong> outside the 24-hour
                window. You cannot type free text here — Meta approves each template
                individually.
              </div>
            )}

            <div className="form-field">
              <label>Template</label>
              <select
                value={b.templateId}
                onChange={(e) => setB((x) => ({ ...x, templateId: e.target.value }))}
              >
                <option value="">— select —</option>
                {usable.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label} ({t.approval})
                  </option>
                ))}
              </select>
            </div>

            {template && (
              <>
                <div style={{ marginBottom: 8 }}>
                  <span className={`badge ${APPROVAL[template.approval].color}`}>
                    {APPROVAL[template.approval].label}
                  </span>
                  <span className="chip" style={{ marginLeft: 6 }}>{template.category}</span>
                  <span className="chip" style={{ marginLeft: 6 }}>{template.name}</span>
                </div>

                {template.approvalDetail && (
                  <p
                    className={`provider-detail ${
                      template.approval === 'rejected' ? 'is-error' : ''
                    }`}
                  >
                    {template.approvalDetail}
                  </p>
                )}

                {template.subject && (
                  <div className="form-field">
                    <label>Subject</label>
                    <input type="text" value={template.subject} readOnly />
                  </div>
                )}

                <label style={{ fontSize: 12.5, fontWeight: 500 }}>Body</label>
                <pre className="snippet" style={{ whiteSpace: 'pre-wrap' }}>{template.body}</pre>

                <label style={{ fontSize: 12.5, fontWeight: 500 }}>Variables → fields</label>
                <div className="table-wrap">
                  <table>
                    <tbody>
                      {template.variables.map((v, i) => (
                        <tr key={v}>
                          <td style={{ width: 90 }}>
                            <code>{b.channel === 'whatsapp' ? `{{${i + 1}}}` : `{{${v}}}`}</code>
                          </td>
                          <td><span className="chip">{v}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>

        {/* --- right: the reality check --- */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card card-pad">
            <h3 style={{ fontSize: 13, margin: '0 0 10px' }}>Who will actually receive this</h3>

            {!preview ? (
              <div className="muted" style={{ fontSize: 12.5 }}>Resolving…</div>
            ) : (
              <>
                <div style={{ display: 'flex', gap: 18, marginBottom: 12 }}>
                  <div>
                    <div className="n" style={{ fontSize: 24, fontWeight: 600 }}>
                      {preview.matched}
                    </div>
                    <div className="k" style={{ fontSize: 11 }}>MATCHED</div>
                  </div>
                  <div>
                    <div
                      className="n"
                      style={{
                        fontSize: 24,
                        fontWeight: 600,
                        color: preview.sendable ? 'var(--accent)' : 'var(--danger)',
                      }}
                    >
                      {preview.sendable}
                    </div>
                    <div className="k" style={{ fontSize: 11 }}>CAN BE SENT</div>
                  </div>
                </div>

                {preview.matched > preview.sendable && (
                  <>
                    <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>
                      {preview.matched - preview.sendable} excluded:
                    </div>
                    {Object.entries(preview.excluded)
                      .filter(([, n]) => n > 0)
                      .map(([reason, n]) => (
                        <div className="blocked-row" key={reason}>
                          <span>{humanize(reason)}</span>
                          <span className="muted">{n}</span>
                        </div>
                      ))}
                  </>
                )}

                {preview.sample.length > 0 && (
                  <>
                    <div className="muted" style={{ fontSize: 11.5, margin: '10px 0 4px' }}>
                      Sample recipients:
                    </div>
                    {preview.sample.map((s) => (
                      <div className="blocked-row" key={s.id}>
                        <span>{s.name}</span>
                        <span className="muted">{s.to}</span>
                      </div>
                    ))}
                  </>
                )}
              </>
            )}
          </div>

          {/* capacity */}
          {preview && remaining != null && (
            <div className={`card card-pad`}>
              <h3 style={{ fontSize: 13, margin: '0 0 8px' }}>Sending capacity</h3>
              <p style={{ fontSize: 12.5, margin: 0 }}>
                {preview.sendable} to send · {remaining} left in this 24-hour window
              </p>
              {windows > 1 ? (
                <p className="provider-detail" style={{ marginTop: 8 }}>
                  This exceeds the window. The send will span <strong>{windows} days</strong>,
                  queued automatically. Tell the client that before they promise a launch date.
                </p>
              ) : (
                <p className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>
                  Fits in the current window.
                </p>
              )}
            </div>
          )}

          {/* blockers and warnings */}
          {(blockers.length > 0 || (check?.warnings.length ?? 0) > 0) && (
            <div className="card card-pad">
              <h3 style={{ fontSize: 13, margin: '0 0 8px' }}>Before you send</h3>
              {blockers.map((x) => (
                <p className="provider-detail is-error" key={x} style={{ marginBottom: 6 }}>
                  ✗ {x}
                </p>
              ))}
              {check?.warnings.map((x) => (
                <p className="provider-detail" key={x} style={{ marginBottom: 6 }}>
                  ! {x}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// --- delivery report -------------------------------------------------------

function Report({ broadcast, onClose }: { broadcast: Broadcast; onClose: () => void }) {
  const [rows, setRows] = useState<DeliveryRow[]>([]);

  useEffect(() => {
    api.listDeliveryRows(broadcast.id).then(setRows);
  }, [broadcast.id]);

  const s = broadcast.stats;

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <div style={{ fontSize: 12, marginBottom: 4 }}>
            <button className="linkish" onClick={onClose}>← Broadcasts</button>
          </div>
          <h1>{broadcast.name}</h1>
          <p>
            <span className="chip">{broadcast.channel}</span> · {broadcast.audience.entityKey}
            {broadcast.completedAt &&
              ` · completed ${new Date(broadcast.completedAt).toLocaleDateString('en-IN')}`}
          </p>
        </div>
      </div>

      <div className="stat-row">
        <div className="stat"><div className="n">{s.sent}</div><div className="k">Sent</div></div>
        <div className="stat"><div className="n">{s.delivered}</div><div className="k">Delivered</div></div>
        <div className="stat"><div className="n">{s.read}</div><div className="k">Read {pct(s.read, s.delivered)}</div></div>
        <div className="stat"><div className="n">{s.failed}</div><div className="k">Failed</div></div>
        <div className="stat"><div className="n">{s.optedOut}</div><div className="k">Opted out</div></div>
        {s.bounced !== undefined && (
          <div className="stat"><div className="n">{s.bounced}</div><div className="k">Bounced</div></div>
        )}
      </div>

      {s.optedOut > s.sent * 0.02 && (
        <div className="banner error">
          Opt-out rate is {pct(s.optedOut, s.sent)}, above the ~2% threshold where WhatsApp
          quality starts to suffer. Review who this went to before sending another marketing
          broadcast from this number.
        </div>
      )}

      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th style={{ cursor: 'default' }}>Contact</th>
              <th style={{ cursor: 'default' }}>To</th>
              <th style={{ cursor: 'default' }}>Status</th>
              <th style={{ cursor: 'default' }}>Detail</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.name}</td>
                <td className="muted" style={{ fontSize: 11.5 }}>{r.to}</td>
                <td>
                  <span
                    className={`badge ${
                      r.status === 'read' || r.status === 'delivered'
                        ? 'green'
                        : r.status === 'failed'
                          ? 'red'
                          : 'slate'
                    }`}
                  >
                    {r.status}
                  </span>
                </td>
                <td className="muted" style={{ fontSize: 11.5 }}>{r.error ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>
        Per-recipient rows are seeded for the first broadcast only. In the real system every
        recipient gets a row with the provider's status callback.
      </p>
    </div>
  );
}

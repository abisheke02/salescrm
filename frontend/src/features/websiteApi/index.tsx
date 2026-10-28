/**
 * features/websiteApi/ - Lead capture from a client's own website over HTTP.
 *
 * The third capture path, and the one for clients who already have a website
 * they are not going to change:
 *
 *   1. Hosted form   - we render it at /f/:slug
 *   2. Embed         - our form inside their page
 *   3. THIS          - their form, their markup, their code. On submit their
 *                      site POSTs JSON to our endpoint.
 *
 * What this page has to deliver, in order of how much it actually matters:
 *
 *   - A key, an endpoint, and a copy-paste snippet their web developer can use
 *     without talking to us.
 *   - The exact field list, generated from the entity config, so nobody guesses
 *     field names.
 *   - A DELIVERY LOG. "We sent it and nothing arrived" is unanswerable without
 *     one, and that conversation happens on every single integration.
 *   - A test request, so the integration can be proven before their form is
 *     wired up.
 *
 * The publishable/secret split is the security crux. A key in browser
 * JavaScript is public - anyone can read it in view-source. So a publishable
 * key is create-only, bound to an origin allowlist, and rate limited. A secret
 * key is server-side only and can additionally require an HMAC signature.
 */

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage, session } from '../../services/api';
import type {
  ApiKey,
  AvailableFormField,
  Delivery,
  DeliveryOutcome,
  EntityConfig,
} from '../../types';

/** Where a client's site sends leads. Same origin as this app; set the real domain at deploy. */
const CAPTURE_ENDPOINT = `${window.location.origin}/api/capture/v1/leads`;

const isRejected = (d: Delivery) => d.outcome.startsWith('rejected_');

const OUTCOME: Record<DeliveryOutcome, { label: string; color: string }> = {
  accepted: { label: 'Accepted', color: 'green' },
  duplicate: { label: 'Duplicate', color: 'blue' },
  rejected_validation: { label: 'Validation', color: 'amber' },
  rejected_unknown_field: { label: 'Unknown field', color: 'amber' },
  rejected_auth: { label: 'Auth', color: 'red' },
  rejected_origin: { label: 'Origin', color: 'red' },
  rejected_rate_limit: { label: 'Rate limit', color: 'red' },
};

function when(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

export default function WebsiteApiPage() {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [entities, setEntities] = useState<EntityConfig[]>([]);
  const [selectedKeyId, setSelectedKeyId] = useState<string>('');
  const [fields, setFields] = useState<AvailableFormField[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const role = session.getActor().role;
  const canEdit = role === 'admin';

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [k, d, e] = await Promise.all([
        api.listApiKeys(),
        api.listDeliveries(),
        api.listEntities(),
      ]);
      setKeys(k);
      setDeliveries(d);
      setEntities(e);
      setSelectedKeyId((current) => current || k.find((x) => x.status === 'active')?.id || '');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const selectedKey = keys.find((k) => k.id === selectedKeyId) ?? null;

  useEffect(() => {
    if (!selectedKey) return;
    api.captureFields(selectedKey.targetEntity).then(setFields).catch(() => setFields([]));
  }, [selectedKey?.targetEntity]);

  if (loading) return <div className="content"><div className="empty">Loading…</div></div>;

  if (error) {
    return (
      <div className="content">
        <div className="page-head"><div><h1>Website lead capture</h1></div></div>
        <div className="banner error">{error}</div>
      </div>
    );
  }

  const accepted = deliveries.filter((d) => d.outcome === 'accepted').length;
  const rejected = deliveries.filter(isRejected).length;

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <div style={{ fontSize: 12, marginBottom: 4 }}>
            <Link className="muted" to="/integrations">← Integrations</Link>
          </div>
          <h1>Website lead capture</h1>
          <p>
            The client keeps their own site and their own form. It POSTs each submission here
            over HTTPS and the lead lands in the CRM.
          </p>
        </div>
        {canEdit && (
          <button className="btn btn-primary" onClick={() => setCreating(true)}>
            New API key
          </button>
        )}
      </div>

      <div className="stat-row">
        <div className="stat">
          <div className="n">{accepted}</div>
          <div className="k">Accepted</div>
        </div>
        <div className="stat">
          <div className="n">{rejected}</div>
          <div className="k">Rejected</div>
        </div>
        <div className="stat">
          <div className="n">{keys.filter((k) => k.status === 'active').length}</div>
          <div className="k">Active keys</div>
        </div>
      </div>

      <section className="drawer-section">
        <h3>Endpoint</h3>
        <CopyRow value={CAPTURE_ENDPOINT} />
        <p className="muted" style={{ fontSize: 12 }}>
          HTTPS only. One POST per submission, <code>Content-Type: application/json</code>.
        </p>
      </section>

      <section className="drawer-section">
        <h3>API keys</h3>
        <KeyTable keys={keys} canEdit={canEdit} onChanged={load} />
      </section>

      {selectedKey && (
        <>
          <section className="drawer-section">
            <h3>Integration for one key</h3>
            <div className="toolbar">
              <select
                value={selectedKeyId}
                onChange={(e) => setSelectedKeyId(e.target.value)}
                style={{ width: 'auto', minWidth: 260 }}
              >
                {keys.map((key) => (
                  <option key={key.id} value={key.id}>
                    {key.label} · {key.kind} · {key.targetEntity}
                    {key.status === 'revoked' ? ' (revoked)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <PayloadContract fields={fields} entityKey={selectedKey.targetEntity} />
            <Snippets apiKey={selectedKey} fields={fields} />
          </section>

          <TestRequest apiKey={selectedKey} fields={fields} onSent={load} />
        </>
      )}

      <section className="drawer-section">
        <h3>Delivery log</h3>
        <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
          Every request that reached the endpoint, accepted or refused. This is what answers
          “we sent it and nothing arrived”.
        </p>
        <DeliveryLog deliveries={deliveries} keys={keys} />
      </section>

      {creating && (
        <NewKeyDialog
          entities={entities.filter((e) => e.publicForm?.enabled)}
          onClose={() => setCreating(false)}
          onCreated={async () => {
            await load();
          }}
        />
      )}
    </div>
  );
}

// --- small pieces ----------------------------------------------------------

function CopyRow({ value, small }: { value: string; small?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-row">
      <code style={{ fontSize: small ? 11 : 11.5 }}>{value}</code>
      <button
        className="btn btn-sm"
        onClick={() => {
          navigator.clipboard?.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

function KeyTable({
  keys,
  canEdit,
  onChanged,
}: {
  keys: ApiKey[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [error, setError] = useState<string | null>(null);

  async function revoke(key: ApiKey) {
    if (!confirm(`Revoke "${key.label}"? Any site using it stops sending immediately.`)) return;
    try {
      await api.revokeApiKey(key.id);
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <>
      {error && <div className="banner error">{error}</div>}
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th style={{ cursor: 'default' }}>Label</th>
              <th style={{ cursor: 'default' }}>Kind</th>
              <th style={{ cursor: 'default' }}>Key</th>
              <th style={{ cursor: 'default' }}>Writes to</th>
              <th style={{ cursor: 'default' }}>Allowed origins</th>
              <th style={{ cursor: 'default' }}>Limit</th>
              <th style={{ cursor: 'default' }}>Last used</th>
              <th style={{ cursor: 'default' }}></th>
            </tr>
          </thead>
          <tbody>
            {keys.map((key) => (
              <tr key={key.id}>
                <td>
                  <strong>{key.label}</strong>
                  {key.status === 'revoked' && (
                    <div><span className="badge red">revoked</span></div>
                  )}
                </td>
                <td>
                  <span className={`badge ${key.kind === 'secret' ? 'indigo' : 'blue'}`}>
                    {key.kind}
                  </span>
                  {key.requireSignature && <div className="muted" style={{ fontSize: 11 }}>HMAC required</div>}
                </td>
                <td><code style={{ fontSize: 11 }}>{key.maskedKey}</code></td>
                <td><span className="chip">{key.targetEntity}</span></td>
                <td className="muted" style={{ fontSize: 11.5 }}>
                  {key.allowedOrigins.length ? key.allowedOrigins.join(', ') : 'server-side only'}
                </td>
                <td>{key.rateLimitPerMinute}/min</td>
                <td className="muted">{key.lastUsedAt ? when(key.lastUsedAt) : 'never'}</td>
                <td style={{ textAlign: 'right' }}>
                  {canEdit && key.status === 'active' && (
                    <button className="btn btn-sm btn-danger" onClick={() => revoke(key)}>
                      Revoke
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function PayloadContract({
  fields,
  entityKey,
}: {
  fields: AvailableFormField[];
  entityKey: string;
}) {
  const allowed = fields.filter((f) => !f.blockedReason);
  const blocked = fields.filter((f) => f.blockedReason);

  return (
    <>
      <h4 style={{ fontSize: 12.5, margin: '14px 0 6px' }}>
        Fields this key may send → <code>{entityKey}</code>
      </h4>
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th style={{ cursor: 'default' }}>JSON key</th>
              <th style={{ cursor: 'default' }}>Type</th>
              <th style={{ cursor: 'default' }}>Required</th>
            </tr>
          </thead>
          <tbody>
            {allowed.map((field) => (
              <tr key={field.name}>
                <td><code>{field.name}</code></td>
                <td><span className="chip">{field.type}</span></td>
                <td>{field.requiredByConfig ? 'Yes' : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {blocked.length > 0 && (
        <>
          <h4 style={{ fontSize: 12.5, margin: '14px 0 4px' }}>Rejected if sent</h4>
          <p className="muted" style={{ fontSize: 11.5, marginTop: 0 }}>
            The endpoint returns 400 naming them rather than dropping them silently — their
            developer needs to know a field was ignored, or the client believes data is being
            captured when it is not.
          </p>
          {blocked.map((field) => (
            <div className="blocked-row" key={field.name}>
              <code>{field.name}</code>
              <span className="muted">{field.blockedReason}</span>
            </div>
          ))}
        </>
      )}
    </>
  );
}

function Snippets({ apiKey, fields }: { apiKey: ApiKey; fields: AvailableFormField[] }) {
  const [tab, setTab] = useState<'curl' | 'browser' | 'node' | 'php'>('curl');

  const sample = useMemo(() => {
    const out: Record<string, string> = {};
    for (const field of fields.filter((f) => !f.blockedReason).slice(0, 4)) {
      out[field.name] =
        field.type === 'phone'
          ? '+919000000000'
          : field.type === 'email'
            ? 'lead@example.com'
            : field.name === 'full_name'
              ? 'Lead Name'
              : 'value';
    }
    return out;
  }, [fields]);

  const body = JSON.stringify(sample, null, 2);
  const keyPlaceholder =
    apiKey.kind === 'publishable' ? apiKey.maskedKey.slice(0, 12) + '…' : 'YOUR_SECRET_KEY';

  const snippets = {
    curl: `curl -X POST ${CAPTURE_ENDPOINT} \\
  -H "Content-Type: application/json" \\
  -H "X-Api-Key: ${keyPlaceholder}" \\
  -d '${JSON.stringify(sample)}'`,

    browser: `// Runs in the visitor's browser. Use a PUBLISHABLE key only —
// anything here is visible in view-source.
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(form));

  const res = await fetch('${CAPTURE_ENDPOINT}', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': '${keyPlaceholder}',
    },
    body: JSON.stringify(data),
  });

  if (res.ok) {
    showThankYou();
  } else {
    const err = await res.json();
    console.error(err.message);   // 400/422 explain exactly what was wrong
    showError();
  }
});`,

    node: `// Runs on their server. Use a SECRET key. Never ship this to the browser.
const res = await fetch('${CAPTURE_ENDPOINT}', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-Api-Key': process.env.CRM_SECRET_KEY,
  },
  body: JSON.stringify(${body.replace(/\n/g, '\n  ')}),
});

if (!res.ok) {
  // Log and retry — never drop the lead because our API had a bad minute.
  console.error(await res.text());
}`,

    php: `<?php
// WordPress / plain PHP, server-side. Secret key from config, not in the page.
$payload = json_encode([
${Object.entries(sample)
  .map(([k, v]) => `  '${k}' => '${v}',`)
  .join('\n')}
]);

$ch = curl_init('${CAPTURE_ENDPOINT}');
curl_setopt($ch, CURLOPT_POST, true);
curl_setopt($ch, CURLOPT_POSTFIELDS, $payload);
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
curl_setopt($ch, CURLOPT_HTTPHEADER, [
  'Content-Type: application/json',
  'X-Api-Key: ' . CRM_SECRET_KEY,
]);
$response = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

if ($status !== 201) { error_log("CRM capture failed: $response"); }`,
  };

  return (
    <>
      <h4 style={{ fontSize: 12.5, margin: '18px 0 6px' }}>Snippet for their developer</h4>

      {apiKey.kind === 'publishable' ? (
        <div className="banner info">
          This is a <strong>publishable</strong> key — safe in browser JavaScript because it can
          only create a lead on <code>{apiKey.targetEntity}</code>, only from{' '}
          {apiKey.allowedOrigins.join(' or ')}, at {apiKey.rateLimitPerMinute}/min. It can never
          read anything.
        </div>
      ) : (
        <div className="banner info">
          This is a <strong>secret</strong> key — server-side only. If it appears in browser
          JavaScript, treat it as leaked and rotate it.
          {apiKey.requireSignature && ' This key also requires an HMAC signature over the body.'}
        </div>
      )}

      <div className="seg" style={{ marginBottom: 8 }}>
        <button className={tab === 'curl' ? 'on' : ''} onClick={() => setTab('curl')}>cURL</button>
        <button className={tab === 'browser' ? 'on' : ''} onClick={() => setTab('browser')}>Browser JS</button>
        <button className={tab === 'node' ? 'on' : ''} onClick={() => setTab('node')}>Node</button>
        <button className={tab === 'php' ? 'on' : ''} onClick={() => setTab('php')}>PHP</button>
      </div>

      <pre className="snippet">{snippets[tab]}</pre>
      <CopyRow value={snippets[tab]} small />
    </>
  );
}

function TestRequest({
  apiKey,
  fields,
  onSent,
}: {
  apiKey: ApiKey;
  fields: AvailableFormField[];
  onSent: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [result, setResult] = useState<Delivery | null>(null);
  const [busy, setBusy] = useState(false);
  const [includeBadField, setIncludeBadField] = useState(false);

  const allowed = fields.filter((f) => !f.blockedReason);

  async function send() {
    setBusy(true);
    setResult(null);
    try {
      const payload: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(values)) if (v !== '') payload[k] = v;
      // Lets you see a real 400 rather than trusting that it works.
      if (includeBadField) payload.owner_id = 'u2';
      setResult(await api.sendTestLead(apiKey.id, payload));
      onSent();
    } catch {
      // captureLead logs rather than throwing for caller-side failures.
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="drawer-section">
      <h3>Send a test request</h3>
      <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
        Goes through the real capture path — validation, field rules, audit log. A success
        creates an actual record.
      </p>

      <div className="card card-pad">
        <div className="form-grid">
          {allowed.slice(0, 6).map((field) => (
            <div className="form-field" key={field.name}>
              <label htmlFor={`t-${field.name}`}>
                {field.label}
                {field.requiredByConfig && <span className="req">*</span>}
              </label>
              <input
                id={`t-${field.name}`}
                type="text"
                value={values[field.name] ?? ''}
                placeholder={field.type === 'phone' ? '+919000000000' : ''}
                onChange={(e) => setValues((v) => ({ ...v, [field.name]: e.target.value }))}
              />
            </div>
          ))}
        </div>

        <label className="checkbox" style={{ fontSize: 12, marginTop: 10 }}>
          <input
            type="checkbox"
            checked={includeBadField}
            onChange={(e) => setIncludeBadField(e.target.checked)}
          />
          <span>Also send <code>owner_id</code> — to see the rejection an outsider gets</span>
        </label>

        <div className="form-actions">
          <button className="btn btn-primary" onClick={send} disabled={busy}>
            {busy ? 'Sending…' : 'Send test request'}
          </button>
        </div>

        {result && (
          <div className={`banner ${isRejected(result) ? 'error' : 'info'}`}>
            <strong>HTTP {result.httpStatus}</strong> · {OUTCOME[result.outcome].label}
            {result.error && <div style={{ marginTop: 4 }}>{result.error}</div>}
            {result.recordId && (
              <div style={{ marginTop: 4 }}>
                Created record{' '}
                <Link to={`/${result.targetEntity}/${result.recordId}`}>{result.recordId}</Link>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function DeliveryLog({ deliveries, keys }: { deliveries: Delivery[]; keys: ApiKey[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'rejected'>('all');

  const rows = filter === 'all' ? deliveries : deliveries.filter(isRejected);

  return (
    <>
      <div className="toolbar">
        <div className="seg">
          <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
            All ({deliveries.length})
          </button>
          <button className={filter === 'rejected' ? 'on' : ''} onClick={() => setFilter('rejected')}>
            Rejected ({deliveries.filter(isRejected).length})
          </button>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="card"><div className="empty">Nothing yet.</div></div>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th style={{ cursor: 'default' }}>When</th>
                <th style={{ cursor: 'default' }}>Key</th>
                <th style={{ cursor: 'default' }}>Origin</th>
                <th style={{ cursor: 'default' }}>Result</th>
                <th style={{ cursor: 'default' }}>HTTP</th>
                <th style={{ cursor: 'default' }}></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((delivery) => {
                const key = keys.find((k) => k.id === delivery.keyId);
                const outcome = OUTCOME[delivery.outcome];
                return (
                  <Fragment key={delivery.id}>
                    <tr>
                      <td className="muted">{when(delivery.at)}</td>
                      <td>{key?.label ?? delivery.keyId}</td>
                      <td className="muted" style={{ fontSize: 11.5 }}>{delivery.origin}</td>
                      <td><span className={`badge ${outcome.color}`}>{outcome.label}</span></td>
                      <td>{delivery.httpStatus}</td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          className="btn btn-sm"
                          onClick={() => setOpen(open === delivery.id ? null : delivery.id)}
                        >
                          {open === delivery.id ? 'Hide' : 'Payload'}
                        </button>
                      </td>
                    </tr>
                    {open === delivery.id && (
                      <tr>
                        <td colSpan={6} style={{ background: 'var(--surface-2)' }}>
                          {delivery.error && (
                            <div className="provider-detail is-error" style={{ marginBottom: 8 }}>
                              {delivery.error}
                            </div>
                          )}
                          <pre className="snippet">{JSON.stringify(delivery.payload, null, 2)}</pre>
                          {delivery.recordId && (
                            <Link to={`/${delivery.targetEntity}/${delivery.recordId}`}>
                              View created record →
                            </Link>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function NewKeyDialog({
  entities,
  onClose,
  onCreated,
}: {
  entities: EntityConfig[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState<ApiKey['kind']>('publishable');
  const [targetEntity, setTargetEntity] = useState(entities[0]?.key ?? '');
  const [origins, setOrigins] = useState('');
  const [rateLimit, setRateLimit] = useState(10);
  const [requireSignature, setRequireSignature] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plaintext, setPlaintext] = useState<string | null>(null);
  const [signingSecret, setSigningSecret] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.createApiKey({
        label,
        kind,
        targetEntity,
        allowedOrigins: origins
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
        rateLimitPerMinute: rateLimit,
        requireSignature,
      });
      setPlaintext(result.plaintext);
      setSigningSecret(result.signingSecret ?? null);
      onCreated();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={plaintext ? undefined : onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{plaintext ? 'Copy this key now' : 'New API key'}</h2>
          {!plaintext && <button className="btn btn-sm" onClick={onClose}>Close</button>}
        </div>
        <div className="modal-body">
          {plaintext ? (
            <>
              <div className="banner error">
                This is the only time the full key is shown. We store a hash — there is no way
                to display it again. If it is lost, revoke it and issue a new one.
              </div>
              <CopyRow value={plaintext} />
              {signingSecret && (
                <>
                  <h4 style={{ fontSize: 12.5, margin: '14px 0 6px' }}>Signing secret</h4>
                  <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
                    Sign each request: HMAC-SHA256 of <code>{'{timestamp}.{raw body}'}</code> with
                    this secret, sent as <code>X-Signature</code> (hex) with{' '}
                    <code>X-Timestamp</code> (unix seconds, within 5 minutes). Also shown once.
                  </p>
                  <CopyRow value={signingSecret} />
                </>
              )}
              <div className="form-actions">
                <button className="btn btn-primary" onClick={onClose}>
                  I have copied it
                </button>
              </div>
            </>
          ) : (
            <>
              {error && <div className="banner error">{error}</div>}

              <div className="form-field">
                <label>Label</label>
                <input
                  type="text"
                  value={label}
                  placeholder="e.g. Demo Fitness — website form"
                  onChange={(e) => setLabel(e.target.value)}
                />
                <div className="hint">Names the key in the delivery log. Make it obvious whose it is.</div>
              </div>

              <div className="form-field">
                <label>Kind</label>
                <select value={kind} onChange={(e) => setKind(e.target.value as ApiKey['kind'])}>
                  <option value="publishable">Publishable — for browser JavaScript</option>
                  <option value="secret">Secret — server-side only</option>
                </select>
                <div className="hint">
                  {kind === 'publishable'
                    ? 'Visible in page source, so it is create-only and must be locked to an origin.'
                    : 'Never put this in frontend code. Optionally require an HMAC signature.'}
                </div>
              </div>

              <div className="form-field">
                <label>Writes to</label>
                <select value={targetEntity} onChange={(e) => setTargetEntity(e.target.value)}>
                  {entities.map((entity) => (
                    <option key={entity.key} value={entity.key}>{entity.labelPlural}</option>
                  ))}
                </select>
                <div className="hint">One key, one entity. A key can never write anywhere else.</div>
              </div>

              {kind === 'publishable' && (
                <div className="form-field">
                  <label>Allowed origins</label>
                  <input
                    type="text"
                    value={origins}
                    placeholder="https://client.example.in, https://www.client.example.in"
                    onChange={(e) => setOrigins(e.target.value)}
                  />
                  <div className="hint">
                    Comma separated, https, no trailing slash. Required — a browser key without
                    an allowlist is open to anyone.
                  </div>
                </div>
              )}

              {kind === 'secret' && (
                <label className="checkbox" style={{ fontSize: 12.5, marginBottom: 12 }}>
                  <input
                    type="checkbox"
                    checked={requireSignature}
                    onChange={(e) => setRequireSignature(e.target.checked)}
                  />
                  <span>Require HMAC signature over the request body</span>
                </label>
              )}

              <div className="form-field">
                <label>Rate limit (per minute)</label>
                <input
                  type="number"
                  value={rateLimit}
                  onChange={(e) => setRateLimit(Number(e.target.value))}
                />
              </div>

              <div className="form-actions">
                <button className="btn" onClick={onClose}>Cancel</button>
                <button className="btn btn-primary" onClick={create} disabled={busy}>
                  {busy ? 'Creating…' : 'Create key'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

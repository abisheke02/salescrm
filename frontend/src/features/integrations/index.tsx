/**
 * features/integrations/ - Where connections to Meta and other third-party
 * tools are found, configured and checked.
 *
 * Three things this page has to get right:
 *
 *   1. HONEST STATUS. "Connected" must mean messages actually flow. A Meta
 *      connection whose business verification is still pending is NOT ready,
 *      and saying so here is worth more than a green tick that lies.
 *
 *   2. SECRETS STAY MASKED. The server returns at most the last four
 *      characters. Posting a masked value back means "unchanged" - it is never
 *      written literally.
 *
 *   3. THE EXTERNAL WORK IS VISIBLE. Most of what makes a Meta integration work
 *      happens in Meta's UI, not ours. Those steps are listed rather than left
 *      for someone to discover when leads silently fail to arrive.
 */

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage, session } from '../../services/api';
import type {
  Connection,
  ConnectionStatus,
  ExternalForm,
  ProviderManifest,
} from '../../types';

const STATUS_LABEL: Record<ConnectionStatus, { text: string; color: string }> = {
  connected: { text: 'Connected', color: 'green' },
  disconnected: { text: 'Not connected', color: 'slate' },
  pending_verification: { text: 'Pending verification', color: 'amber' },
  error: { text: 'Error', color: 'red' },
  token_expiring: { text: 'Token expiring', color: 'amber' },
};

function timeAgo(iso?: string): string {
  if (!iso) return 'never';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

export default function IntegrationsPage() {
  const [providers, setProviders] = useState<ProviderManifest[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [externalForms, setExternalForms] = useState<ExternalForm[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const role = session.getActor().role;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [p, c, x] = await Promise.all([
        api.listProviders(),
        api.listConnections(),
        api.listExternalForms(),
      ]);
      setProviders(p);
      setConnections(c);
      setExternalForms(x);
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
        <div className="page-head">
          <div>
            <h1>Integrations</h1>
          </div>
        </div>
        <div className="banner error">{error}</div>
      </div>
    );
  }

  const connection = connections.find((c) => c.id === selected) ?? null;
  const provider = connection
    ? providers.find((p) => p.key === connection.provider) ?? null
    : null;

  const byCategory = [
    { key: 'lead-source', label: 'Lead sources' },
    { key: 'messaging', label: 'Messaging' },
    { key: 'email', label: 'Email' },
    { key: 'data', label: 'Data' },
  ] as const;

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Integrations</h1>
          <p>Connections to Meta and other third-party tools, and what each one is doing.</p>
        </div>
      </div>

      {role !== 'admin' && (
        <div className="banner info">
          You are acting as <strong>{role}</strong>. Connection settings are read-only —
          only an admin can save credentials or disconnect.
        </div>
      )}

      {byCategory.map((category) => {
        const items = providers.filter((p) => p.category === category.key);
        if (items.length === 0) return null;

        return (
          <section key={category.key} style={{ marginBottom: 22 }}>
            <h2 style={{ fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-3)', margin: '0 0 10px' }}>
              {category.label}
            </h2>
            <div className="provider-grid">
              {items.map((manifest) => {
                const conn = connections.find((c) => c.provider === manifest.key);
                const status = conn ? STATUS_LABEL[conn.status] : STATUS_LABEL.disconnected;
                const formCount = externalForms.filter(
                  (f) => f.connectionId === conn?.id,
                ).length;

                return (
                  <div className="card card-pad provider-card" key={manifest.key}>
                    <div className="provider-head">
                      <div>
                        <strong>{manifest.name}</strong>
                        <div className="muted" style={{ fontSize: 11.5 }}>{manifest.vendor}</div>
                      </div>
                      <span className={`badge ${status.color}`}>{status.text}</span>
                    </div>

                    <p className="muted provider-summary">{manifest.summary}</p>

                    {conn?.statusDetail && (
                      <p className={`provider-detail ${conn.status === 'error' ? 'is-error' : ''}`}>
                        {conn.statusDetail}
                      </p>
                    )}

                    <div className="provider-meta">
                      {conn?.recordsIngested !== undefined && (
                        <span className="chip">{conn.recordsIngested} leads in</span>
                      )}
                      {conn?.lastSyncAt && <span className="chip">synced {timeAgo(conn.lastSyncAt)}</span>}
                      {formCount > 0 && <span className="chip">{formCount} forms</span>}
                      {manifest.key === 'native-forms' && (
                        <Link className="chip" to="/forms">go to form builder →</Link>
                      )}
                      {manifest.key === 'website-api' && (
                        <Link className="chip" to="/integrations/website">keys &amp; snippets →</Link>
                      )}
                    </div>

                    {manifest.key === 'website-api' ? (
                      <Link className="btn btn-sm" to="/integrations/website">
                        Set up website capture
                      </Link>
                    ) : conn ? (
                      <button className="btn btn-sm" onClick={() => setSelected(conn.id)}>
                        {manifest.configFields.length === 0 ? 'Details' : 'Manage'}
                      </button>
                    ) : (
                      <button className="btn btn-sm" disabled title="Connect flow is Phase 2">
                        Connect
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      {connection && provider && (
        <ConnectionDrawer
          connection={connection}
          provider={provider}
          externalForms={externalForms.filter((f) => f.connectionId === connection.id)}
          canEdit={role === 'admin'}
          onClose={() => setSelected(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}

// --- drawer ----------------------------------------------------------------

interface DrawerProps {
  connection: Connection;
  provider: ProviderManifest;
  externalForms: ExternalForm[];
  canEdit: boolean;
  onClose: () => void;
  onChanged: () => void;
}

function ConnectionDrawer({
  connection,
  provider,
  externalForms,
  canEdit,
  onClose,
  onChanged,
}: DrawerProps) {
  const [values, setValues] = useState<Record<string, string>>(connection.config);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; detail: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await api.saveConnection(connection.id, values);
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    setTest(null);
    try {
      setTest(await api.testConnection(connection.id));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setTesting(false);
    }
  }

  async function handleDisconnect() {
    if (!confirm(`Disconnect "${connection.label}"? Stored credentials are cleared.`)) return;
    try {
      await api.disconnect(connection.id);
      onChanged();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function copy(text: string, key: string) {
    navigator.clipboard?.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 1500);
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>{provider.name}</h2>
            <div className="muted" style={{ fontSize: 12 }}>{connection.label}</div>
          </div>
          <button className="btn btn-sm" onClick={onClose}>Close</button>
        </div>

        <div className="modal-body">
          {error && <div className="banner error">{error}</div>}
          {test && (
            <div className={`banner ${test.ok ? 'info' : 'error'}`}>
              {test.ok ? '✓ ' : '✗ '}
              {test.detail}
            </div>
          )}

          <section className="drawer-section">
            <h3>What this connection can do</h3>
            <ul className="tick-list">
              {provider.capabilities.map((cap) => (
                <li key={cap}>{cap}</li>
              ))}
            </ul>
          </section>

          {provider.externalSteps && (
            <section className="drawer-section">
              <h3>Steps that happen in {provider.vendor}, not here</h3>
              <ol className="step-list">
                {provider.externalSteps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              {provider.docsUrl && (
                <a className="muted" style={{ fontSize: 12 }} href={provider.docsUrl} target="_blank" rel="noreferrer">
                  {provider.vendor} documentation →
                </a>
              )}
            </section>
          )}

          {connection.webhookUrl && (
            <section className="drawer-section">
              <h3>Webhook</h3>
              <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
                Paste this callback URL and the verify token into the provider. Every
                inbound payload is signature-checked and anything unverified is rejected.
              </p>
              <div className="copy-row">
                <code>{connection.webhookUrl}</code>
                <button className="btn btn-sm" onClick={() => copy(connection.webhookUrl!, 'hook')}>
                  {copied === 'hook' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </section>
          )}

          {provider.configFields.length > 0 && (
            <section className="drawer-section">
              <h3>Connection details</h3>
              <div className="form-grid">
                {provider.configFields.map((field) => {
                  const value = values[field.name] ?? '';
                  const isSecret = field.kind === 'secret';
                  return (
                    <div className="form-field" key={field.name}>
                      <label htmlFor={`cfg-${field.name}`}>
                        {field.label}
                        {field.required && <span className="req">*</span>}
                      </label>

                      {field.kind === 'select' ? (
                        <select
                          id={`cfg-${field.name}`}
                          value={value}
                          disabled={!canEdit}
                          onChange={(e) =>
                            setValues((v) => ({ ...v, [field.name]: e.target.value }))
                          }
                        >
                          {(field.options ?? []).map((option) => (
                            <option key={option} value={option}>{option}</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id={`cfg-${field.name}`}
                          type="text"
                          value={value}
                          readOnly={field.kind === 'readonly' || !canEdit}
                          onChange={(e) =>
                            setValues((v) => ({ ...v, [field.name]: e.target.value }))
                          }
                        />
                      )}

                      {isSecret && (
                        <div className="hint">
                          Masked. Leave as-is to keep the stored value; type a new one to replace it.
                        </div>
                      )}
                      {field.help && !isSecret && <div className="hint">{field.help}</div>}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <section className="drawer-section">
            <h3>Status</h3>
            <dl style={{ margin: 0 }}>
              <div className="field-row"><dt>Connected</dt><dd>{connection.connectedAt ? new Date(connection.connectedAt).toLocaleDateString('en-IN') : '—'}</dd></div>
              <div className="field-row"><dt>Last sync</dt><dd>{timeAgo(connection.lastSyncAt)}</dd></div>
              <div className="field-row"><dt>Token expires</dt><dd>{connection.tokenExpiresAt ? new Date(connection.tokenExpiresAt).toLocaleDateString('en-IN') : '—'}</dd></div>
              <div className="field-row"><dt>Scopes</dt><dd>{connection.scopes?.length ? connection.scopes.join(', ') : '—'}</dd></div>
            </dl>
          </section>

          {externalForms.length > 0 && (
            <section className="drawer-section">
              <h3>Forms on this connection</h3>
              <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
                Built in {provider.vendor}, imported here. Map their fields in{' '}
                <Link to="/forms">Forms → Meta Instant Forms</Link>.
              </p>
              {externalForms.map((form) => (
                <div className="copy-row" key={form.id}>
                  <span>
                    {form.name}
                    {!form.mappingComplete && (
                      <span className="badge amber" style={{ marginLeft: 8 }}>mapping incomplete</span>
                    )}
                  </span>
                  <span className="muted">{form.leadsLast30d} leads / 30d</span>
                </div>
              ))}
            </section>
          )}

          <div className="form-actions">
            {canEdit && connection.status !== 'disconnected' && (
              <button className="btn btn-danger" onClick={handleDisconnect}>Disconnect</button>
            )}
            <button className="btn" onClick={handleTest} disabled={testing}>
              {testing ? 'Testing…' : 'Test connection'}
            </button>
            {canEdit && provider.configFields.length > 0 && (
              <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

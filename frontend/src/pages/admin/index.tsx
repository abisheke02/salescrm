/**
 * pages/admin/ - Configuration UI: entities, roles, workflows, audit.
 *
 * The highest-privilege UI in the product. Admin-only, and every screen here
 * has a server-side permission check behind it - never rely on the route being
 * hidden.
 *
 * This is currently read-only: it shows the loaded entity configs, their
 * resolved fields, permissions and public-form settings, plus the audit log.
 * The field editor and role editor are Phase 1 / Phase 4 work.
 */

import { useEffect, useState } from 'react';
import { humanize } from '../../components/DynamicForm';
import { api, session } from '../../services/api';
import type { AuditEntry, EntityConfig } from '../../types';

export default function AdminPage() {
  const [configs, setConfigs] = useState<EntityConfig[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [selected, setSelected] = useState<string>('');

  const role = session.getActor().role;

  useEffect(() => {
    api.listEntities().then((list) => {
      setConfigs(list);
      setSelected((current) => current || list[0]?.key || '');
    });
    // An agent who lands here gets a 403; the page already shows "Not permitted".
    api.listAudit().then(setAudit).catch(() => setAudit([]));
  }, []);

  if (role !== 'admin' && role !== 'manager') {
    return (
      <div className="content">
        <div className="banner error">
          Not permitted. Switch the acting user in the header to an admin to view this.
        </div>
      </div>
    );
  }

  const config = configs.find((c) => c.key === selected);

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Admin</h1>
          <p>
            Entity configs loaded at boot. Read-only for now — the field editor and role
            editor are Phase 1 / Phase 4.
          </p>
        </div>
      </div>

      <div className="banner info">
        Adding a vertical means dropping a YAML file into{' '}
        <code>backend/src/config/entities/</code>. No new table, no new route, no new page
        component. Everything below is rendered from config.
      </div>

      <div className="toolbar">
        {configs.map((entity) => (
          <button
            key={entity.key}
            className={`btn btn-sm${entity.key === selected ? ' btn-primary' : ''}`}
            onClick={() => setSelected(entity.key)}
          >
            {entity.labelPlural}
          </button>
        ))}
      </div>

      {config && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card card-pad">
            <h3 style={{ fontSize: 13, margin: '0 0 4px' }}>
              {config.key} <span className="chip">v{config.version}</span>
              {config.extends && (
                <span className="chip" style={{ marginLeft: 6 }}>
                  extends {config.extends}
                </span>
              )}
            </h3>
            <p className="muted" style={{ fontSize: 12.5, margin: '0 0 14px' }}>
              {config.description}
            </p>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th style={{ cursor: 'default' }}>Field</th>
                    <th style={{ cursor: 'default' }}>Type</th>
                    <th style={{ cursor: 'default' }}>Required</th>
                    <th style={{ cursor: 'default' }}>In list</th>
                    <th style={{ cursor: 'default' }}>Public form</th>
                    <th style={{ cursor: 'default' }}>Validation</th>
                  </tr>
                </thead>
                <tbody>
                  {config.fields.map((field) => {
                    const writable = config.publicForm?.writableFields.includes(field.name);
                    return (
                      <tr key={field.name}>
                        <td>
                          <strong>{field.label}</strong>
                          <div className="muted" style={{ fontSize: 11.5 }}>
                            {field.name}
                          </div>
                        </td>
                        <td>
                          <span className="chip">{field.type}</span>
                        </td>
                        <td>{field.required ? 'Yes' : '—'}</td>
                        <td>{field.showInList ? 'Yes' : '—'}</td>
                        <td>
                          {writable ? (
                            <span className="badge green">writable</span>
                          ) : (
                            <span className="muted">blocked</span>
                          )}
                        </td>
                        <td className="muted" style={{ fontSize: 11.5 }}>
                          {field.options
                            ? `${field.options.length} options`
                            : field.validation
                              ? JSON.stringify(field.validation)
                              : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <div className="card card-pad">
              <h3 style={{ fontSize: 13, margin: '0 0 10px' }}>Pipeline</h3>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {config.pipeline.stages.map((stage) => (
                  <span key={stage.value} className={`badge ${stage.color}`}>
                    {stage.label}
                    {stage.terminal ? ' ·' : ''}
                  </span>
                ))}
              </div>
              <p className="muted" style={{ fontSize: 11.5, marginBottom: 0 }}>
                Driven by the <code>{config.pipeline.field}</code> field. · marks a terminal
                stage.
              </p>
            </div>

            <div className="card card-pad">
              <h3 style={{ fontSize: 13, margin: '0 0 10px' }}>Permissions</h3>
              <dl style={{ margin: 0 }}>
                {(['create', 'read', 'update', 'delete'] as const).map((action) => (
                  <div className="field-row" key={action} style={{ gridTemplateColumns: '90px 1fr' }}>
                    <dt>{humanize(action)}</dt>
                    <dd>{config.permissions[action].join(', ')}</dd>
                  </div>
                ))}
                {config.permissions.scope && (
                  <div className="field-row" style={{ gridTemplateColumns: '90px 1fr' }}>
                    <dt>Scope</dt>
                    <dd>
                      {Object.entries(config.permissions.scope)
                        .map(([r, s]) => `${r}: ${s}`)
                        .join(', ')}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          </div>
        </div>
      )}

      <h2 style={{ fontSize: 15, margin: '26px 0 10px' }}>Audit log</h2>
      <div className="card">
        {audit.length === 0 ? (
          <div className="empty">
            Nothing yet. Create or edit a record and it appears here with who, what and when.
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th style={{ cursor: 'default' }}>When</th>
                  <th style={{ cursor: 'default' }}>Actor</th>
                  <th style={{ cursor: 'default' }}>Action</th>
                  <th style={{ cursor: 'default' }}>Entity</th>
                  <th style={{ cursor: 'default' }}>Summary</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((entry) => (
                  <tr key={entry.id}>
                    <td className="muted">{new Date(entry.at).toLocaleTimeString('en-IN')}</td>
                    <td>{entry.actor}</td>
                    <td>
                      <span className="chip">{entry.action}</span>
                    </td>
                    <td className="muted">{entry.entityKey}</td>
                    <td>{entry.summary}</td>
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

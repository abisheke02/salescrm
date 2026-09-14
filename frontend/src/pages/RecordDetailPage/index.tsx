/**
 * pages/RecordDetailPage/ - Single record view. Generic across entities.
 *
 * Route: /:entityKey/:id
 *
 * The activity timeline is built from the audit log - one source of truth, no
 * separate client-side activity list.
 *
 * The WhatsApp panel is a placeholder until Phase 2. It shows the 24-hour
 * session-window rule explicitly rather than letting a user compose a message
 * that will fail at send time.
 */

import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { DynamicForm, humanize } from '../../components/DynamicForm';
import { allowedNextStages, DetailView, StageBadge } from '../../components/views';
import { useToast } from '../../components/Toast';
import { api, errorMessage, flatten, isApiError, session } from '../../services/api';
import type {
  AuditEntry,
  CrmRecord,
  EntityConfig,
  FieldConfig,
  RecordPayload,
  User,
} from '../../types';

export default function RecordDetailPage() {
  const { entityKey = '', id = '' } = useParams();
  const navigate = useNavigate();

  const [config, setConfig] = useState<EntityConfig | null>(null);
  const [record, setRecord] = useState<CrmRecord | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const toast = useToast();
  const role = session.getActor().role;

  const load = useCallback(async () => {
    setError(null);
    try {
      const [schema, found, allUsers, log] = await Promise.all([
        api.getSchema(entityKey),
        api.get(entityKey, id),
        api.listUsers(),
        // Ask the server for THIS record's history only. Fetching the whole log
        // and filtering here would leak other people's records to the browser.
        api.listAudit(id, entityKey),
      ]);
      setConfig(schema);
      setRecord(found);
      setUsers(allUsers);
      setAudit(log);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [entityKey, id]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSave(payload: RecordPayload) {
    if (!config) return;
    setSaving(true);
    setFormErrors({});
    try {
      await api.update(config.key, id, payload);
      setEditing(false);
      toast.success('Changes saved');
      await load();
    } catch (err) {
      if (isApiError(err) && err.fields) setFormErrors(err.fields);
      else setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!config) return;
    if (!confirm('Delete this record? This is audited.')) return;
    try {
      await api.remove(config.key, id);
      // handleDelete is defined above the null guard, so read it defensively.
      toast.success(`${record?.full_name ?? 'Record'} deleted`);
      navigate(`/${config.key}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (error) {
    return (
      <div className="content">
        <div className="banner error">{error}</div>
        <Link className="btn" to={`/${entityKey}`}>
          Back to list
        </Link>
      </div>
    );
  }

  if (!config || !record) {
    return (
      <div className="content">
        <div className="empty">Loading…</div>
      </div>
    );
  }

  // The stage dropdown offers only legal next stages, so a user is never shown
  // a move the server is going to reject. The server still enforces it - this
  // is UX, not the control.
  const allowed = allowedNextStages(config, record.status);
  const editableFields: FieldConfig[] = config.fields.map((field) =>
    field.pipelineStage
      ? {
          ...field,
          options: [record.status, ...allowed],
        }
      : field,
  );
  const terminal = config.pipeline.transitions?.enforce && allowed.length === 0;

  const canUpdate = config.permissions.update.includes(role);
  const canDelete = config.permissions.delete.includes(role);
  const created = new Date(record.created_at);

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <div style={{ fontSize: 12, marginBottom: 4 }}>
            <Link className="muted" to={`/${config.key}`}>
              ← {config.labelPlural}
            </Link>
          </div>
          <h1>{record.full_name}</h1>
          <p>
            <StageBadge config={config} value={record.status} /> · {record.phone} ·{' '}
            {humanize(record.source)} · created {created.toLocaleDateString('en-IN')}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {canUpdate && !editing && (
            <button className="btn" onClick={() => setEditing(true)}>
              Edit
            </button>
          )}
          {canDelete && (
            <button className="btn btn-danger" onClick={handleDelete}>
              Delete
            </button>
          )}
        </div>
      </div>

      {terminal && (
        <div className="banner info">
          This record is in a terminal stage. Reopening it is a deliberate admin action,
          not a stage change — so no onward stages are offered.
        </div>
      )}

      <div className="detail-grid">
        <div className="card card-pad">
          {editing ? (
            <DynamicForm
              fields={editableFields}
              initial={flatten(record)}
              users={users}
              serverErrors={formErrors}
              busy={saving}
              submitLabel="Save changes"
              onSubmit={handleSave}
              onCancel={() => setEditing(false)}
            />
          ) : (
            <DetailView config={config} record={record} users={users} />
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card card-pad">
            <h3 style={{ fontSize: 13, margin: '0 0 12px' }}>Activity</h3>
            {audit.length === 0 ? (
              <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>
                No activity in this session. The timeline is built from the audit log, so
                it starts empty against seeded data.
              </p>
            ) : (
              <div className="timeline">
                {audit.map((entry) => (
                  <div className="timeline-item" key={entry.id}>
                    <div className="timeline-dot" />
                    <div>
                      <div>{entry.summary}</div>
                      <div className="when">
                        {entry.actor} · {new Date(entry.at).toLocaleTimeString('en-IN')}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card card-pad">
            <h3 style={{ fontSize: 13, margin: '0 0 8px' }}>WhatsApp</h3>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 0 }}>
              Phase 2. Outside Meta's 24-hour session window only approved templates can be
              sent, so this panel will show which are available rather than failing at send
              time.
            </p>
            {config.whatsapp?.onCreate && (
              <div style={{ fontSize: 12.5 }}>
                <div className="muted" style={{ marginBottom: 4 }}>
                  Configured on create:
                </div>
                <span className="chip">{config.whatsapp.onCreate.template}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

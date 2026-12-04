/**
 * pages/RecordDetailPage/ - Single record view. Generic across entities.
 *
 * Route: /:entityKey/:id
 *
 * The history timeline is built from the audit log - one source of truth, no
 * separate client-side activity list. Calls, meetings and notes are a separate,
 * append-only log (services/notes.ts) because they are what was said, not what
 * was edited.
 *
 * Related records (an account's contacts, deals, orders, invoices) come from
 * one server call that finds every lookup pointing here - no per-entity code.
 *
 * The WhatsApp panel is a placeholder until Phase 2. It shows the 24-hour
 * session-window rule explicitly rather than letting a user compose a message
 * that will fail at send time.
 */

import { useColumns } from '../../components/views/ColumnPicker';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { DynamicForm, humanize } from '../../components/DynamicForm';
import {
  allowedNextStages,
  DetailView,
  StageBadge,
  ValueCell,
} from '../../components/views';
import { useToast } from '../../components/Toast';
import { api, errorMessage, flatten, isApiError, session } from '../../services/api';
import type {
  AuditEntry,
  CrmRecord,
  EntityConfig,
  FieldConfig,
  Note,
  NoteKind,
  RecordPayload,
  RelatedGroup,
  User,
} from '../../types';

const KIND_LABEL: Record<NoteKind, string> = {
  call: 'Call',
  meeting: 'Meeting',
  email: 'Email',
  note: 'Note',
};

/** Today in the browser's own calendar, not UTC's. */
function today(): string {
  return new Date().toLocaleDateString('en-CA');
}

export default function RecordDetailPage() {
  const { entityKey = '', id = '' } = useParams();
  const navigate = useNavigate();

  const [config, setConfig] = useState<EntityConfig | null>(null);
  const [record, setRecord] = useState<CrmRecord | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [related, setRelated] = useState<RelatedGroup[]>([]);
  const [converting, setConverting] = useState(false);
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
      // Secondary panels: a failure here must not hide the record itself.
      const [noteList, groups] = await Promise.all([
        schema.notes?.enabled ? api.listNotes(entityKey, id).catch(() => []) : Promise.resolve([]),
        api.related(entityKey, id).catch(() => []),
      ]);
      setNotes(noteList);
      setRelated(groups);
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

  async function handleConvert() {
    if (!config) return;
    if (!confirm('Convert this lead? It creates the account, contact and deal, and marks the lead won.'))
      return;
    setConverting(true);
    setError(null);
    try {
      const result = await api.convert(config.key, id);
      toast.success(`Created ${result.created.map((c) => c.label.toLowerCase()).join(', ')}`);
      const deal = result.created[result.created.length - 1];
      if (deal) navigate(`/${deal.entity}/${deal.id}`);
      else await load();
    } catch (err) {
      // Field errors here belong to the new records, not this form: show them as a list.
      if (isApiError(err) && err.fields) {
        setError(`Could not convert: ${Object.values(err.fields).join('; ')}`);
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setConverting(false);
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
  const canConvert =
    canUpdate &&
    !!config.convert &&
    record.status !== config.convert.setStatus &&
    (config.convert.fromStatus
      ? config.convert.fromStatus.includes(record.status)
      : !config.pipeline.stages.find((s) => s.value === record.status)?.terminal);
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
          {canConvert && !editing && (
            <button className="btn btn-primary" onClick={handleConvert} disabled={converting}>
              {converting ? 'Converting…' : (config.convert?.label ?? 'Convert')}
            </button>
          )}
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
              links={record.links}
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
          {config.notes?.enabled && (
            <NotesPanel
              entityKey={config.key}
              recordId={id}
              notes={notes}
              onAdded={load}
            />
          )}

          <div className="card card-pad">
            <h3 style={{ fontSize: 13, margin: '0 0 12px' }}>History</h3>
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
                        {entry.actor} ·{' '}
                        {new Date(entry.at).toLocaleString('en-IN', {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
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

      {related.map((group) => (
        <RelatedTable
          key={`${group.entity}.${group.field}`}
          group={group}
          users={users}
          parentId={id}
          parentName={record.full_name}
        />
      ))}
    </div>
  );
}

/** Log a call, meeting, email or note, and list what has been logged. */
function NotesPanel({
  entityKey,
  recordId,
  notes,
  onAdded,
}: {
  entityKey: string;
  recordId: string;
  notes: Note[];
  onAdded: () => Promise<void>;
}) {
  const [kind, setKind] = useState<NoteKind>('call');
  const [doneOn, setDoneOn] = useState(today());
  const [body, setBody] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const toast = useToast();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!body.trim()) {
      setErrors({ body: 'Write what happened and what is next' });
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      await api.addNote(entityKey, recordId, {
        kind,
        done_on: doneOn,
        body: body.trim(),
        ...(next ? { next_follow_up: next } : {}),
      });
      setBody('');
      setNext('');
      toast.success(`${KIND_LABEL[kind]} logged`);
      await onAdded();
    } catch (err) {
      if (isApiError(err) && err.fields) setErrors(err.fields);
      else setErrors({ body: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card card-pad">
      <h3 style={{ fontSize: 13, margin: '0 0 12px' }}>Calls, meetings and notes</h3>
      <form className="note-form" onSubmit={submit} noValidate>
        <div className="note-kinds" role="radiogroup" aria-label="Kind">
          {(Object.keys(KIND_LABEL) as NoteKind[]).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              className={`chip${kind === k ? ' active' : ''}`}
              onClick={() => setKind(k)}
            >
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
        <label htmlFor="note-body" className="sr-only">
          What happened, and what is next
        </label>
        <textarea
          id="note-body"
          placeholder="What happened, and what is next?"
          value={body}
          maxLength={5000}
          onChange={(e) => setBody(e.target.value)}
        />
        {errors.body && <div className="err">{errors.body}</div>}
        <div className="note-dates">
          <label>
            Done on
            <input type="date" value={doneOn} onChange={(e) => setDoneOn(e.target.value)} />
          </label>
          <label>
            Next follow-up
            <input type="date" value={next} onChange={(e) => setNext(e.target.value)} />
          </label>
        </div>
        {(errors.done_on || errors.next_follow_up || errors.kind) && (
          <div className="err">{errors.done_on ?? errors.next_follow_up ?? errors.kind}</div>
        )}
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? 'Saving…' : `Log ${KIND_LABEL[kind].toLowerCase()}`}
        </button>
      </form>

      {notes.length === 0 ? (
        <p className="muted" style={{ fontSize: 12.5, margin: '12px 0 0' }}>
          Nothing logged yet.
        </p>
      ) : (
        <div className="timeline" style={{ marginTop: 14 }}>
          {notes.map((note) => (
            <div className="timeline-item" key={note.id}>
              <div className="timeline-dot" />
              <div>
                <div>
                  <strong>{KIND_LABEL[note.kind]}</strong> · {note.body}
                </div>
                <div className="when">
                  {note.author_name} · {new Date(note.done_on).toLocaleDateString('en-IN')}
                  {note.next_follow_up &&
                    ` · follow up ${new Date(note.next_follow_up).toLocaleDateString('en-IN')}`}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Records of another type linked to this one, with a pre-linked "+ Add". */
/** Columns on every linked table, filled or not, so all of them share one grid. */
const SLOTS = 5;

function RelatedTable({
  group,
  users,
  parentId,
  parentName,
}: {
  group: RelatedGroup;
  users: User[];
  parentId: string;
  parentName: string;
}) {
  const [config, setConfig] = useState<EntityConfig | null>(null);
  useEffect(() => {
    api.getSchema(group.entity).then(setConfig).catch(() => setConfig(null));
  }, [group.entity]);

  const role = session.getActor().role;
  const canCreate = config?.permissions.create.includes(role);
  // The columns this user picked for that list (Columns button), minus the link
  // back to this record; five at most so the card stays readable.
  const { columns: chosen } = useColumns(config);
  const columns = chosen.filter((f) => f.name !== group.field).slice(0, SLOTS);
  const pad = Array.from({ length: SLOTS - columns.length }, (_, i) => i);
  const addHref =
    `/${group.entity}?new=1&link.${group.field}=${encodeURIComponent(parentId)}` +
    `&name.${group.field}=${encodeURIComponent(parentName)}`;

  return (
    <div className="card card-pad" style={{ marginTop: 16 }}>
      <div className="related-head">
        <h3 style={{ fontSize: 13, margin: 0 }}>
          {group.label} <span className="muted">({group.total})</span>
        </h3>
        {canCreate && (
          <Link className="btn btn-sm" to={addHref}>
            + Add
          </Link>
        )}
      </div>
      {group.rows.length === 0 || !config ? (
        <p className="muted" style={{ fontSize: 12.5, margin: '8px 0 0' }}>
          None yet.
        </p>
      ) : (
        <div className="table-wrap" style={{ marginTop: 8 }}>
          {/* The same five-column grid on every linked table, so columns line up
              from one card to the next; unused slots stay empty. */}
          <table className="related-table">
            <colgroup>
              {Array.from({ length: SLOTS }, (_, i) => (
                <col key={i} style={{ width: i === 0 ? '28%' : `${72 / (SLOTS - 1)}%` }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {columns.map((f) => (
                  <th key={f.name} title={f.label}>
                    {f.label}
                  </th>
                ))}
                {pad.map((i) => (
                  <th key={`pad${i}`} aria-hidden />
                ))}
              </tr>
            </thead>
            <tbody>
              {group.rows.map((row) => (
                <tr key={row.id}>
                  {columns.map((f, i) => (
                    <td key={f.name}>
                      {i === 0 ? (
                        <Link to={`/${group.entity}/${row.id}`}>{row.full_name}</Link>
                      ) : f.pipelineStage ? (
                        <StageBadge config={config} value={row.status} />
                      ) : (
                        <ValueCell field={f} record={row} users={users} />
                      )}
                    </td>
                  ))}
                  {pad.map((i) => (
                    <td key={`pad${i}`} aria-hidden />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {group.total > group.rows.length && (
            <p className="muted" style={{ fontSize: 12 }}>
              Showing {group.rows.length} of {group.total}.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

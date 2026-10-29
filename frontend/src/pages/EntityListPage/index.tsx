/**
 * pages/EntityListPage/ - ONE generic page type serving any entity.
 *
 * Route: /:entityKey  ->  /gym-lead, /restaurant-lead, /real-estate-lead, …
 *
 * There is no per-entity page component and there must never be one. A new
 * vertical config produces a working list page with no frontend change at all -
 * that is the test of whether the config-driven design is real.
 *
 * Actions the user's role cannot perform are hidden AND rejected server-side.
 * Hiding alone is not access control.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { DynamicForm } from '../../components/DynamicForm';
import { Filters, KanbanView, ListView } from '../../components/views';
import { CalendarView, monthRange } from '../../components/views/CalendarView';
import { ImportDialog } from '../../features/importExport';
import { downloadFile } from '../../features/importExport/csv';
import { useToast } from '../../components/Toast';
import { api, errorMessage, isApiError, session } from '../../services/api';
import type {
  CrmRecord,
  EntityConfig,
  ListQuery,
  RecordPayload,
  User,
} from '../../types';

type ViewMode = 'list' | 'kanban' | 'calendar';

export default function EntityListPage() {
  const { entityKey = '' } = useParams();

  const [config, setConfig] = useState<EntityConfig | null>(null);
  const [rows, setRows] = useState<CrmRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [users, setUsers] = useState<User[]>([]);
  const [query, setQuery] = useState<ListQuery>({ page: 1, pageSize: 25 });
  const [view, setView] = useState<ViewMode>('list');
  const [calendarMonth, setCalendarMonth] = useState(() => new Date());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const toast = useToast();
  const role = session.getActor().role;

  // Reset per-entity state when the route changes.
  useEffect(() => {
    setQuery({ page: 1, pageSize: 25 });
    setConfig(null);
    setError(null);
    setView('list');
  }, [entityKey]);

  useEffect(() => {
    api.listUsers().then(setUsers);
  }, []);

  const calendar = config?.views?.calendar;

  // The calendar asks the server for one month, soonest first, instead of a page of 25.
  const effectiveQuery = useMemo<ListQuery>(() => {
    if (view !== 'calendar' || !calendar) return query;
    return {
      ...query,
      ...monthRange(calendarMonth),
      dateField: calendar.dateField,
      sortField: undefined,
      sortDirection: 'asc',
      page: 1,
      pageSize: 200,
    };
  }, [view, calendar, query, calendarMonth]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const schema = await api.getSchema(entityKey);
      setConfig(schema);
      const page = await api.list(entityKey, effectiveQuery);
      setRows(page.rows);
      setTotal(page.total);
    } catch (err) {
      // An unknown entity key is a proper 404, not a crash.
      setError(errorMessage(err));
      setConfig(null);
    } finally {
      setLoading(false);
    }
  }, [entityKey, effectiveQuery]);

  useEffect(() => {
    load();
  }, [load]);

  function patchQuery(patch: Partial<ListQuery>) {
    setQuery((prev) => ({ ...prev, ...patch }));
  }

  function toggleSort(field: string) {
    setQuery((prev) => ({
      ...prev,
      sortField: field,
      sortDirection:
        prev.sortField === field && prev.sortDirection === 'asc' ? 'desc' : 'asc',
    }));
  }

  async function handleExport() {
    if (!config) return;
    setExporting(true);
    setError(null);
    try {
      // Exports exactly what the current filters show, already scoped.
      const csv = await api.exportRecords(config.key, query);
      const today = new Date().toISOString().slice(0, 10);
      downloadFile(`${config.key}-${today}.csv`, csv);
      toast.success(`Exported ${total} ${config.labelPlural.toLowerCase()}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setExporting(false);
    }
  }

  async function handleCreate(payload: RecordPayload) {
    if (!config) return;
    setSaving(true);
    setFormErrors({});
    try {
      const created = await api.create(config.key, payload);
      setCreating(false);
      toast.success(`${created.full_name} added`);
      await load();
    } catch (err) {
      // Server field errors are authoritative and map back to the fields.
      if (isApiError(err) && err.fields) setFormErrors(err.fields);
      else setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDropStage(stage: string) {
    setDropTarget(null);
    if (!dragId || !config) return;
    const record = rows.find((r) => r.id === dragId);
    setDragId(null);
    if (!record || record.status === stage) return;

    try {
      await api.update(config.key, record.id, { status: stage });
      toast.success(`${record.full_name} moved`);
      await load();
    } catch (err) {
      // No optimistic-update lies: on failure the card stays where it was and
      // the error is shown.
      toast.error(errorMessage(err));
      setError(errorMessage(err));
    }
  }

  if (error && !config) {
    return (
      <div className="content">
        <div className="banner error">{error}</div>
        <div className="empty">
          Nothing to show. Check the entity key in the URL.
        </div>
      </div>
    );
  }

  if (!config) {
    return (
      <div className="content">
        <div className="empty">Loading…</div>
      </div>
    );
  }

  const canCreate = config.permissions.create.includes(role);
  const scope = config.permissions.scope?.[role];

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>{config.labelPlural}</h1>
          <p>
            {config.description} · {total} record{total === 1 ? '' : 's'}
            {scope === 'own' && ' visible to you'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <div className="seg">
            <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>
              List
            </button>
            <button className={view === 'kanban' ? 'on' : ''} onClick={() => setView('kanban')}>
              Kanban
            </button>
            {calendar && (
              <button className={view === 'calendar' ? 'on' : ''} onClick={() => setView('calendar')}>
                Calendar
              </button>
            )}
          </div>
          <button className="btn" onClick={handleExport} disabled={exporting}>
            {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
          {canCreate && (
            <button className="btn" onClick={() => setImporting(true)}>
              Import CSV
            </button>
          )}
          {canCreate && (
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              New {config.label}
            </button>
          )}
        </div>
      </div>

      {scope === 'own' && (
        <div className="banner info">
          You are acting as <strong>{role}</strong>. RBAC scope <code>own</code> applies —
          this list is filtered server-side to records you own, including the count above.
        </div>
      )}

      {error && <div className="banner error">{error}</div>}

      <div className="toolbar">
        <Filters config={config} users={users} query={query} onChange={patchQuery} />
      </div>

      <div className="card">
        {loading ? (
          <div className="empty">Loading…</div>
        ) : view === 'calendar' && calendar ? (
          <div className="card-pad">
            <CalendarView
              config={config}
              settings={calendar}
              rows={rows}
              month={calendarMonth}
              onMonthChange={setCalendarMonth}
            />
          </div>
        ) : view === 'list' ? (
          <ListView
            config={config}
            rows={rows}
            users={users}
            query={query}
            onSort={toggleSort}
          />
        ) : (
          <div className="card-pad">
            <KanbanView
              config={config}
              rows={rows}
              users={users}
              dropTarget={dropTarget}
              draggingId={dragId}
              onDragStart={setDragId}
              onDragOverStage={setDropTarget}
              onDropStage={handleDropStage}
            />
          </div>
        )}
      </div>

      {importing && (
        <ImportDialog
          config={config}
          users={users}
          onClose={() => setImporting(false)}
          onImported={async () => {
            setImporting(false);
            await load();
          }}
        />
      )}

      {creating && (
        <div className="modal-backdrop" onClick={() => !saving && setCreating(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>New {config.label}</h2>
              <button className="btn btn-sm" onClick={() => setCreating(false)} disabled={saving}>
                Close
              </button>
            </div>
            <div className="modal-body">
              <DynamicForm
                fields={config.fields}
                users={users}
                serverErrors={formErrors}
                busy={saving}
                submitLabel={`Create ${config.label}`}
                onSubmit={handleCreate}
                onCancel={() => setCreating(false)}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

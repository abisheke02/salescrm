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
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { DynamicForm } from '../../components/DynamicForm';
import { Icon } from '../../components/Icon';
import { KpiCards } from '../../components/KpiCards';
import { ListCharts } from '../../components/ListCharts';
import { Filters, KanbanView, ListView } from '../../components/views';
import { CalendarView, monthRange } from '../../components/views/CalendarView';
import { ColumnPicker, useColumns } from '../../components/views/ColumnPicker';
import { ImportDialog } from '../../features/importExport';
import { downloadFile } from '../../features/importExport/csv';
import { useToast } from '../../components/Toast';
import { api, errorMessage, isApiError, session } from '../../services/api';
import type {
  CrmRecord,
  EntityConfig,
  FieldConfig,
  LinkRef,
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
  // Values a "+ Add" link from another record pre-fills, e.g. the account on a new contact.
  const [prefill, setPrefill] = useState<{ values: RecordPayload; links: Record<string, LinkRef> }>({
    values: {},
    links: {},
  });
  const [searchParams, setSearchParams] = useSearchParams();
  const [saving, setSaving] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  // A drop onto a stage that needs more (a follow-up date, a lost reason) asks
  // for just those fields instead of failing with "Validation failed".
  const [pendingMove, setPendingMove] = useState<{
    record: CrmRecord;
    stage: string;
    fields: FieldConfig[];
  } | null>(null);

  // "Next step": the oldest record still in the first stage, for lists whose
  // first stage means "not contacted yet" (entities with notes.autoStatus).
  const [nextStep, setNextStep] = useState<{ count: number; first: CrmRecord } | null>(null);
  useEffect(() => {
    setNextStep(null);
    if (!config?.notes?.autoStatus) return;
    const first = config.pipeline.stages[0]?.value;
    api
      .list(config.key, { status: first, sortField: 'created_at', sortDirection: 'asc', pageSize: 1 })
      .then((page) => setNextStep(page.total > 0 ? { count: page.total, first: page.rows[0] } : null))
      .catch(() => setNextStep(null));
  }, [config, rows]);

  const toast = useToast();
  const { columns, isCustom, save: saveColumns } = useColumns(config);
  const role = session.getActor().role;

  // Reset per-entity state when the route changes. `?f.offering=Billing CRM`
  // (a click on a Reports chart) opens the list already filtered; `?kpi=1` (a
  // click on a dashboard stat card) opens the records that card counts.
  useEffect(() => {
    const fields: Record<string, string> = {};
    const params = new URLSearchParams(window.location.search);
    for (const [key, value] of params) {
      if (key.startsWith('f.') && value) fields[key.slice(2)] = value;
    }
    const kpi = /^\d+$/.test(params.get('kpi') ?? '') ? Number(params.get('kpi')) : undefined;
    setQuery({
      page: 1,
      pageSize: 25,
      ...(Object.keys(fields).length ? { fields } : {}),
      ...(kpi !== undefined ? { kpi } : {}),
      ...(!Object.keys(fields).length && kpi === undefined ? { stageGroup: 'open' as const } : {}),
    });
    setConfig(null);
    setError(null);
    setView('list');
  }, [entityKey]);

  useEffect(() => {
    api.listUsers().then(setUsers);
  }, []);

  // ?new=1&link.account=<id>&name.account=<name> opens the create form pre-linked.
  // Only lookup fields are pre-filled, and the server still checks the link.
  useEffect(() => {
    if (!config || searchParams.get('new') !== '1') return;
    const values: RecordPayload = {};
    const links: Record<string, LinkRef> = {};
    for (const field of config.fields) {
      if (field.type !== 'lookup') continue;
      const id = searchParams.get(`link.${field.name}`);
      if (!id) continue;
      values[field.name] = id;
      links[field.name] = {
        id,
        entity: field.lookupEntity ?? '',
        name: searchParams.get(`name.${field.name}`) ?? '',
      };
    }
    setPrefill({ values, links });
    setCreating(true);
    setSearchParams({}, { replace: true });
  }, [config, searchParams, setSearchParams]);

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

    const valueOf = (name: string) =>
      (record as unknown as Record<string, unknown>)[name] ?? record.data?.[name];
    const needed = config.fields
      .filter((f) => f.requiredWhen?.field === config.pipeline.field && f.requiredWhen.in.includes(stage))
      .filter((f) => {
        const v = valueOf(f.name);
        return v === undefined || v === null || v === '';
      });
    if (needed.length > 0) {
      setFormErrors({});
      setPendingMove({ record, stage, fields: needed.map((f) => ({ ...f, required: true })) });
      return;
    }
    await moveTo(record, stage, {});
  }

  async function moveTo(record: CrmRecord, stage: string, extra: RecordPayload) {
    if (!config) return;
    try {
      setSaving(true);
      await api.update(config.key, record.id, { ...extra, status: stage });
      toast.success(`${record.full_name} moved`);
      setPendingMove(null);
      await load();
    } catch (err) {
      // No optimistic-update lies: on failure the card stays where it was and
      // the error is shown - by field when the server names the fields.
      if (isApiError(err) && err.fields) {
        if (pendingMove) setFormErrors(err.fields);
        else toast.error(Object.values(err.fields).join(' · '));
      } else {
        toast.error(errorMessage(err));
        setError(errorMessage(err));
      }
    } finally {
      setSaving(false);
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
  const closed = config.pipeline.stages.filter((st) => st.terminal);
  const wonLabel = closed.filter((st) => st.color === 'green').map((st) => st.label).join(' / ');
  const lostLabel = closed.filter((st) => st.color === 'red').map((st) => st.label).join(' / ');
  const tabs: { label: string; value: ListQuery['stageGroup'] }[] =
    closed.length === 0
      ? []
      : [
          { label: 'Open', value: 'open' as const },
          ...(wonLabel ? [{ label: wonLabel, value: 'won' as const }] : []),
          ...(lostLabel ? [{ label: lostLabel, value: 'lost' as const }] : []),
          { label: 'All', value: undefined },
        ];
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
        <div className="page-actions">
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
          {view === 'list' && (
            <ColumnPicker config={config} columns={columns} isCustom={isCustom} onSave={saveColumns} />
          )}
          <button className="btn" onClick={handleExport} disabled={exporting}>
            {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
          {canCreate && (
            <button className="btn" onClick={() => setImporting(true)}>
              Import CSV
            </button>
          )}
          {canCreate && (
            <button
              className="btn btn-primary"
              onClick={() => {
                setPrefill({ values: {}, links: {} });
                setCreating(true);
              }}
            >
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

      {nextStep && (
        <div className="next-step">
          <span className="next-step-icon">
            <Icon name="arrow-right-sm" size={18} />
          </span>
          <div>
            <strong>Next step:</strong> {nextStep.count} {config.labelPlural.toLowerCase()} still{' '}
            {config.pipeline.stages[0].label.toLowerCase()}. Start with{' '}
            <strong>{nextStep.first.full_name}</strong>, added on{' '}
            {new Date(nextStep.first.created_at).toLocaleDateString('en-IN', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
            })}
            .
          </div>
          <Link className="btn btn-primary btn-sm" to={`/${config.key}/${nextStep.first.id}`}>
            Open it
          </Link>
        </div>
      )}

      <KpiCards
        entity={config.key}
        refreshKey={rows}
        active={query.kpi}
        // A card filters this list to its records; clicking it again shows all.
        onPick={(kpi) =>
          patchQuery(
            query.kpi === kpi
              ? { kpi: undefined, stageGroup: 'open', page: 1 }
              : { kpi, stageGroup: undefined, status: undefined, page: 1 },
          )
        }
      />

      <ListCharts
        config={config}
        refreshKey={rows}
        onPick={(field, value, stageGroup) =>
          // A bar click narrows the list to that option, across every tab unless
          // the chart names one (lost reasons: the Lost tab). The channel and the
          // stage have their own filter controls; other dropdowns use `fields`.
          patchQuery(
            field === 'source'
              ? { source: value, stageGroup, page: 1 }
              : field === config.pipeline.field
                ? { status: value, stageGroup: undefined, page: 1 }
                : { fields: { ...(query.fields ?? {}), [field]: value }, stageGroup, page: 1 },
          )
        }
      />

      {tabs.length > 0 && (
        <div className="seg list-tabs" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.label}
              role="tab"
              aria-selected={query.kpi === undefined && query.stageGroup === t.value}
              className={query.kpi === undefined && query.stageGroup === t.value ? 'on' : ''}
              onClick={() => patchQuery({ stageGroup: t.value, status: undefined, kpi: undefined, page: 1 })}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {query.kpi !== undefined && config.kpis?.[query.kpi] && (
        <div className="kpi-chip">
          Showing: <strong>{config.kpis[query.kpi].label}</strong>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Show all records"
            onClick={() => patchQuery({ kpi: undefined, stageGroup: 'open', page: 1 })}
          >
            ✕ Clear
          </button>
        </div>
      )}

      <Filters config={config} users={users} query={query} onChange={patchQuery} />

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
            columns={columns}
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

      {pendingMove && (
        <div className="modal-backdrop" onClick={() => !saving && setPendingMove(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>
                Move {pendingMove.record.full_name} to{' '}
                {config.pipeline.stages.find((st) => st.value === pendingMove.stage)?.label ?? pendingMove.stage}
              </h2>
              <button className="btn btn-sm" onClick={() => setPendingMove(null)} disabled={saving}>
                Close
              </button>
            </div>
            <div className="modal-body">
              <DynamicForm
                fields={pendingMove.fields}
                users={users}
                serverErrors={formErrors}
                busy={saving}
                submitLabel="Move"
                onSubmit={(payload) => moveTo(pendingMove.record, pendingMove.stage, payload)}
                onCancel={() => setPendingMove(null)}
              />
            </div>
          </div>
        </div>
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
                initial={prefill.values}
                links={prefill.links}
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

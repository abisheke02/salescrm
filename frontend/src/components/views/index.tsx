/**
 * components/views/ - Generic, config-driven list / kanban / detail views.
 *
 * Zero entity-specific code. Columns, filters, kanban stages and stage colours
 * all come from the entity config.
 *
 * Note on this implementation: sorting and filtering are passed to the API as a
 * query and applied server-side (see mocks/server.ts). Never fetch everything
 * and filter in the browser - it breaks at scale and it leaks records the
 * user's RBAC scope should never have returned.
 */

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { humanize } from '../DynamicForm';
import { flatten } from '../../services/api';
import type {
  CrmRecord,
  EntityConfig,
  FieldConfig,
  LinkRef,
  ListQuery,
  PipelineStage,
  User,
} from '../../types';

/**
 * Which stages a record may legally move to. The server enforces this too -
 * this only stops the UI offering a move that would be rejected.
 */
export function allowedNextStages(config: EntityConfig, from: string): string[] {
  const transitions = config.pipeline.transitions;
  if (!transitions?.enforce) return config.pipeline.stages.map((s) => s.value);
  return transitions.rules[from]?.allowedNext ?? [];
}

export function canMoveTo(config: EntityConfig, from: string, to: string): boolean {
  if (from === to) return true;
  return allowedNextStages(config, from).includes(to);
}

// --- shared helpers --------------------------------------------------------

export function stageOf(config: EntityConfig, value: string): PipelineStage | undefined {
  return config.pipeline.stages.find((s) => s.value === value);
}

export function StageBadge({ config, value }: { config: EntityConfig; value: string }) {
  const stage = stageOf(config, value);
  return (
    <span className={`badge ${stage?.color ?? 'slate'}`}>
      {stage?.label ?? humanize(value)}
    </span>
  );
}

function ownerName(users: User[], id?: string | null): string {
  if (!id) return 'Unassigned';
  return users.find((u) => u.id === id)?.name ?? 'Unknown';
}

export function displayValue(
  field: FieldConfig,
  value: unknown,
  users: User[],
  links?: Record<string, LinkRef>,
): string {
  if (value === undefined || value === null || value === '') return '—';
  if (field.type === 'boolean') return value ? 'Yes' : 'No';
  if (field.type === 'user') return ownerName(users, String(value));
  if (field.type === 'select') return humanize(String(value));
  if (field.type === 'number') return Number(value).toLocaleString('en-IN');
  if (field.type === 'currency') {
    const amount =
      typeof value === 'object' && value !== null && 'amount' in value
        ? Number((value as { amount: unknown }).amount)
        : Number(value);
    return Number.isNaN(amount) ? String(value) : amount.toLocaleString('en-IN');
  }
  // A link the user may not open has no name: say so rather than show an id.
  if (field.type === 'lookup') return links?.[field.name]?.name ?? 'Restricted';
  return String(value);
}

/** A value cell: linked records become links to their own page. */
export function ValueCell({
  field,
  record,
  users,
}: {
  field: FieldConfig;
  record: CrmRecord;
  users: User[];
}) {
  const value = flatten(record)[field.name];
  const link = field.type === 'lookup' ? record.links?.[field.name] : undefined;
  if (link) return <Link to={`/${link.entity}/${link.id}`}>{link.name}</Link>;
  return <>{displayValue(field, value, users, record.links)}</>;
}

// --- list ------------------------------------------------------------------

interface ListProps {
  config: EntityConfig;
  rows: CrmRecord[];
  users: User[];
  query: ListQuery;
  onSort: (field: string) => void;
  /** The user's chosen columns (ColumnPicker); defaults to the config's showInList. */
  columns?: FieldConfig[];
}

export function ListView({ config, rows, users, query, onSort, columns: chosen }: ListProps) {
  const columns = chosen ?? config.fields.filter((f) => f.showInList);
  // An eight-column table is unusable on a phone, and agents work from phones.
  const narrow = useMediaQuery('(max-width: 760px)');

  if (rows.length === 0) {
    return <div className="empty">No {config.labelPlural.toLowerCase()} match this view.</div>;
  }

  if (narrow) {
    return (
      <div className="card-list">
        {rows.map((record) => {
          const stageField = columns.find((f) => f.pipelineStage);
          // Up to three more fields, skipping empty ones: a row of "—" is just space.
          const values = flatten(record);
          const rest = columns
            .filter((f, i) => i !== 0 && !f.pipelineStage)
            .filter((f) => {
              const v = f.type === 'lookup' ? record.links?.[f.name]?.name : values[f.name];
              return v !== undefined && v !== null && v !== '';
            })
            .slice(0, 3);

          return (
            <div className="record-card" key={record.id}>
              <div className="record-card-head">
                <Link to={`/${config.key}/${record.id}`}>
                  <strong>{record.full_name}</strong>
                </Link>
                {stageField && <StageBadge config={config} value={record.status} />}
              </div>
              {rest.length > 0 && <dl className="record-card-fields">
                {rest.map((field) => (
                  <div key={field.name}>
                    <dt>{field.label}</dt>
                    <dd>
                      <ValueCell field={field} record={record} users={users} />
                    </dd>
                  </div>
                ))}
              </dl>}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="table-wrap">
      <table className="list-table">
        <thead>
          <tr>
            {columns.map((field) => (
              <th key={field.name} onClick={() => onSort(field.name)}>
                {field.label}
                {query.sortField === field.name
                  ? query.sortDirection === 'asc'
                    ? ' ↑'
                    : ' ↓'
                  : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((record) => {
            const flat = flatten(record);
            return (
              <tr key={record.id}>
                {columns.map((field, index) => {
                  const value = flat[field.name];
                  return (
                    <td key={field.name}>
                      {index === 0 ? (
                        <Link to={`/${config.key}/${record.id}`}>
                          {displayValue(field, value, users, record.links)}
                        </Link>
                      ) : field.pipelineStage ? (
                        <StageBadge config={config} value={String(value)} />
                      ) : (
                        <ValueCell field={field} record={record} users={users} />
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// --- kanban ----------------------------------------------------------------

interface KanbanProps {
  config: EntityConfig;
  rows: CrmRecord[];
  users: User[];
  dropTarget: string | null;
  /** The record currently being dragged, so illegal targets can be dimmed. */
  draggingId: string | null;
  onDragStart: (id: string) => void;
  onDragOverStage: (stage: string | null) => void;
  onDropStage: (stage: string) => void;
}

export function KanbanView({
  config,
  rows,
  users,
  dropTarget,
  draggingId,
  onDragStart,
  onDragOverStage,
  onDropStage,
}: KanbanProps) {
  const dragging = rows.find((r) => r.id === draggingId) ?? null;

  return (
    <div className="kanban">
      {config.pipeline.stages.map((stage) => {
        const inStage = rows.filter((r) => r.status === stage.value);
        // While dragging, a column the record cannot legally reach is dimmed
        // and refuses the drop. The server rejects it too - this just stops
        // the UI offering a move that was always going to fail.
        const blocked =
          dragging !== null && !canMoveTo(config, dragging.status, stage.value);

        return (
          <div
            key={stage.value}
            className={`kanban-col${dropTarget === stage.value ? ' drop' : ''}${
              blocked ? ' blocked' : ''
            }`}
            onDragOver={(e) => {
              if (blocked) return;
              e.preventDefault();
              onDragOverStage(stage.value);
            }}
            onDragLeave={() => onDragOverStage(null)}
            onDrop={(e) => {
              e.preventDefault();
              if (blocked) return;
              onDropStage(stage.value);
            }}
          >
            <div className="kanban-head">
              <span className={`badge ${stage.color}`}>{stage.label}</span>
              <span className="muted">{inStage.length}</span>
            </div>
            <div className="kanban-body">
              {inStage.map((record) => (
                <div
                  key={record.id}
                  className="kanban-card"
                  draggable
                  onDragStart={() => onDragStart(record.id)}
                >
                  <Link to={`/${config.key}/${record.id}`}>
                    <strong>{record.full_name}</strong>
                  </Link>
                  <div className="meta">
                    {ownerName(users, record.owner_id)} · {humanize(record.source)}
                  </div>
                </div>
              ))}
              {inStage.length === 0 && <div className="muted" style={{ fontSize: 12 }}>—</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// --- detail ----------------------------------------------------------------

export function DetailView({
  config,
  record,
  users,
}: {
  config: EntityConfig;
  record: CrmRecord;
  users: User[];
}) {
  const flat = flatten(record);
  const declared = new Set(config.fields.map((f) => f.name));

  // Values present on the record but no longer declared in config. Shown, not
  // hidden - fieldVersioning.ts keeps them retrievable rather than destroying
  // them on a config change.
  const archived = Object.entries(record.data).filter(([key]) => !declared.has(key));

  return (
    <>
      <dl style={{ margin: 0 }}>
        {config.fields.map((field) => (
          <div className="field-row" key={field.name}>
            <dt>{field.label}</dt>
            <dd className={flat[field.name] ? '' : 'is-empty'}>
              {field.pipelineStage ? (
                <StageBadge config={config} value={String(flat[field.name])} />
              ) : (
                <ValueCell field={field} record={record} users={users} />
              )}
            </dd>
          </div>
        ))}
      </dl>

      {archived.length > 0 && (
        <>
          <h3 style={{ fontSize: 13, margin: '18px 0 6px' }}>Archived fields</h3>
          <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
            Present on this record but no longer in the entity config. Retained, not deleted.
          </p>
          <dl style={{ margin: 0 }}>
            {archived.map(([key, value]) => (
              <div className="field-row" key={key}>
                <dt>{humanize(key)}</dt>
                <dd>{String(value)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </>
  );
}

// --- filters ---------------------------------------------------------------

interface FiltersProps {
  config: EntityConfig;
  users: User[];
  query: ListQuery;
  onChange: (patch: Partial<ListQuery>) => void;
}

export function Filters({ config, users, query, onChange }: FiltersProps) {
  const sourceField = config.fields.find((f) => f.name === 'source');
  const ownerField = config.fields.find((f) => f.name === 'owner_id');
  const current = query.fields ?? {};
  const hasAny =
    !!query.search || !!query.status || !!query.source || !!query.owner_id || Object.keys(current).length > 0;
  // Phones show only Search until "Filters" is tapped (CSS hides the rest).
  const [more, setMore] = useState(false);
  const activeCount =
    [query.status, query.source, query.owner_id].filter(Boolean).length + Object.keys(current).length;

  return (
    <div className={`filter-panel${more ? ' show-more' : ''}`}>
      <label className="filter-field wide">
        <span>Search</span>
        <input
          type="text"
          placeholder="Name, phone, email…"
          value={query.search ?? ''}
          onChange={(e) => onChange({ search: e.target.value, page: 1 })}
        />
      </label>
      <button
        type="button"
        className="btn filter-more-toggle"
        aria-expanded={more}
        onClick={() => setMore((m) => !m)}
      >
        Filters{activeCount ? ` (${activeCount})` : ''} {more ? '▴' : '▾'}
      </button>

      <label className="filter-field">
        <span>Stage</span>
        <select
          value={query.status ?? ''}
          onChange={(e) => onChange({ status: e.target.value || undefined, page: 1 })}
        >
          <option value="">All</option>
          {config.pipeline.stages.map((stage) => (
            <option key={stage.value} value={stage.value}>
              {stage.label}
            </option>
          ))}
        </select>
      </label>

      {sourceField?.options && (
        <label className="filter-field">
          <span>{sourceField.label}</span>
          <select
            value={query.source ?? ''}
            onChange={(e) => onChange({ source: e.target.value || undefined, page: 1 })}
          >
            <option value="">All</option>
            {sourceField.options.map((option) => (
              <option key={option} value={option}>
                {humanize(option)}
              </option>
            ))}
          </select>
        </label>
      )}

      {config.fields
        .filter((f) => f.filterable && f.type === 'select' && f.name !== 'status' && f.name !== 'source')
        .map((field) => {
          const parent = field.optionsBy ? current[field.optionsBy.field] : undefined;
          const options = field.optionsBy && parent ? (field.optionsBy.options[parent] ?? []) : (field.options ?? []);
          return (
            <label className="filter-field" key={field.name}>
              <span>{field.label}</span>
              <select
                value={current[field.name] ?? ''}
                onChange={(e) => {
                  const next = { ...current };
                  if (e.target.value) next[field.name] = e.target.value;
                  else delete next[field.name];
                  // Changing a type clears a "which one" that no longer belongs to it.
                  for (const child of config.fields) {
                    const by = child.optionsBy;
                    if (by?.field !== field.name || !next[child.name]) continue;
                    const allowed = e.target.value ? by.options[e.target.value] : undefined;
                    if (allowed && !allowed.includes(next[child.name])) delete next[child.name];
                  }
                  onChange({ fields: next, page: 1 });
                }}
              >
                <option value="">All</option>
                {options.map((option) => (
                  <option key={option} value={option}>
                    {humanize(option)}
                  </option>
                ))}
              </select>
            </label>
          );
        })}

      <label className="filter-field">
        <span>{ownerField?.label ?? 'Owner'}</span>
        <select
          value={query.owner_id ?? ''}
          onChange={(e) => onChange({ owner_id: e.target.value || undefined, page: 1 })}
        >
          <option value="">Anyone</option>
          <option value="unassigned">Unassigned</option>
          {users.map((user) => (
            <option key={user.id} value={user.id}>
              {user.name}
            </option>
          ))}
        </select>
      </label>

      {hasAny && (
        <button
          type="button"
          className="btn btn-sm filter-clear"
          onClick={() =>
            onChange({ search: '', status: undefined, source: undefined, owner_id: undefined, fields: undefined, page: 1 })
          }
        >
          Clear filters
        </button>
      )}
    </div>
  );
}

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

import { Link } from 'react-router-dom';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { humanize } from '../DynamicForm';
import { flatten } from '../../services/api';
import type {
  CrmRecord,
  EntityConfig,
  FieldConfig,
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
): string {
  if (value === undefined || value === null || value === '') return '—';
  if (field.type === 'boolean') return value ? 'Yes' : 'No';
  if (field.type === 'user') return ownerName(users, String(value));
  if (field.type === 'select') return humanize(String(value));
  if (field.type === 'number') return Number(value).toLocaleString('en-IN');
  return String(value);
}

// --- list ------------------------------------------------------------------

interface ListProps {
  config: EntityConfig;
  rows: CrmRecord[];
  users: User[];
  query: ListQuery;
  onSort: (field: string) => void;
}

export function ListView({ config, rows, users, query, onSort }: ListProps) {
  const columns = config.fields.filter((f) => f.showInList);
  // An eight-column table is unusable on a phone, and agents work from phones.
  const narrow = useMediaQuery('(max-width: 760px)');

  if (rows.length === 0) {
    return <div className="empty">No {config.labelPlural.toLowerCase()} match this view.</div>;
  }

  if (narrow) {
    return (
      <div className="card-list">
        {rows.map((record) => {
          const flat = flatten(record);
          const stageField = columns.find((f) => f.pipelineStage);
          const rest = columns.filter((f, i) => i !== 0 && !f.pipelineStage).slice(0, 3);

          return (
            <div className="record-card" key={record.id}>
              <div className="record-card-head">
                <Link to={`/${config.key}/${record.id}`}>
                  <strong>{record.full_name}</strong>
                </Link>
                {stageField && <StageBadge config={config} value={record.status} />}
              </div>
              <dl className="record-card-fields">
                {rest.map((field) => (
                  <div key={field.name}>
                    <dt>{field.label}</dt>
                    <dd>{displayValue(field, flat[field.name], users)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="table-wrap">
      <table>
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
                          {displayValue(field, value, users)}
                        </Link>
                      ) : field.pipelineStage ? (
                        <StageBadge config={config} value={String(value)} />
                      ) : (
                        displayValue(field, value, users)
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
            <dd className={flat[field.name] ? '' : 'empty'}>
              {field.pipelineStage ? (
                <StageBadge config={config} value={String(flat[field.name])} />
              ) : (
                displayValue(field, flat[field.name], users)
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

  return (
    <>
      <input
        type="text"
        placeholder="Search name, phone, email…"
        value={query.search ?? ''}
        onChange={(e) => onChange({ search: e.target.value, page: 1 })}
      />

      <select
        value={query.status ?? ''}
        onChange={(e) => onChange({ status: e.target.value || undefined, page: 1 })}
      >
        <option value="">All stages</option>
        {config.pipeline.stages.map((stage) => (
          <option key={stage.value} value={stage.value}>
            {stage.label}
          </option>
        ))}
      </select>

      {sourceField?.options && (
        <select
          value={query.source ?? ''}
          onChange={(e) => onChange({ source: e.target.value || undefined, page: 1 })}
        >
          <option value="">All sources</option>
          {sourceField.options.map((option) => (
            <option key={option} value={option}>
              {humanize(option)}
            </option>
          ))}
        </select>
      )}

      <select
        value={query.owner_id ?? ''}
        onChange={(e) => onChange({ owner_id: e.target.value || undefined, page: 1 })}
      >
        <option value="">All owners</option>
        <option value="unassigned">Unassigned</option>
        {users.map((user) => (
          <option key={user.id} value={user.id}>
            {user.name}
          </option>
        ))}
      </select>
    </>
  );
}

/**
 * features/importExport/ - Bulk CSV import.
 *
 * FOUR STEPS, and the third one is the point:
 *
 *   1. Upload   a file, or paste the rows
 *   2. Map      each column to a field, or say "ignore this column"
 *   3. Review   what WOULD happen: created, duplicates, errors, blocked
 *   4. Import   writes only the rows the review approved
 *
 * Nothing is written until step 4. A bad import into a live client's data is
 * expensive to undo, and "it looked fine" is not a plan.
 *
 * Two rules that are easy to get wrong, and are the difference between a useful
 * importer and a harmful one:
 *
 *   - An unmapped column is an explicit choice, shown as "ignored", never a
 *     silent drop. Quietly discarding a utm_source column is how a client
 *     believes three months of data was captured when it was not.
 *   - An unsubscribed contact is never re-added. Consent survives the import.
 */

import { useEffect, useMemo, useState } from 'react';
import { humanize } from '../../components/DynamicForm';
import { api, errorMessage } from '../../services/api';
import type {
  ColumnMapping,
  EntityConfig,
  FieldConfig,
  ImportPlan,
  ImportResult,
  User,
} from '../../types';
import { downloadFile, parseCsv } from './csv';

type Step = 'upload' | 'map' | 'review' | 'done';

interface Props {
  config: EntityConfig;
  users: User[];
  onClose: () => void;
  onImported: () => void;
}

/** Match a spreadsheet heading to a field: by name, by label, or not at all. */
function autoMap(headers: string[], fields: FieldConfig[]): ColumnMapping[] {
  const byName = new Map(fields.map((f) => [f.name.toLowerCase(), f.name]));
  const byLabel = new Map(fields.map((f) => [f.label.toLowerCase(), f.name]));

  return headers.map((column) => {
    const key = column.trim().toLowerCase();
    const snake = key.replace(/\s+/g, '_');
    return {
      column,
      field: byName.get(key) ?? byName.get(snake) ?? byLabel.get(key) ?? null,
    };
  });
}

export function ImportDialog({ config, users, onClose, onImported }: Props) {
  const [step, setStep] = useState<Step>('upload');
  const [fields, setFields] = useState<FieldConfig[]>([]);
  const [fileName, setFileName] = useState('');
  const [pasted, setPasted] = useState('');
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [mapping, setMapping] = useState<ColumnMapping[]>([]);
  const [assignTo, setAssignTo] = useState<string>('');
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.importableFields(config.key).then(setFields).catch(() => setFields([]));
  }, [config.key]);

  const requiredUnmapped = useMemo(() => {
    const mapped = new Set(mapping.filter((m) => m.field).map((m) => m.field));
    return fields.filter((f) => f.required && !mapped.has(f.name));
  }, [fields, mapping]);

  function takeCsv(text: string, name: string) {
    const parsed = parseCsv(text);
    if (parsed.headers.length === 0 || parsed.rows.length === 0) {
      setError('That file has a header row but no data rows.');
      return;
    }
    setError(null);
    setFileName(name);
    setRows(parsed.rows);
    setMapping(autoMap(parsed.headers, fields));
    setStep('map');
  }

  async function handleFile(file: File) {
    takeCsv(await file.text(), file.name);
  }

  async function downloadTemplate() {
    try {
      downloadFile(`${config.key}-template.csv`, await api.importTemplate(config.key));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function buildPlan() {
    setBusy(true);
    setError(null);
    try {
      setPlan(await api.planImport(config.key, rows, mapping, assignTo || null));
      setStep('review');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!plan) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await api.commitImport(config.key, plan));
      setStep('done');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  /** Rows worth showing: anything that will not simply be created. */
  const problems = plan?.rows.filter((r) => r.action !== 'create') ?? [];

  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>Import {config.labelPlural}</h2>
            <div className="muted" style={{ fontSize: 12 }}>
              {step === 'upload' && 'Step 1 of 4 · choose a file'}
              {step === 'map' && `Step 2 of 4 · match columns · ${rows.length} rows in ${fileName}`}
              {step === 'review' && 'Step 3 of 4 · nothing has been saved yet'}
              {step === 'done' && 'Done'}
            </div>
          </div>
          <button className="btn btn-sm" onClick={onClose} disabled={busy}>
            Close
          </button>
        </div>

        <div className="modal-body">
          {error && <div className="banner error">{error}</div>}

          {/* --- 1. upload ------------------------------------------------ */}
          {step === 'upload' && (
            <>
              <div className="banner info">
                Nothing is saved until you have seen exactly what will happen. The next two
                steps only read the file.
              </div>

              <section className="drawer-section">
                <h3>Start from the template</h3>
                <p className="muted" style={{ fontSize: 12.5, marginTop: 0 }}>
                  It has the correct column headings for {config.label}, so nothing has to be
                  guessed. An exported file can be edited and re-imported too.
                </p>
                <button className="btn btn-sm" onClick={downloadTemplate}>
                  Download template CSV
                </button>
              </section>

              <section className="drawer-section">
                <h3>Choose your file</h3>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleFile(file);
                  }}
                />
                <p className="muted" style={{ fontSize: 11.5 }}>
                  CSV. Excel files must be saved as CSV first.
                </p>
              </section>

              <section className="drawer-section">
                <h3>Or paste the rows</h3>
                <textarea
                  value={pasted}
                  placeholder={'full_name,phone\nMeera Nataraj,+919000001042'}
                  onChange={(e) => setPasted(e.target.value)}
                />
                <div className="form-actions">
                  <button
                    className="btn"
                    disabled={!pasted.trim()}
                    onClick={() => takeCsv(pasted, 'pasted rows')}
                  >
                    Use pasted rows
                  </button>
                </div>
              </section>
            </>
          )}

          {/* --- 2. map --------------------------------------------------- */}
          {step === 'map' && (
            <>
              {requiredUnmapped.length > 0 && (
                <div className="banner error">
                  Not ready yet. These fields are required by {config.key} and no column is
                  mapped to them: <strong>{requiredUnmapped.map((f) => f.label).join(', ')}</strong>
                </div>
              )}

              <section className="drawer-section">
                <h3>Match your columns to fields</h3>
                <div className="card table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th style={{ cursor: 'default' }}>Your column</th>
                        <th style={{ cursor: 'default' }}>First value</th>
                        <th style={{ cursor: 'default' }}>Goes to</th>
                      </tr>
                    </thead>
                    <tbody>
                      {mapping.map((m, index) => (
                        <tr key={m.column}>
                          <td><strong>{m.column}</strong></td>
                          <td className="muted" style={{ fontSize: 11.5 }}>
                            {rows[0]?.[m.column] || '—'}
                          </td>
                          <td>
                            <select
                              value={m.field ?? ''}
                              onChange={(e) =>
                                setMapping((prev) =>
                                  prev.map((x, i) =>
                                    i === index ? { ...x, field: e.target.value || null } : x,
                                  ),
                                )
                              }
                            >
                              <option value="">— ignore this column —</option>
                              {fields.map((f) => (
                                <option key={f.name} value={f.name}>
                                  {f.label}
                                  {f.required ? ' *' : ''}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="muted" style={{ fontSize: 11.5 }}>
                  Ignored columns are listed again before you commit, so nothing is dropped
                  without you seeing it. Owner and Source are not in this list: the owner is
                  chosen below for the whole file, and Source is recorded as
                  <code> import</code>.
                </p>
              </section>

              <section className="drawer-section">
                <h3>Assign these leads to</h3>
                <select
                  value={assignTo}
                  onChange={(e) => setAssignTo(e.target.value)}
                  style={{ width: 'auto', minWidth: 240 }}
                >
                  <option value="">Nobody — leave unassigned</option>
                  {users
                    .filter((u) => u.active)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                </select>
                <p className="muted" style={{ fontSize: 11.5 }}>
                  If your role only sees its own records, imported leads are assigned to you
                  regardless — otherwise they would vanish the moment they were created.
                </p>
              </section>

              <div className="form-actions">
                <button className="btn" onClick={() => setStep('upload')} disabled={busy}>
                  Back
                </button>
                <button
                  className="btn btn-primary"
                  onClick={buildPlan}
                  disabled={busy || requiredUnmapped.length > 0}
                >
                  {busy ? 'Checking…' : 'Check the file'}
                </button>
              </div>
            </>
          )}

          {/* --- 3. review ------------------------------------------------ */}
          {step === 'review' && plan && (
            <>
              <div className="stat-row">
                <div className="stat">
                  <div className="n" style={{ color: 'var(--accent)' }}>{plan.create}</div>
                  <div className="k">Will be created</div>
                </div>
                <div className="stat">
                  <div className="n">{plan.duplicate}</div>
                  <div className="k">Duplicates skipped</div>
                </div>
                <div className="stat">
                  <div className="n">{plan.error}</div>
                  <div className="k">Rows with errors</div>
                </div>
                <div className="stat">
                  <div className="n">{plan.blocked}</div>
                  <div className="k">Blocked</div>
                </div>
              </div>

              {plan.ignoredColumns.length > 0 && (
                <div className="banner info">
                  Ignored columns, which will NOT be saved:{' '}
                  <strong>{plan.ignoredColumns.join(', ')}</strong>. Go back and map any you
                  need.
                </div>
              )}

              {problems.length === 0 ? (
                <div className="banner info">
                  Every row is clean. {plan.create} {config.labelPlural.toLowerCase()} will be
                  created.
                </div>
              ) : (
                <section className="drawer-section">
                  <h3>Rows that need your attention ({problems.length})</h3>
                  <div className="card table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th style={{ cursor: 'default' }}>Row</th>
                          <th style={{ cursor: 'default' }}>Name</th>
                          <th style={{ cursor: 'default' }}>What happens</th>
                          <th style={{ cursor: 'default' }}>Why</th>
                        </tr>
                      </thead>
                      <tbody>
                        {problems.slice(0, 100).map((row) => (
                          <tr key={row.row}>
                            <td>{row.row}</td>
                            <td>{String(row.values.full_name ?? '—')}</td>
                            <td>
                              <span
                                className={`badge ${
                                  row.action === 'duplicate'
                                    ? 'amber'
                                    : row.action === 'blocked'
                                      ? 'red'
                                      : 'red'
                                }`}
                              >
                                {row.action === 'duplicate' ? 'skipped' : row.action}
                              </span>
                            </td>
                            <td className="muted" style={{ fontSize: 11.5 }}>
                              {row.action === 'duplicate' &&
                                `Already in the CRM as "${row.duplicateOfName}" on the same phone number.`}
                              {row.action === 'blocked' && row.blockedReason}
                              {row.action === 'error' &&
                                Object.entries(row.errors)
                                  .map(([field, message]) => `${humanize(field)}: ${message}`)
                                  .join(' · ')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {problems.length > 100 && (
                    <p className="muted" style={{ fontSize: 11.5 }}>
                      Showing the first 100 of {problems.length}.
                    </p>
                  )}
                </section>
              )}

              <div className="form-actions">
                <button className="btn" onClick={() => setStep('map')} disabled={busy}>
                  Back to mapping
                </button>
                <button
                  className="btn btn-primary"
                  onClick={commit}
                  disabled={busy || plan.create === 0}
                >
                  {busy ? 'Importing…' : `Import ${plan.create} ${config.labelPlural.toLowerCase()}`}
                </button>
              </div>
            </>
          )}

          {/* --- 4. done -------------------------------------------------- */}
          {step === 'done' && result && (
            <>
              <div className="banner info">
                Imported <strong>{result.created}</strong>{' '}
                {config.labelPlural.toLowerCase()}. {result.skipped} row
                {result.skipped === 1 ? '' : 's'} skipped.
              </div>
              {result.failures && result.failures.length > 0 && (
                <div className="banner error">
                  The server refused {result.failures.length} approved row
                  {result.failures.length === 1 ? '' : 's'}:
                  <ul style={{ margin: '6px 0 0 18px' }}>
                    {result.failures.slice(0, 10).map((f) => (
                      <li key={f.row}>
                        Row {f.row}: {f.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="muted" style={{ fontSize: 12.5 }}>
                The import is recorded in the audit log with who ran it and when.
              </p>
              <div className="form-actions">
                <button className="btn btn-primary" onClick={onImported}>
                  Done
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

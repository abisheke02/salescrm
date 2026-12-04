/**
 * features/reports/Breakdown.tsx - "What share of enquiries is each product?"
 *
 * Config-driven: any `filterable` dropdown of the chosen entity can be broken
 * down (product, industry, label, priority). Counts come from the server
 * (GET /:entity/reports/breakdown), already in the user's row scope.
 *
 * Chart choices (dataviz method):
 *   - Share per option: ranked horizontal bars, one hue, largest first. Bars on
 *     one baseline compare far more exactly than pie slices, and there can be
 *     more than six products.
 *   - Product vs Service: one tall segmented bar, % printed on each part, with a
 *     legend - the at-a-glance split a pie is usually asked for.
 *   - Every figure is also in the table view, and each bar has a hover tooltip.
 *   - Clicking a bar opens the list filtered to that option.
 */

import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { humanize } from '../../components/DynamicForm';
import { api, errorMessage } from '../../services/api';
import type { BreakdownRow, EntityConfig, FieldConfig } from '../../types';

type Period = 'all' | 'month' | '30d' | 'quarter' | 'fy';

const PERIODS: { value: Period; label: string }[] = [
  { value: 'all', label: 'All time' },
  { value: 'month', label: 'This month' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'quarter', label: 'This quarter' },
  { value: 'fy', label: 'This financial year' },
];

function iso(d: Date): string {
  return d.toLocaleDateString('en-CA');
}

/** Date range for a period, in the browser's calendar. Indian FY runs April–March. */
function rangeFor(period: Period): { from?: string; to?: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (period) {
    case 'month':
      return { from: iso(new Date(y, m, 1)), to: iso(now) };
    case '30d':
      return { from: iso(new Date(y, m, now.getDate() - 29)), to: iso(now) };
    case 'quarter':
      return { from: iso(new Date(y, m - (m % 3), 1)), to: iso(now) };
    case 'fy':
      return { from: iso(new Date(m >= 3 ? y : y - 1, 3, 1)), to: iso(now) };
    default:
      return {};
  }
}

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

export function Breakdown({ config }: { config: EntityConfig }) {
  const navigate = useNavigate();
  const fields = useMemo(
    () => config.fields.filter((f) => f.filterable && f.type === 'select'),
    [config],
  );
  // Default to the linked "which product / service" dropdown when there is one.
  const [fieldName, setFieldName] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [period, setPeriod] = useState<Period>('all');
  const [rows, setRows] = useState<BreakdownRow[]>([]);
  const [split, setSplit] = useState<BreakdownRow[]>([]);
  const [asTable, setAsTable] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const preferred = fields.find((f) => f.optionsBy) ?? fields[0];
    setFieldName(preferred?.name ?? '');
    setTypeFilter('');
  }, [fields]);

  const field: FieldConfig | undefined = fields.find((f) => f.name === fieldName);
  const parent = field?.optionsBy
    ? config.fields.find((f) => f.name === field.optionsBy!.field)
    : undefined;

  useEffect(() => {
    if (!field) return;
    const range = rangeFor(period);
    const filters = {
      ...range,
      fields: parent && typeFilter ? { [parent.name]: typeFilter } : undefined,
    };
    setError(null);
    Promise.all([
      api.breakdown(config.key, field.name, filters),
      parent ? api.breakdown(config.key, parent.name, range) : Promise.resolve([]),
    ])
      .then(([byOption, byType]) => {
        setRows(byOption);
        setSplit(byType.filter((r) => r.value !== ''));
      })
      .catch((err) => {
        setRows([]);
        setSplit([]);
        setError(errorMessage(err));
      });
  }, [config.key, field, parent, typeFilter, period]);

  if (fields.length === 0) return null;

  const total = rows.reduce((sum, r) => sum + r.total, 0);
  // Options with a value, largest first; "not set" goes last and muted so it
  // never crowds out the real answer.
  const ranked = rows.filter((r) => r.value !== '');
  const unset = rows.find((r) => r.value === '');
  const max = Math.max(1, ...rows.map((r) => r.total));
  const splitTotal = split.reduce((sum, r) => sum + r.total, 0);
  const label = (v: string) => (v === '' ? 'Not set' : humanize(v));
  const open = (value: string) => {
    if (!value) return;
    const params = new URLSearchParams({ [`f.${field!.name}`]: value });
    if (parent && typeFilter) params.set(`f.${parent.name}`, typeFilter);
    navigate(`/${config.key}?${params.toString()}`);
  };

  return (
    <div className="card card-pad viz" style={{ marginTop: 16 }}>
      <div className="viz-head">
        <h3 style={{ fontSize: 13, margin: 0 }}>
          {config.labelPlural} by {field?.label.toLowerCase()}
        </h3>
        <button className="btn btn-sm" onClick={() => setAsTable((t) => !t)}>
          {asTable ? 'Show chart' : 'Show as table'}
        </button>
      </div>

      {/* Filters: one row above the charts. */}
      <div className="viz-filters">
        <select aria-label="Break down by" value={fieldName} onChange={(e) => { setFieldName(e.target.value); setTypeFilter(''); }}>
          {fields.map((f) => (
            <option key={f.name} value={f.name}>
              By {f.label.toLowerCase()}
            </option>
          ))}
        </select>
        {parent && (
          <div className="seg" role="radiogroup" aria-label={parent.label}>
            {['', ...(parent.options ?? [])].map((v) => (
              <button
                key={v || 'all'}
                role="radio"
                aria-checked={typeFilter === v}
                className={typeFilter === v ? 'on' : ''}
                onClick={() => setTypeFilter(v)}
              >
                {v ? humanize(v) : 'All'}
              </button>
            ))}
          </div>
        )}
        <select aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
          {PERIODS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </div>

      {error && <div className="banner error">{error}</div>}

      {/* Product vs Service at a glance: one tall segmented bar. */}
      {parent && splitTotal > 0 && !asTable && (
        <div className="viz-split">
          <div className="muted viz-caption">
            {parent.label}: {splitTotal} {config.labelPlural.toLowerCase()}
          </div>
          <div className="seg-bar" role="img" aria-label={split.map((r) => `${label(r.value)} ${pct(r.total, splitTotal)}%`).join(', ')}>
            {split.map((r, i) => {
              const share = pct(r.total, splitTotal);
              return (
                <div
                  key={r.value}
                  className={`seg-part s${(i % 2) + 1}`}
                  style={{ flexGrow: r.total }}
                  title={`${label(r.value)}: ${r.total} (${share}%)`}
                >
                  {share >= 12 && <span>{share}%</span>}
                </div>
              );
            })}
          </div>
          <div className="viz-legend">
            {split.map((r, i) => (
              <span key={r.value}>
                <i className={`swatch s${(i % 2) + 1}`} />
                {label(r.value)} · {r.total}
              </span>
            ))}
          </div>
        </div>
      )}

      {total === 0 ? (
        <p className="muted" style={{ fontSize: 12.5 }}>
          No {config.labelPlural.toLowerCase()} in this period yet.
        </p>
      ) : asTable ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{field?.label}</th>
                <th className="num">Count</th>
                <th className="num">Share</th>
                <th className="num">Open</th>
                <th className="num">Won</th>
                <th className="num">Lost</th>
                <th className="num">Conversion</th>
              </tr>
            </thead>
            <tbody>
              {[...ranked, ...(unset ? [unset] : [])].map((r) => (
                <tr key={r.value || 'unset'}>
                  <td>{label(r.value)}</td>
                  <td className="num">{r.total}</td>
                  <td className="num">{pct(r.total, total)}%</td>
                  <td className="num">{r.open}</td>
                  <td className="num">{r.won}</td>
                  <td className="num">{r.lost}</td>
                  <td className="num">{pct(r.won, r.total)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rank-bars">
          {[...ranked, ...(unset ? [unset] : [])].map((r) => {
            const key = r.value || 'unset';
            const share = pct(r.total, total);
            return (
              <button
                key={key}
                type="button"
                className={`rank-row${r.value ? '' : ' unset'}`}
                onClick={() => open(r.value)}
                onMouseEnter={() => setHover(key)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(key)}
                onBlur={() => setHover(null)}
                disabled={!r.value}
                aria-label={`${label(r.value)}: ${r.total}, ${share}%, ${r.won} won`}
              >
                <span className="rank-name">{label(r.value)}</span>
                <span className="rank-track">
                  <i style={{ width: `${(r.total / max) * 100}%` }} />
                </span>
                <span className="rank-fig">
                  {r.total} · {share}%
                </span>
                {hover === key && (
                  <span className="viz-tip" role="tooltip">
                    <strong>{label(r.value)}</strong>
                    <span>
                      {r.total} {config.labelPlural.toLowerCase()} · {share}% of all
                    </span>
                    <span>
                      Open {r.open} · Won {r.won} · Lost {r.lost}
                    </span>
                    <span>Conversion {pct(r.won, r.total)}%</span>
                    {r.value && <span className="muted">Click to open the list</span>}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

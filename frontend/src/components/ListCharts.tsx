/**
 * components/ListCharts.tsx - charts under the stat cards on a list page, from
 * the entity's `charts` config. Three kinds:
 *
 * - share (default): a dropdown's options as ranked bars, one hue, largest first:
 *   count and share, and as plain text the % that reached the won stage - which
 *   channel brings buyers, not just enquiries. With `stage: lost` it counts lost
 *   records only (why deals are lost), and the won % is left out.
 * - stageValue: money in each open pipeline stage, bars in pipeline order (the
 *   order is the meaning here, so they are not re-sorted by size).
 * - upcoming: money on open records by month of a date (expected closure), as
 *   columns, this month first; the ones whose date has already passed get their
 *   own column, marked and labelled, because those need a new date.
 * - monthly: money on open records per month of a date, the last N months, as
 *   columns, this month last.
 * - valueBy: money on open records per product (a dropdown) or per account (a
 *   lookup), ranked bars, top N. A product bar filters the list; an account bar
 *   opens that account.
 * - compare: two money fields side by side per month (billed vs collected), two
 *   hues with a legend, and the second as a % of the first in plain text.
 *
 * Every chart: hover for the figures, click a bar to filter the list where that
 * maps to a filter, "Show as table" for exact numbers. Numbers come from the
 * server, in the user's row scope, so they follow the same data as the list.
 */

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { humanize } from './DynamicForm';
import { shortInr } from '../features/dashboard/Charts';
import { api } from '../services/api';
import type { BreakdownRow, ChartConfig, EntityConfig, SeriesPoint } from '../types';

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);
const fullInr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const HIDE_KEY = (entity: string) => `crm.listCharts.hidden.${entity}`;

/** Filter the list: `field` = `value`, optionally inside one tab. */
export type PickHandler = (field: string, value: string, stageGroup?: 'open' | 'won' | 'lost') => void;

export function ListCharts({
  config,
  refreshKey,
  onPick,
}: {
  config: EntityConfig;
  refreshKey?: unknown;
  onPick: PickHandler;
}) {
  const charts = config.charts ?? [];
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDE_KEY(config.key)) === '1');

  if (charts.length === 0) return null;
  const toggle = () => {
    localStorage.setItem(HIDE_KEY(config.key), hidden ? '0' : '1');
    setHidden(!hidden);
  };

  return (
    <div className="list-charts">
      <button className="btn btn-sm list-charts-toggle" onClick={toggle} aria-expanded={!hidden}>
        {hidden ? 'Show charts' : 'Hide charts'}
      </button>
      {!hidden && (
        <div className="list-charts-grid">
          {charts.map((c, i) =>
            c.kind === 'compare' ? (
              <CompareChart key={i} config={config} chart={c} index={i} refreshKey={refreshKey} />
            ) : c.kind && c.kind !== 'share' ? (
              <SeriesChart key={i} config={config} chart={c} index={i} refreshKey={refreshKey} onPick={onPick} />
            ) : (
              <ShareChart key={i} config={config} chart={c} refreshKey={refreshKey} onPick={onPick} />
            ),
          )}
        </div>
      )}
    </div>
  );
}

function ChartFrame({
  title,
  subtitle,
  asTable,
  onToggle,
  children,
}: {
  title: string;
  subtitle: string;
  asTable: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="card card-pad">
      <div className="viz-head">
        <div>
          <h3 style={{ fontSize: 14, margin: 0 }}>{title}</h3>
          <div className="muted" style={{ fontSize: 12 }}>{subtitle}</div>
        </div>
        <button className="btn btn-sm" onClick={onToggle}>
          {asTable ? 'Show chart' : 'Show as table'}
        </button>
      </div>
      {children}
    </div>
  );
}

const Note = ({ children }: { children: React.ReactNode }) => (
  <div className="muted" style={{ fontSize: 12.5 }}>{children}</div>
);

function ShareChart({
  config,
  chart,
  refreshKey,
  onPick,
}: {
  config: EntityConfig;
  chart: ChartConfig;
  refreshKey?: unknown;
  onPick: PickHandler;
}) {
  const field = chart.field;
  const lostOnly = chart.stage === 'lost';
  const [rows, setRows] = useState<BreakdownRow[] | null>(null);
  const [asTable, setAsTable] = useState(false);
  const [hover, setHover] = useState<string | null>(null);

  useEffect(() => {
    api
      .breakdown(config.key, field)
      .then(setRows)
      .catch(() => setRows([]));
  }, [config.key, field, refreshKey]);

  const stages = config.pipeline.stages;
  const wonLabel = stages.find((s) => s.terminal && s.color === 'green')?.label ?? 'Won';
  const lostLabel = stages.find((s) => s.terminal && s.color === 'red')?.label ?? 'Lost';
  const fieldLabel = config.fields.find((f) => f.name === field)?.label ?? humanize(field);
  // Lost-only: each option's lost count is its size; options with none drop out.
  const sized = (rows ?? [])
    .map((r) => ({ ...r, size: lostOnly ? r.lost : r.total }))
    .filter((r) => r.size > 0)
    .sort((a, b) => b.size - a.size);
  const ordered = [...sized.filter((r) => r.value !== ''), ...sized.filter((r) => r.value === '')];
  const total = ordered.reduce((s, r) => s + r.size, 0);
  const max = Math.max(1, ...ordered.map((r) => r.size));
  const label = (v: string) => (v === '' ? 'Not set' : humanize(v));
  const subtitle = lostOnly
    ? `${lostLabel} records by ${fieldLabel.toLowerCase()}`
    : `Count and share · ${wonLabel.toLowerCase()} % per ${fieldLabel.toLowerCase()}`;

  return (
    <ChartFrame title={chart.title} subtitle={subtitle} asTable={asTable} onToggle={() => setAsTable((t) => !t)}>
      {rows === null ? (
        <Note>Loading…</Note>
      ) : total === 0 ? (
        <Note>{lostOnly ? `No ${lostLabel.toLowerCase()} records yet.` : 'No records yet.'}</Note>
      ) : asTable ? (
        <table className="chart-table">
          <thead>
            <tr>
              <th>{fieldLabel}</th>
              <th className="num">Count</th>
              <th className="num">Share</th>
              {!lostOnly && (
                <>
                  <th className="num">Open</th>
                  <th className="num">{wonLabel}</th>
                  <th className="num">{lostLabel}</th>
                  <th className="num">{wonLabel} %</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {ordered.map((r) => (
              <tr key={r.value || 'unset'}>
                <td>{label(r.value)}</td>
                <td className="num">{r.size}</td>
                <td className="num">{pct(r.size, total)}%</td>
                {!lostOnly && (
                  <>
                    <td className="num">{r.open}</td>
                    <td className="num">{r.won}</td>
                    <td className="num">{r.lost}</td>
                    <td className="num">{pct(r.won, r.total)}%</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="rank-bars">
          {ordered.map((r) => {
            const key = r.value || 'unset';
            return (
              <button
                key={key}
                type="button"
                className={`rank-row${lostOnly ? '' : ' share-row'}${r.value ? '' : ' unset'}`}
                disabled={!r.value}
                onClick={() => onPick(field, r.value, lostOnly ? 'lost' : undefined)}
                onMouseEnter={() => setHover(key)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(key)}
                onBlur={() => setHover(null)}
                aria-label={
                  lostOnly
                    ? `${label(r.value)}: ${r.size}, ${pct(r.size, total)}%`
                    : `${label(r.value)}: ${r.total}, ${pct(r.total, total)}%, ${wonLabel} ${pct(r.won, r.total)}%`
                }
              >
                <span className="rank-name">{label(r.value)}</span>
                <span className="rank-track">
                  <i style={{ width: `${(r.size / max) * 100}%` }} />
                </span>
                <span className="rank-fig">
                  {r.size} · {pct(r.size, total)}%
                </span>
                {!lostOnly && (
                  <span className="rank-conv">
                    {pct(r.won, r.total)}% <span className="muted">{wonLabel.toLowerCase()}</span>
                  </span>
                )}
                {hover === key && (
                  <span className="viz-tip" role="tooltip">
                    <strong>{label(r.value)}</strong>
                    <span>
                      {r.size} · {pct(r.size, total)}% of all{lostOnly ? ` ${lostLabel.toLowerCase()}` : ''}
                    </span>
                    {!lostOnly && (
                      <span>
                        Open {r.open} · {wonLabel} {r.won} · {lostLabel} {r.lost}
                      </span>
                    )}
                    {r.value && <span className="muted">Click to filter the list</span>}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </ChartFrame>
  );
}

function SeriesChart({
  config,
  chart,
  index,
  refreshKey,
  onPick,
}: {
  config: EntityConfig;
  chart: ChartConfig;
  index: number;
  refreshKey?: unknown;
  onPick: PickHandler;
}) {
  const [rows, setRows] = useState<SeriesPoint[] | null>(null);
  const [asTable, setAsTable] = useState(false);
  const [hover, setHover] = useState<string | null>(null);

  useEffect(() => {
    api
      .chartSeries(config.key, index)
      .then(setRows)
      .catch(() => setRows([]));
  }, [config.key, index, refreshKey]);

  const navigate = useNavigate();
  const upcoming = chart.kind === 'upcoming';
  const columns = upcoming || chart.kind === 'monthly';
  const valueBy = chart.kind === 'valueBy';
  const groupField = config.fields.find((f) => f.name === chart.groupBy);
  const groupLabel = groupField?.label ?? humanize(chart.groupBy ?? '');
  const fieldLabel = config.fields.find((f) => f.name === chart.field)?.label ?? humanize(chart.field);
  const dateLabel = config.fields.find((f) => f.name === chart.dateField)?.label ?? 'date';
  const noun = config.labelPlural.toLowerCase();
  const total = (rows ?? []).reduce((s, r) => s + r.value, 0);
  const count = (rows ?? []).reduce((s, r) => s + r.count, 0);
  const max = Math.max(1, ...(rows ?? []).map((r) => r.value));
  const openWord = recordsWord(config, chart);
  const subtitle = upcoming
    ? `Open ${noun} by ${dateLabel.toLowerCase()} month · ${shortInr(total)} in ${count}`
    : chart.kind === 'monthly'
      ? `${fieldLabel} of ${openWord} ${noun} by ${dateLabel.toLowerCase()}, last ${rows?.length ?? chart.months ?? 12} months · ${shortInr(total)} in ${count}`
      : valueBy
        ? `${fieldLabel} of ${openWord} ${noun}, largest first · top ${chart.limit ?? 10}`
        : `${fieldLabel} of open ${noun} in each stage · ${shortInr(total)} in ${count}`;
  const firstCol = columns ? 'Month' : valueBy ? groupLabel : 'Stage';
  const pick = (r: SeriesPoint) => {
    if (valueBy && groupField?.type === 'lookup') {
      if (r.label !== 'Not visible to you') navigate(`/${groupField.lookupEntity}/${r.key}`);
    } else {
      onPick(valueBy ? chart.groupBy! : config.pipeline.field, r.key);
    }
  };
  const clickHint = valueBy && groupField?.type === 'lookup' ? 'Click to open' : 'Click to filter the list';
  const tip = (r: SeriesPoint) => (
    <>
      <strong>{r.label}</strong>
      <span>
        {fullInr(r.value)} · {r.count} {r.count === 1 ? config.label.toLowerCase() : noun}
      </span>
      {r.key === 'past' && <span className="muted">{dateLabel} has passed: needs a new date</span>}
      {valueBy && <span>{pct(r.value, total)}% of the top {rows?.length ?? 0}</span>}
      {!columns && r.count > 0 && <span className="muted">{clickHint}</span>}
    </>
  );

  return (
    <ChartFrame title={chart.title} subtitle={subtitle} asTable={asTable} onToggle={() => setAsTable((t) => !t)}>
      {rows === null ? (
        <Note>Loading…</Note>
      ) : count === 0 ? (
        <Note>
          No {openWord} {noun} with {columns ? `a ${dateLabel.toLowerCase()}` : valueBy ? `a ${groupLabel.toLowerCase()}` : `a ${fieldLabel.toLowerCase()}`}{' '}
          {chart.kind === 'monthly' ? 'in these months' : 'yet'}.
        </Note>
      ) : asTable ? (
        <table className="chart-table">
          <thead>
            <tr>
              <th>{firstCol}</th>
              <th className="num">{fieldLabel}</th>
              <th className="num">Count</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>{r.label}</td>
                <td className="num">{fullInr(r.value)}</td>
                <td className="num">{r.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : columns ? (
        <div className={`month-cols${rows.length > 7 ? ' many' : ''}`} role="list">
          {rows.map((r) => (
            <div
              key={r.key}
              role="listitem"
              tabIndex={0}
              className={`month-col${r.key === 'past' ? ' past' : ''}`}
              onMouseEnter={() => setHover(r.key)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(r.key)}
              onBlur={() => setHover(null)}
              aria-label={`${r.label}: ${fullInr(r.value)}, ${r.count}`}
            >
              <span className="month-val">{r.value ? shortInr(r.value) : ''}</span>
              <span className="month-track">
                <i style={{ height: `${r.value ? Math.max(3, (r.value / max) * 100) : 0}%` }} />
              </span>
              <span className="month-label">{r.key === 'past' ? '⚠ Date passed' : r.label}</span>
              {hover === r.key && (
                <span className="viz-tip month-tip" role="tooltip">
                  {tip(r)}
                </span>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="rank-bars">
          {rows.map((r) => (
            <button
              key={r.key}
              type="button"
              className="rank-row"
              disabled={r.count === 0}
              onClick={() => pick(r)}
              onMouseEnter={() => setHover(r.key)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(r.key)}
              onBlur={() => setHover(null)}
              aria-label={`${r.label}: ${fullInr(r.value)}, ${r.count}`}
            >
              <span className="rank-name">{r.label}</span>
              <span className="rank-track">
                <i style={{ width: `${(r.value / max) * 100}%` }} />
              </span>
              <span className="rank-fig">
                {shortInr(r.value)} · {r.count}
              </span>
              {hover === r.key && (
                <span className="viz-tip" role="tooltip">
                  {tip(r)}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </ChartFrame>
  );
}

/**
 * Which records a chart counts, in words: the stages it names ("sent / part
 * paid"), or "open" - for orders, whose only open stage is Active, "active".
 */
function recordsWord(config: EntityConfig, chart: ChartConfig): string {
  const stages = config.pipeline.stages;
  if (chart.status?.length) {
    return chart.status.map((v) => (stages.find((s) => s.value === v)?.label ?? v).toLowerCase()).join(' / ');
  }
  const open = stages.filter((s) => !s.terminal);
  return open.length === 1 ? open[0].label.toLowerCase() : 'open';
}

function CompareChart({
  config,
  chart,
  index,
  refreshKey,
}: {
  config: EntityConfig;
  chart: ChartConfig;
  index: number;
  refreshKey?: unknown;
}) {
  const [rows, setRows] = useState<SeriesPoint[] | null>(null);
  const [asTable, setAsTable] = useState(false);
  const [hover, setHover] = useState<string | null>(null);

  useEffect(() => {
    api
      .chartSeries(config.key, index)
      .then(setRows)
      .catch(() => setRows([]));
  }, [config.key, index, refreshKey]);

  const label = (name?: string) => config.fields.find((f) => f.name === name)?.label ?? humanize(name ?? '');
  const first = label(chart.field);
  const second = label(chart.compareField);
  const dateLabel = label(chart.dateField).toLowerCase();
  const total = (rows ?? []).reduce((s, r) => s + r.value, 0);
  const total2 = (rows ?? []).reduce((s, r) => s + (r.value2 ?? 0), 0);
  const count = (rows ?? []).reduce((s, r) => s + r.count, 0);
  const max = Math.max(1, ...(rows ?? []).flatMap((r) => [r.value, r.value2 ?? 0]));
  const subtitle = `${recordsWord(config, chart)} ${config.labelPlural.toLowerCase()}, by ${dateLabel} month · ${shortInr(
    total2,
  )} of ${shortInr(total)} (${pct(total2, total)}%)`;

  return (
    <ChartFrame
      title={chart.title}
      subtitle={subtitle.charAt(0).toUpperCase() + subtitle.slice(1)}
      asTable={asTable}
      onToggle={() => setAsTable((t) => !t)}
    >
      {rows === null ? (
        <Note>Loading…</Note>
      ) : count === 0 ? (
        <Note>No {recordsWord(config, chart)} {config.labelPlural.toLowerCase()} in these months.</Note>
      ) : asTable ? (
        <table className="chart-table">
          <thead>
            <tr>
              <th>Month</th>
              <th className="num">{first}</th>
              <th className="num">{second}</th>
              <th className="num">{second} %</th>
              <th className="num">Count</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>{r.label}</td>
                <td className="num">{fullInr(r.value)}</td>
                <td className="num">{fullInr(r.value2 ?? 0)}</td>
                <td className="num">{r.value ? `${pct(r.value2 ?? 0, r.value)}%` : '–'}</td>
                <td className="num">{r.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <>
          <div className="viz-legend compare-legend">
            <span>
              <i className="swatch s1" /> {first}
            </span>
            <span>
              <i className="swatch s2" /> {second}
            </span>
          </div>
          <div className={`month-cols${rows.length > 7 ? ' many' : ''}`} role="list">
            {rows.map((r) => {
              const h = (v: number) => `${v ? Math.max(3, (v / max) * 100) : 0}%`;
              return (
                <div
                  key={r.key}
                  role="listitem"
                  tabIndex={0}
                  className="month-col"
                  onMouseEnter={() => setHover(r.key)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(r.key)}
                  onBlur={() => setHover(null)}
                  aria-label={`${r.label}: ${first} ${fullInr(r.value)}, ${second} ${fullInr(r.value2 ?? 0)}`}
                >
                  <span className="month-val">{r.value ? `${pct(r.value2 ?? 0, r.value)}%` : ''}</span>
                  <span className="month-track pair">
                    <i className="s1" style={{ height: h(r.value) }} />
                    <i className="s2" style={{ height: h(r.value2 ?? 0) }} />
                  </span>
                  <span className="month-label">{r.label}</span>
                  {hover === r.key && (
                    <span className="viz-tip month-tip" role="tooltip">
                      <strong>{r.label}</strong>
                      <span>
                        {first}: {fullInr(r.value)}
                      </span>
                      <span>
                        {second}: {fullInr(r.value2 ?? 0)}
                        {r.value ? ` (${pct(r.value2 ?? 0, r.value)}%)` : ''}
                      </span>
                      <span className="muted">
                        {r.count} {r.count === 1 ? config.label.toLowerCase() : config.labelPlural.toLowerCase()}
                      </span>
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </ChartFrame>
  );
}

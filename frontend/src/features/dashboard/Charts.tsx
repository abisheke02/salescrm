/**
 * features/dashboard/Charts.tsx - the three dashboard charts (dashboard.yaml).
 *
 *   Sales funnel      ranked horizontal bars, one hue, on one baseline; each step
 *                     as a share of the first. Steps are counted by current stage,
 *                     so a later step can be larger (deals entered directly).
 *   Order value       12 monthly columns, one hue, rounded data-end, recessive
 *                     grid, the financial-year start marked, hover per column.
 *   Payments by age   one tall segmented bar on an ordinal one-hue ramp (light =
 *                     not yet due, dark = 90+ days), legend with amounts, and a
 *                     table view - the light steps carry no text, so the numbers
 *                     always live in the legend/table.
 *
 * Every chart has a table view and hover detail; colours are CSS variables with
 * a separate, validated dark-mode set (index.css).
 */

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../services/api';
import type { DashboardCharts } from '../../types';

/** ₹ in Indian short form for axes and labels: ₹45K, ₹2.5L, ₹1.2Cr. */
export function shortInr(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e7) return `₹${+(n / 1e7).toFixed(1)}Cr`;
  if (a >= 1e5) return `₹${+(n / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `₹${+(n / 1e3).toFixed(0)}K`;
  return `₹${Math.round(n)}`;
}
const fullInr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

export function DashboardChartsPanel() {
  const [data, setData] = useState<DashboardCharts | null>(null);
  useEffect(() => {
    api
      .dashboardCharts()
      .then(setData)
      .catch(() => setData({}));
  }, []);
  if (!data || (!data.funnel && !data.trend && !data.ageing)) return null;

  return (
    <div className="dash-charts">
      {data.funnel && <Funnel chart={data.funnel} />}
      {data.ageing && <Ageing chart={data.ageing} />}
      {data.trend && <Trend chart={data.trend} />}
    </div>
  );
}

function ChartCard({
  title,
  subtitle,
  asTable,
  onToggle,
  wide,
  children,
}: {
  title: string;
  subtitle?: string;
  asTable: boolean;
  onToggle: () => void;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={`card card-pad chart-card${wide ? ' wide' : ''}`}>
      <div className="viz-head">
        <div>
          <h3 style={{ fontSize: 14, margin: 0 }}>{title}</h3>
          {subtitle && <div className="muted" style={{ fontSize: 12 }}>{subtitle}</div>}
        </div>
        <button className="btn btn-sm" onClick={onToggle}>
          {asTable ? 'Show chart' : 'Show as table'}
        </button>
      </div>
      {children}
    </div>
  );
}

// --- funnel ------------------------------------------------------------------

function Funnel({ chart }: { chart: NonNullable<DashboardCharts['funnel']> }) {
  const [asTable, setAsTable] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const navigate = useNavigate();
  const first = chart.steps[0]?.value ?? 0;
  const max = Math.max(1, ...chart.steps.map((s) => s.value));

  return (
    <ChartCard
      title={chart.title}
      subtitle={`Each step as a share of ${chart.steps[0]?.label.toLowerCase() ?? 'the first'}, by current stage`}
      asTable={asTable}
      onToggle={() => setAsTable((t) => !t)}
    >
      {asTable ? (
        <table className="chart-table">
          <thead>
            <tr>
              <th>Step</th>
              <th className="num">Count</th>
              <th className="num">Of {chart.steps[0]?.label.toLowerCase()}</th>
              <th className="num">Of previous step</th>
            </tr>
          </thead>
          <tbody>
            {chart.steps.map((s, i) => (
              <tr key={s.label}>
                <td>{s.label}</td>
                <td className="num">{s.value}</td>
                <td className="num">{pct(s.value, first)}%</td>
                <td className="num">{i === 0 ? '—' : `${pct(s.value, chart.steps[i - 1].value)}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="rank-bars">
          {chart.steps.map((s, i) => (
            <button
              key={s.label}
              type="button"
              className="rank-row funnel-row"
              onClick={() => navigate(`/${s.entity}`)}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              aria-label={`${s.label}: ${s.value}, ${pct(s.value, first)}% of ${chart.steps[0].label}`}
            >
              <span className="rank-name">{s.label}</span>
              <span className="rank-track">
                <i style={{ width: `${(s.value / max) * 100}%` }} />
              </span>
              <span className="rank-fig">
                {s.value} · {pct(s.value, first)}%
              </span>
              {hover === i && (
                <span className="viz-tip" role="tooltip">
                  <strong>{s.label}</strong>
                  <span>{s.value} records</span>
                  <span>
                    {pct(s.value, first)}% of {chart.steps[0].label.toLowerCase()}
                  </span>
                  {i > 0 && <span>{pct(s.value, chart.steps[i - 1].value)}% of {chart.steps[i - 1].label.toLowerCase()}</span>}
                  <span className="muted">Click to open the list</span>
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </ChartCard>
  );
}

// --- monthly trend -----------------------------------------------------------

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (ym: string, long = false) => {
  const [y, m] = ym.split('-').map(Number);
  return long ? `${MONTH[m - 1]} ${y}` : MONTH[m - 1];
};

/** A round axis top and 3 gridlines, so ticks read as ₹1L, ₹2L... not ₹1.37L. */
function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const f of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (f * p >= v) return f * p;
  return 10 * p;
}

function Trend({ chart }: { chart: NonNullable<DashboardCharts['trend']> }) {
  const [asTable, setAsTable] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const months = chart.months;
  const top = niceMax(Math.max(...months.map((m) => m.value)));
  const total = months.reduce((s, m) => s + m.value, 0);
  const W = 720;
  const H = 220;
  const pad = { l: 48, r: 12, t: 16, b: 26 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const slot = plotW / months.length;
  const barW = Math.min(36, slot * 0.6);
  const y = (v: number) => pad.t + plotH - (v / top) * plotH;
  const maxIdx = months.reduce((best, m, i) => (m.value > months[best].value ? i : best), 0);
  const last = months.length - 1;

  return (
    <ChartCard
      title={chart.title}
      subtitle={`Last ${months.length} months · ${fullInr(total)} in total`}
      asTable={asTable}
      onToggle={() => setAsTable((t) => !t)}
      wide
    >
      {asTable ? (
        <table className="chart-table">
          <thead>
            <tr>
              <th>Month</th>
              <th className="num">Value</th>
              <th className="num">Records</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <td>{monthLabel(m.month, true)}</td>
                <td className="num">{fullInr(m.value)}</td>
                <td className="num">{m.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="trend-wrap">
          <svg viewBox={`0 0 ${W} ${H}`} className="trend-svg" role="img" aria-label={`${chart.title}, ${months.length} months`}>
            {[0, 1 / 3, 2 / 3, 1].map((f) => (
              <g key={f}>
                <line x1={pad.l} x2={W - pad.r} y1={y(top * f)} y2={y(top * f)} className={f === 0 ? 'axis' : 'grid'} />
                <text x={pad.l - 6} y={y(top * f) + 4} textAnchor="end" className="tick">
                  {shortInr(top * f)}
                </text>
              </g>
            ))}
            {months.map((m, i) => {
              const cx = pad.l + slot * i + slot / 2;
              const h = Math.max(0, plotH - (y(m.value) - pad.t));
              const isFyStart = m.month.endsWith('-04') && i > 0;
              return (
                <g key={m.month}>
                  {isFyStart && (
                    <>
                      <line x1={cx - slot / 2} x2={cx - slot / 2} y1={pad.t - 6} y2={pad.t + plotH} className="fy-line" />
                      <text x={cx - slot / 2 + 4} y={pad.t - 4} className="tick">
                        FY {m.month.slice(2, 4)}-{String(Number(m.month.slice(2, 4)) + 1).padStart(2, '0')}
                      </text>
                    </>
                  )}
                  {m.value > 0 && (
                    <path
                      className={`col${hover === i ? ' on' : ''}`}
                      d={roundedTop(cx - barW / 2, y(m.value), barW, h, Math.min(4, h))}
                    />
                  )}
                  {(i === maxIdx || i === last) && m.value > 0 && (
                    <text x={cx} y={y(m.value) - 5} textAnchor="middle" className="val">
                      {shortInr(m.value)}
                    </text>
                  )}
                  <text x={cx} y={H - 8} textAnchor="middle" className="tick">
                    {monthLabel(m.month)}
                  </text>
                  {/* Hit target: the whole column slot, bigger than the bar. */}
                  <rect
                    x={cx - slot / 2}
                    y={pad.t}
                    width={slot}
                    height={plotH}
                    fill="transparent"
                    onMouseEnter={() => setHover(i)}
                    onMouseLeave={() => setHover(null)}
                  />
                </g>
              );
            })}
          </svg>
          {hover !== null && (
            <div
              className="viz-tip trend-tip"
              role="tooltip"
              style={{ left: `${((pad.l + slot * hover + slot / 2) / W) * 100}%` }}
            >
              <strong>{monthLabel(months[hover].month, true)}</strong>
              <span>{fullInr(months[hover].value)}</span>
              <span>
                {months[hover].count} record{months[hover].count === 1 ? '' : 's'}
              </span>
            </div>
          )}
        </div>
      )}
    </ChartCard>
  );
}

/** A column with only its top corners rounded: the data end, not the baseline. */
function roundedTop(x: number, y: number, w: number, h: number, r: number): string {
  if (h <= 0) return '';
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

// --- payments by age ---------------------------------------------------------

function Ageing({ chart }: { chart: NonNullable<DashboardCharts['ageing']> }) {
  const [asTable, setAsTable] = useState(false);
  const total = chart.buckets.reduce((s, b) => s + b.amount, 0);
  const late = chart.buckets.slice(1).reduce((s, b) => s + b.amount, 0);
  const navigate = useNavigate();

  return (
    <ChartCard
      title={chart.title}
      subtitle={total ? `${fullInr(total)} owed · ${fullInr(late)} (${pct(late, total)}%) past due` : 'Nothing owed right now'}
      asTable={asTable}
      onToggle={() => setAsTable((t) => !t)}
    >
      {total === 0 ? null : asTable ? (
        <table className="chart-table">
          <thead>
            <tr>
              <th>Age</th>
              <th className="num">Amount</th>
              <th className="num">Share</th>
              <th className="num">Invoices</th>
            </tr>
          </thead>
          <tbody>
            {chart.buckets.map((b) => (
              <tr key={b.label}>
                <td>{b.label}</td>
                <td className="num">{fullInr(b.amount)}</td>
                <td className="num">{pct(b.amount, total)}%</td>
                <td className="num">{b.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <>
          <div
            className="seg-bar age-bar"
            role="img"
            aria-label={chart.buckets.map((b) => `${b.label} ${fullInr(b.amount)}`).join(', ')}
            onClick={() => navigate(`/${chart.entity}`)}
          >
            {chart.buckets.map((b, i) =>
              b.amount > 0 ? (
                <div
                  key={b.label}
                  className={`seg-part age-${i}`}
                  style={{ flexGrow: b.amount }}
                  title={`${b.label}: ${fullInr(b.amount)} (${pct(b.amount, total)}%), ${b.count} invoice${b.count === 1 ? '' : 's'}`}
                >
                  {pct(b.amount, total) >= 14 && <span>{pct(b.amount, total)}%</span>}
                </div>
              ) : null,
            )}
          </div>
          <div className="age-legend">
            {chart.buckets.map((b, i) => (
              <div key={b.label} className={b.amount ? '' : 'muted'}>
                <i className={`swatch age-${i}`} />
                <span className="age-name">{b.label}</span>
                <span className="age-amt">{fullInr(b.amount)}</span>
                <span className="muted age-n">{b.count}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </ChartCard>
  );
}

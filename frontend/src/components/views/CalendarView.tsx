/**
 * components/views/CalendarView - A month grid of records placed by one date field.
 *
 * Config-driven like every other view: the entity's `views.calendar.dateField` says
 * which date places a record (an appointment's date, a deal's expected closing, a
 * lead's next follow-up), and an optional `timeField` orders and labels the day.
 * The page asks the server for the month's records only; nothing is filtered here.
 */

import { Link } from 'react-router-dom';
import { flatten } from '../../services/api';
import type { CrmRecord, EntityConfig } from '../../types';

export interface CalendarSettings {
  dateField: string;
  timeField?: string;
}

interface Props {
  config: EntityConfig;
  settings: CalendarSettings;
  rows: CrmRecord[];
  /** Any date inside the month being shown. */
  month: Date;
  onMonthChange: (month: Date) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MAX_PER_DAY = 3;

const pad = (n: number) => String(n).padStart(2, '0');

/** yyyy-mm-dd in local time. */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A stored date, whether the API sent "2026-12-02" or a full timestamp for a date column. */
export function recordDay(value: unknown): string | null {
  if (typeof value !== 'string' || value === '') return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : dayKey(parsed);
}

/** The first and last day of a month, as the query bounds the server expects. */
export function monthRange(month: Date): { from: string; to: string } {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  return { from: dayKey(first), to: dayKey(last) };
}

export function CalendarView({ config, settings, rows, month, onMonthChange }: Props) {
  const year = month.getFullYear();
  const index = month.getMonth();
  const daysInMonth = new Date(year, index + 1, 0).getDate();
  const leading = new Date(year, index, 1).getDay();
  const today = dayKey(new Date());

  const byDay = new Map<string, CrmRecord[]>();
  for (const record of rows) {
    const flat = flatten(record);
    const key = recordDay(flat[settings.dateField]);
    if (!key) continue;
    byDay.set(key, [...(byDay.get(key) ?? []), record]);
  }
  const timeOf = (record: CrmRecord) =>
    settings.timeField ? String(flatten(record)[settings.timeField] ?? '') : '';
  for (const list of byDay.values()) {
    list.sort((a, b) => timeOf(a).localeCompare(timeOf(b)) || a.full_name.localeCompare(b.full_name));
  }

  const stageColor = (status: string) =>
    config.pipeline.stages.find((s) => s.value === status)?.color ?? 'slate';

  const cells: (number | null)[] = [
    ...Array.from({ length: leading }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const title = month.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const shift = (by: number) => onMonthChange(new Date(year, index + by, 1));
  const inMonth = rows.filter((r) => recordDay(flatten(r)[settings.dateField])).length;

  return (
    <div className="cal">
      <div className="cal-head">
        <div className="cal-nav">
          <button className="btn btn-sm" onClick={() => shift(-1)} aria-label="Previous month">
            ‹
          </button>
          <button className="btn btn-sm" onClick={() => onMonthChange(new Date())}>
            Today
          </button>
          <button className="btn btn-sm" onClick={() => shift(1)} aria-label="Next month">
            ›
          </button>
        </div>
        <h2>{title}</h2>
        <span className="muted">
          {inMonth} {config.labelPlural.toLowerCase()}
        </span>
      </div>

      <div className="cal-grid cal-weekdays">
        {WEEKDAYS.map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>

      <div className="cal-grid">
        {cells.map((day, i) => {
          if (day === null) return <div key={`b${i}`} className="cal-cell blank" />;
          const key = `${year}-${pad(index + 1)}-${pad(day)}`;
          const items = byDay.get(key) ?? [];
          return (
            <div key={key} className={`cal-cell${key === today ? ' today' : ''}`}>
              <div className="cal-day">{day}</div>
              {items.slice(0, MAX_PER_DAY).map((record) => (
                <Link
                  key={record.id}
                  to={`/${config.key}/${record.id}`}
                  className={`cal-item ${stageColor(record.status)}`}
                  title={`${record.full_name}${timeOf(record) ? ` at ${timeOf(record)}` : ''}`}
                >
                  {timeOf(record) && <strong>{timeOf(record)} </strong>}
                  {record.full_name}
                </Link>
              ))}
              {items.length > MAX_PER_DAY && (
                <div className="cal-more">+{items.length - MAX_PER_DAY} more</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

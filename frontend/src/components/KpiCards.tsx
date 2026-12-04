/**
 * components/KpiCards.tsx - the row of stat cards at the top of a list and on
 * the dashboard. Which cards, and what each counts, come from the entity's
 * `kpis` config; the numbers come from GET /:entity/reports/kpis, already in
 * the user's row scope.
 *
 * Each card: an icon in a tinted square, the label in the card's tone, the
 * number large, a hint under it, and a tone bar on the right edge. The label
 * text is the tone colour's dark step, so it stays readable; the tone itself is
 * only ever a mark (icon, bar), never the number.
 *
 * A card opens the records it counts: on a list page `onPick` filters the list
 * in place; elsewhere (the dashboard) it links to `/<entity>?kpi=<index>`. The
 * server applies the card's own rules, so the list total matches the number.
 *
 * `compact` (the dashboard): icon beside the label and number, hint in the
 * tooltip, no weekly spark - so every entity's row fits on one screen.
 */

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import type { KpiValue } from '../types';
import { Icon } from './Icon';

export function formatKpi(k: KpiValue): string {
  if (k.format === 'percent') return `${k.value}%`;
  if (k.format === 'currency') return `₹${Math.round(k.value).toLocaleString('en-IN')}`;
  return k.value.toLocaleString('en-IN');
}

/**
 * Six weekly mini columns at the foot of a card, oldest left. The current week
 * is the solid tone; earlier weeks are the same hue, lighter, so the eye lands
 * on "this week" and reads the rest as context. Hover a column for its value.
 */
function Spark({ values, format }: { values: number[]; format: (v: number) => string }) {
  const max = Math.max(1, ...values);
  const weekEnding = (back: number) => {
    const d = new Date();
    d.setDate(d.getDate() - 7 * back);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
  };
  return (
    <div
      className="kpi-spark"
      role="img"
      aria-label={`Last 6 weeks: ${values.map(format).join(', ')}`}
    >
      {values.map((v, i) => {
        const back = values.length - 1 - i;
        return (
          <i
            key={i}
            className={back === 0 ? 'now' : ''}
            style={{ height: `${Math.max(v ? 12 : 4, (v / max) * 100)}%` }}
            title={`${back === 0 ? 'This week' : `Week to ${weekEnding(back)}`}: ${format(v)}`}
          />
        );
      })}
    </div>
  );
}

export function KpiCards({
  entity,
  refreshKey,
  compact = false,
  active,
  onPick,
}: {
  entity: string;
  refreshKey?: unknown;
  compact?: boolean;
  /** The card whose records the list is showing, highlighted. */
  active?: number;
  /** Filter the current list to a card's records, instead of linking. */
  onPick?: (index: number) => void;
}) {
  const [cards, setCards] = useState<KpiValue[] | null>(null);

  useEffect(() => {
    let live = true;
    api
      .kpis(entity)
      .then((rows) => live && setCards(rows))
      .catch(() => live && setCards([]));
    return () => {
      live = false;
    };
  }, [entity, refreshKey]);

  if (!cards || cards.length === 0) return null;
  return (
    <div className={`kpi-grid${compact ? ' compact' : ''}`}>
      {cards.map((k) => {
        const className = `kpi tone-${k.tone ?? 'slate'}${k.index !== undefined ? ' clickable' : ''}${
          active !== undefined && active === k.index ? ' on' : ''
        }`;
        const what = k.format === 'percent' ? 'the won records' : 'these records';
        const title = `${k.hint ? `${k.hint}. ` : ''}${k.index !== undefined ? `Click to open ${what}` : ''}`;
        const body = (
          <>
            <span className="kpi-icon">
              <Icon name={k.icon} size={compact ? 15 : undefined} />
            </span>
            <div className="kpi-text">
              <div className="kpi-label">{k.label}</div>
              <div className={`kpi-value${formatKpi(k).length > 10 ? ' long' : ''}`}>{formatKpi(k)}</div>
              {!compact && k.hint && <div className="kpi-hint">{k.hint}</div>}
              {!compact && k.spark && <Spark values={k.spark} format={(v) => formatKpi({ ...k, value: v })} />}
            </div>
          </>
        );
        if (k.index === undefined) {
          return (
            <div className={className} key={k.label} title={title || undefined}>
              {body}
            </div>
          );
        }
        return onPick ? (
          <button
            type="button"
            className={className}
            key={k.label}
            title={title}
            aria-pressed={active === k.index}
            onClick={() => onPick(k.index!)}
          >
            {body}
          </button>
        ) : (
          <Link className={className} key={k.label} title={title} to={`/${entity}?kpi=${k.index}`}>
            {body}
          </Link>
        );
      })}
    </div>
  );
}

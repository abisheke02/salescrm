/**
 * components/Icon.tsx - the small line icons used on stat cards and section heads.
 *
 * Drawn here as plain SVG paths (24px grid, 1.8 stroke) so the app needs no icon
 * package. Names are what a config writes in `kpis[].icon`; an unknown name
 * draws a dot rather than breaking the card.
 */

const PATHS: Record<string, string> = {
  'user-plus': 'M15 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1 M8.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7 M19 8v6 M16 11h6',
  users: 'M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1 M9 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7 M22 19v-1a4 4 0 0 0-3-3.9 M16 3.1a3.5 3.5 0 0 1 0 6.8',
  alarm: 'M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16 M12 9v4l2 2 M5 3 2 6 M22 6l-3-3',
  'thumbs-up': 'M7 10v11 M15 5.9 14 10h5.8a2 2 0 0 1 2 2.3l-1.4 7A2 2 0 0 1 18.5 21H7V10l4-8a3 3 0 0 1 4 3.9 M3 10h4v11H3z',
  'arrow-right': 'M3 12h14 M13 8l4 4-4 4 M20 7v10',
  'trending-up': 'M3 17l6-6 4 4 8-8 M15 7h6v6',
  building: 'M4 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17 M16 9h3a1 1 0 0 1 1 1v11 M2 21h20 M8 7h4 M8 11h4 M8 15h4',
  'badge-check': 'M12 3l2.4 1.8 3 .2.9 2.9 2.3 1.9-1 2.8 1 2.8-2.3 1.9-.9 2.9-3 .2L12 21l-2.4-1.8-3-.2-.9-2.9L3.4 14.2l1-2.8-1-2.8 2.3-1.9.9-2.9 3-.2z M9 12l2 2 4-4',
  target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18 M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M12 12h.01',
  'plus-square': 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2 M12 8v8 M8 12h8',
  'log-out': 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4 M16 17l5-5-5-5 M21 12H9',
  layers: 'M12 2 2 7l10 5 10-5z M2 17l10 5 10-5 M2 12l10 5 10-5',
  wallet: 'M3 7a2 2 0 0 1 2-2h13v4 M3 7v11a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2 M16 14h.01',
  trophy: 'M8 21h8 M12 17v4 M7 4h10v5a5 5 0 0 1-10 0z M17 5h3v2a3 3 0 0 1-3 3 M7 5H4v2a3 3 0 0 0 3 3',
  package: 'M21 8 12 3 3 8v8l9 5 9-5z M3 8l9 5 9-5 M12 13v8 M7.5 5.5l9 5',
  calendar: 'M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2 M16 2v4 M8 2v4 M3 10h18',
  'x-circle': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18 M15 9l-6 6 M9 9l6 6',
  'file-text': 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z M14 3v6h6 M8 13h8 M8 17h6',
  'file-warning': 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z M14 3v6h6 M12 12v3 M12 18h.01',
  pencil: 'M17 3l4 4L8 20H4v-4z M14 6l4 4',
  megaphone: 'M3 11v2a1 1 0 0 0 1 1h3l6 4V6L7 10H4a1 1 0 0 0-1 1 M17 8a5 5 0 0 1 0 8 M7 14l1 6h3l-1-5',
  'arrow-right-sm': 'M5 12h14 M13 6l6 6-6 6',
  funnel: 'M3 4h18l-7 8v6l-4 2v-8z',
  'chart-bar': 'M4 20V10 M10 20V4 M16 20v-7 M22 20H2',
};

export function Icon({ name, size = 20 }: { name?: string; size?: number }) {
  const d = (name && PATHS[name]) || '';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {d ? d.split(' M').map((part, i) => <path key={i} d={i === 0 ? part : `M${part}`} />) : <circle cx="12" cy="12" r="3" />}
    </svg>
  );
}

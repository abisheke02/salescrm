/**
 * components/TopbarTitle.tsx - a page's title and one-line subtitle, shown in
 * the top bar (the #topbar-title slot in App.tsx) instead of a heading block in
 * the page, so the page's content starts higher.
 */

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export function TopbarTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById('topbar-title')), []);
  if (!slot) return null;
  return createPortal(
    <>
      <h1>{title}</h1>
      {subtitle && <p>{subtitle}</p>}
    </>,
    slot,
  );
}

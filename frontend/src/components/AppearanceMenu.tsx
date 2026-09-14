/**
 * components/AppearanceMenu.tsx - Light/dark, brand colour, density.
 *
 * A small popover in the top bar. Everything it changes is a CSS variable or a
 * data attribute on the root element, so nothing re-renders and the choice
 * survives a reload.
 */

import { useEffect, useRef, useState } from 'react';
import { useTheme, type Density, type ThemeMode } from '../hooks/useTheme';

export function AppearanceMenu() {
  const { mode, setMode, brand, setBrand, density, setDensity, themes } = useTheme();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close on an outside click or Escape, like any other menu.
  useEffect(() => {
    if (!open) return;

    function onClick(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }

    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="appearance" ref={ref}>
      <button
        className="btn btn-sm"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title="Appearance"
      >
        {mode === 'dark' ? '☾' : '☀'} Appearance
      </button>

      {open && (
        <div className="appearance-panel">
          <div className="appearance-group">
            <div className="appearance-label">Theme</div>
            <div className="seg">
              {(['light', 'dark'] as ThemeMode[]).map((option) => (
                <button
                  key={option}
                  className={mode === option ? 'on' : ''}
                  onClick={() => setMode(option)}
                >
                  {option === 'light' ? 'Light' : 'Dark'}
                </button>
              ))}
            </div>
          </div>

          <div className="appearance-group">
            <div className="appearance-label">Brand colour</div>
            <div className="swatches">
              {themes.map((theme) => (
                <button
                  key={theme.key}
                  className={`swatch${brand === theme.key ? ' on' : ''}`}
                  style={{ background: theme.accent }}
                  onClick={() => setBrand(theme.key)}
                  title={`${theme.name} — ${theme.description}`}
                  aria-label={theme.name}
                />
              ))}
            </div>
            <div className="appearance-hint">
              {themes.find((t) => t.key === brand)?.name}. Status colours stay fixed, so a
              lost lead is always red.
            </div>
          </div>

          <div className="appearance-group">
            <div className="appearance-label">Density</div>
            <div className="seg">
              {(['comfortable', 'compact'] as Density[]).map((option) => (
                <button
                  key={option}
                  className={density === option ? 'on' : ''}
                  onClick={() => setDensity(option)}
                >
                  {option === 'comfortable' ? 'Comfortable' : 'Compact'}
                </button>
              ))}
            </div>
            <div className="appearance-hint">
              Compact fits noticeably more rows on screen.
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

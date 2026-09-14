/**
 * hooks/useTheme.tsx - Appearance: light/dark, brand colour, density.
 *
 * Pattern taken from the VisionNex HQ build (research/vision), rebuilt on CSS
 * variables rather than Tailwind so it needs no dependency.
 *
 * The principle worth keeping from that build: a brand theme recolours the
 * accent only - buttons, links, focus rings. STATUS COLOURS DO NOT CHANGE.
 * A "Lost" badge has to stay red whatever the client's brand colour is, or the
 * one thing a salesperson reads at a glance stops being readable.
 *
 * Why brand themes earn their place here: this product ships to five different
 * businesses. Each one seeing their own colour costs one config value.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type ThemeMode = 'light' | 'dark';
export type Density = 'comfortable' | 'compact';

export interface BrandTheme {
  key: string;
  name: string;
  description: string;
  /** Drives --accent. Everything else is derived in CSS. */
  accent: string;
  accentDark: string;
  /** Light tint for selected/hover states. Dark mode derives its own. */
  accentSoft: string;
  /** The sidebar gradient. Deeper than the accent so the nav reads as its own
   *  surface rather than a large block of the button colour. */
  gradientStart: string;
  gradientEnd: string;
}

export const BRAND_THEMES: BrandTheme[] = [
  {
    key: 'visionnex',
    gradientStart: '#0f3d2a',
    gradientEnd: '#2f9c6a',
    name: 'VisionNex Green',
    description: 'The default. Calm, and not a colour every other CRM uses.',
    accent: '#1f6f4a',
    accentDark: '#1a5c3e',
    accentSoft: '#e8f3ed',
  },
  {
    key: 'corporate',
    gradientStart: '#1e3a8a',
    gradientEnd: '#3b82f6',
    name: 'Corporate Blue',
    description: 'Crisp professional blue.',
    accent: '#2563eb',
    accentDark: '#1d4ed8',
    accentSoft: '#dbeafe',
  },
  {
    key: 'ocean',
    gradientStart: '#0f766e',
    gradientEnd: '#22d3ee',
    name: 'Deep Ocean',
    description: 'Teal and cyan.',
    accent: '#0d9488',
    accentDark: '#0f766e',
    accentSoft: '#ccfbf1',
  },
  {
    key: 'violet',
    gradientStart: '#4338ca',
    gradientEnd: '#a855f7',
    name: 'Royal Violet',
    description: 'Indigo to violet.',
    accent: '#7c3aed',
    accentDark: '#6d28d9',
    accentSoft: '#ede9fe',
  },
  {
    key: 'sunset',
    gradientStart: '#9a3412',
    gradientEnd: '#fb923c',
    name: 'Warm Sunset',
    description: 'Energetic orange.',
    accent: '#ea580c',
    accentDark: '#c2410c',
    accentSoft: '#ffedd5',
  },
  {
    key: 'crimson',
    gradientStart: '#9f1239',
    gradientEnd: '#fb7185',
    name: 'Crimson Rose',
    description: 'Confident red.',
    accent: '#e11d48',
    accentDark: '#be123c',
    accentSoft: '#ffe4e6',
  },
];

interface ThemeState {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  brand: string;
  setBrand: (key: string) => void;
  density: Density;
  setDensity: (density: Density) => void;
  themes: BrandTheme[];
}

const ThemeContext = createContext<ThemeState | null>(null);

const KEYS = {
  mode: 'crm.theme',
  brand: 'crm.brand',
  density: 'crm.density',
};

/** localStorage throws in some privacy modes; a preference is never worth a crash. */
function read(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(
    () => (read(KEYS.mode, 'light') === 'dark' ? 'dark' : 'light'),
  );
  const [brand, setBrandState] = useState<string>(() => {
    const saved = read(KEYS.brand, 'visionnex');
    return BRAND_THEMES.some((t) => t.key === saved) ? saved : 'visionnex';
  });
  const [density, setDensityState] = useState<Density>(
    () => (read(KEYS.density, 'comfortable') === 'compact' ? 'compact' : 'comfortable'),
  );

  useEffect(() => {
    const root = document.documentElement;
    const theme = BRAND_THEMES.find((t) => t.key === brand) ?? BRAND_THEMES[0];

    root.dataset.theme = mode;
    root.dataset.density = density;
    root.style.setProperty('--accent', theme.accent);
    root.style.setProperty('--gradient-start', theme.gradientStart);
    root.style.setProperty('--gradient-end', theme.gradientEnd);
    root.style.setProperty('--accent-dark', theme.accentDark);
    // In dark mode the light tint is unreadable, so it is mixed against the
    // page background instead of being used as-is.
    root.style.setProperty(
      '--accent-soft',
      mode === 'dark'
        ? `color-mix(in srgb, ${theme.accent} 24%, #0f1115)`
        : theme.accentSoft,
    );

    write(KEYS.mode, mode);
    write(KEYS.brand, brand);
    write(KEYS.density, density);
  }, [mode, brand, density]);

  const setMode = useCallback((next: ThemeMode) => setModeState(next), []);
  const setBrand = useCallback((next: string) => setBrandState(next), []);
  const setDensity = useCallback((next: Density) => setDensityState(next), []);

  const value = useMemo<ThemeState>(
    () => ({ mode, setMode, brand, setBrand, density, setDensity, themes: BRAND_THEMES }),
    [mode, setMode, brand, setBrand, density, setDensity],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeState {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}

import { useSyncExternalStore } from 'react';

/**
 * Dark or light color theme. The choice is saved on this device and applied as `data-theme` on <html>,
 * which switches the palette in src/styles/_themes.scss. index.html applies the saved choice before the
 * first paint so the page never flashes the other theme; keep THEME_STORAGE_KEY in step with it.
 */
export type Theme = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'mdu-theme';
export const DEFAULT_THEME: Theme = 'dark';

/** Browser UI color (address bar, PWA title bar) per theme: the app bar surface. */
const THEME_COLOR: Record<Theme, string> = { dark: '#111827', light: '#ffffff' };

const isTheme = (value: unknown): value is Theme => value === 'dark' || value === 'light';

function readSavedTheme(): Theme {
  try {
    const saved = globalThis.localStorage?.getItem(THEME_STORAGE_KEY);
    return isTheme(saved) ? saved : DEFAULT_THEME;
  } catch {
    // Storage can be unavailable (private mode, blocked cookies): fall back to the default.
    return DEFAULT_THEME;
  }
}

let currentTheme: Theme = readSavedTheme();
const listeners = new Set<() => void>();

function applyTheme(theme: Theme) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
}

function notify() {
  listeners.forEach((listener) => listener());
}

export function getTheme(): Theme {
  return currentTheme;
}

export function setTheme(theme: Theme) {
  if (theme === currentTheme) return;
  currentTheme = theme;
  try {
    globalThis.localStorage?.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Not saved, but still applied for this visit.
  }
  applyTheme(theme);
  notify();
}

export function toggleTheme() {
  setTheme(currentTheme === 'dark' ? 'light' : 'dark');
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Applies the saved theme and follows changes made in other tabs. Call once at startup. */
export function initTheme() {
  applyTheme(currentTheme);
  if (typeof window === 'undefined') return;
  window.addEventListener('storage', (event) => {
    if (event.key !== THEME_STORAGE_KEY) return;
    const next = isTheme(event.newValue) ? event.newValue : DEFAULT_THEME;
    if (next === currentTheme) return;
    currentTheme = next;
    applyTheme(next);
    notify();
  });
}

/** The active theme, re-rendering when it changes. */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, getTheme, () => DEFAULT_THEME);
}

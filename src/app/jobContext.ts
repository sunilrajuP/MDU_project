// Remembers which job a state-routed surveyor screen (/survey/runbook, /survey/map, ...) was showing.
// The jobRef normally travels in router `location.state`, which is lost when the screen is opened in a fresh tab or
// the installed PWA is relaunched; without it the screen bounced to My Jobs. localStorage is read synchronously so the
// route can render on the first pass, with no API call involved.

const PREFIX = 'mdu.jobContext:';

function safe<T>(run: () => T, fallback: T): T {
  try { return run(); } catch { return fallback; }
}

export function rememberJobRef(pathname: string, jobRef: string): void {
  safe(() => localStorage.setItem(PREFIX + pathname, jobRef), undefined);
}

export function recallJobRef(pathname: string): string {
  return safe(() => localStorage.getItem(PREFIX + pathname) ?? '', '');
}

export function clearJobContext(): void {
  safe(() => {
    Object.keys(localStorage).filter((key) => key.startsWith(PREFIX)).forEach((key) => localStorage.removeItem(key));
  }, undefined);
}

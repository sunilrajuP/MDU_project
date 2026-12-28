// Request counter: records every fetch the app makes so duplicate / needless calls can be measured, not guessed.
//
// It only observes. Calls (and failures) pass through untouched, and nothing here is read by app logic.
// On by default in `npm run dev`; in a production build it is off until you run, in the browser console:
//     localStorage.setItem('mdu:requestLog', '1'); location.reload()
// Then use `__mdu.summary()`, `__mdu.failures()`, `__mdu.mark('label')` and `__mdu.reset()`.
//
// What it counts: requests the *page* issues. A cacheable GET that the service worker answers shows up in DevTools as
// two rows ("(ServiceWorker)" and the worker's own network row); the page issued one request, so it is counted once.
// Online, that one request is one server hit.

export interface LoggedRequest {
  at: number;
  /** Label set with `mark()` when the request was made, to group requests by user flow. */
  mark: string;
  method: string;
  /** The URL path with numeric ids replaced by `{id}`, so the same endpoint groups together. */
  endpoint: string;
  url: string;
  status: number;
  ms: number;
  /** Server's error text for a non-2xx answer (message / detail / title), when it sent one. */
  error?: string;
}

const FLAG_KEY = 'mdu:requestLog';
const WRAPPED = Symbol.for('mdu.requestLog.wrapped');

let entries: LoggedRequest[] = [];
let currentMark = '';

/** `/api/jobs/12/survey-sessions/34/responses` -> `/api/jobs/{id}/survey-sessions/{id}/responses`. */
export function normalizeEndpoint(url: string): string {
  const path = ((): string => {
    try {
      return new URL(url, 'http://local').pathname;
    } catch {
      return url.split('?')[0];
    }
  })();
  return path.split('/').map((part) => (/^\d+$/.test(part) || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(part) ? '{id}' : part)).join('/');
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function errorText(body: string): string | undefined {
  const text = body.trim();
  if (!text) return undefined;
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const found = ['message', 'detail', 'title', 'error'].map((key) => parsed[key]).find((value) => typeof value === 'string' && value);
    const errors = parsed.errors ? ` ${JSON.stringify(parsed.errors).slice(0, 200)}` : '';
    if (found) return `${String(found)}${errors}`.slice(0, 300);
  } catch {
    /* plain text */
  }
  return text.slice(0, 300);
}

function record(entry: LoggedRequest): void {
  entries.push(entry);
}

export const requestLog = {
  entries: (): readonly LoggedRequest[] => entries,
  reset(): void {
    entries = [];
  },
  /** Everything after this call is tagged with `label` (e.g. 'open runbook'). */
  mark(label: string): void {
    currentMark = label;
  },
  /** Count of requests per `METHOD endpoint`, most frequent first. */
  summary(filter?: (entry: LoggedRequest) => boolean): { request: string; count: number; failed: number }[] {
    const rows = new Map<string, { request: string; count: number; failed: number }>();
    for (const entry of entries.filter(filter ?? (() => true))) {
      const key = `${entry.method} ${entry.endpoint}`;
      const row = rows.get(key) ?? { request: key, count: 0, failed: 0 };
      row.count += 1;
      if (entry.status === 0 || entry.status >= 400) row.failed += 1;
      rows.set(key, row);
    }
    return [...rows.values()].sort((a, b) => b.count - a.count || a.request.localeCompare(b.request));
  },
  /** Non-2xx answers with the server's own explanation: the answer to "why did this 422?". */
  failures(): { method: string; url: string; status: number; error?: string; mark: string }[] {
    return entries.filter((entry) => entry.status === 0 || entry.status >= 400)
      .map(({ method, url, status, error, mark }) => ({ method, url, status, error, mark }));
  },
};

/** Wraps `fetch` once. Safe to call again; a re-stubbed fetch (tests) is wrapped afresh. */
export function installRequestLog(options: { force?: boolean } = {}): boolean {
  let enabled = !!options.force || import.meta.env.DEV;
  if (!enabled) {
    try {
      enabled = globalThis.localStorage?.getItem(FLAG_KEY) === '1';
    } catch {
      enabled = false;
    }
  }
  const original = globalThis.fetch as (typeof fetch & { [WRAPPED]?: boolean }) | undefined;
  if (!enabled || !original || original[WRAPPED]) return false;

  const wrapped = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const started = Date.now();
    const url = urlOf(input);
    const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : undefined) ?? 'GET').toUpperCase();
    const entry: LoggedRequest = { at: started, mark: currentMark, method, endpoint: normalizeEndpoint(url), url, status: 0, ms: 0 };
    record(entry);
    try {
      const response = await original(input, init);
      entry.status = response.status;
      entry.ms = Date.now() - started;
      if (!response.ok) {
        // Read a copy so the caller's response is untouched.
        void response.clone().text().then((body) => { entry.error = errorText(body); }, () => undefined);
      }
      return response;
    } catch (failure) {
      entry.ms = Date.now() - started;
      entry.error = failure instanceof Error ? failure.message : 'network error';
      throw failure;
    }
  }) as typeof fetch & { [WRAPPED]?: boolean };
  wrapped[WRAPPED] = true;
  globalThis.fetch = wrapped;

  if (typeof window !== 'undefined') {
    (window as unknown as { __mdu?: unknown }).__mdu = {
      summary: () => console.table(requestLog.summary()),
      failures: () => console.table(requestLog.failures()),
      entries: () => requestLog.entries(),
      mark: requestLog.mark,
      reset: requestLog.reset,
    };
  }
  return true;
}

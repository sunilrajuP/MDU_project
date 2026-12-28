// Opt-in reuse for GET requests: a request already in flight is shared, and a recent successful answer can be reused.
//
// Rules (they are what keeps this safe next to offline sync and fresh reads):
//  - Only calls that ask for it (`reuse` in apiRequest options) take part. Everything else goes straight to the server.
//  - Only successful answers are stored. A failure is never remembered here, so Save, Submit, upload and Start can
//    never be blocked by an earlier error.
//  - `fresh: true` skips both the stored answer and any request already in flight (used for read-before-write).
//  - Entries are per signed-in user, and everything is dropped on sign-out or a change of user (see clearRequestCache).

export interface ReuseOptions {
  /** How long a successful answer may be reused. */
  ttlMs: number;
}

/** The question template for a job changes rarely; the background download and the runbook share one copy for this long. */
export const TEMPLATE_TTL_MS = 10 * 60_000;

interface Stored {
  at: number;
  data: unknown;
}

const stored = new Map<string, Stored>();
const inFlight = new Map<string, Promise<unknown>>();
const clearListeners = new Set<() => void>();
let generation = 0;

export const cacheKey = (userId: string, path: string) => `${userId}\n${path}`;

/** Each caller gets its own copy, so one caller changing the data cannot change what another sees. */
export const copyOf = <T>(value: T): T => structuredClone(value);

export type Outcome<T> = { data: T } | { error: { status: number; message: string } };

/** Runs `load` unless a fresh answer or an identical request in flight can be used instead. */
export async function reuseOrLoad<T>(
  key: string,
  options: { ttlMs: number; fresh?: boolean },
  load: () => Promise<Outcome<T>>,
): Promise<Outcome<T>> {
  if (!options.fresh) {
    const hit = stored.get(key);
    if (hit && Date.now() - hit.at < options.ttlMs) return { data: copyOf(hit.data as T) };
    const pending = inFlight.get(key) as Promise<Outcome<T>> | undefined;
    if (pending) {
      const shared = await pending;
      return 'data' in shared ? { data: copyOf(shared.data) } : shared;
    }
  }
  const startedIn = generation;
  const path = key.slice(key.indexOf('\n') + 1);
  const writesAtStart = writeEpochs.get(path) ?? 0;
  const promise = load().then((result) => {
    // A session that ended while this was in flight must not leave data behind for the next user, and neither
    // may a read that started before a write to the same resource (it may hold the old record).
    if ('data' in result && startedIn === generation && (writeEpochs.get(path) ?? 0) === writesAtStart) {
      stored.set(key, { at: Date.now(), data: copyOf(result.data) });
    }
    return result;
  });
  inFlight.set(key, promise);
  try {
    return await promise;
  } finally {
    if (inFlight.get(key) === promise) inFlight.delete(key);
  }
}

const writeEpochs = new Map<string, number>();

/**
 * Call after a write to `path`: stored answers and requests in flight for it are dropped (for every user), and a read
 * that started before the write will not be stored, so the next read goes to the server.
 */
export function forgetRequest(path: string): void {
  writeEpochs.set(path, (writeEpochs.get(path) ?? 0) + 1);
  for (const key of stored.keys()) if (key.endsWith(`\n${path}`)) stored.delete(key); // deleting while iterating a Map is safe
  for (const key of inFlight.keys()) if (key.endsWith(`\n${path}`)) inFlight.delete(key);
}

/** Drops every stored answer and forgets requests in flight. Called when the session ends or the user changes. */
export function clearRequestCache(): void {
  generation += 1;
  stored.clear();
  inFlight.clear();
  clearListeners.forEach((listener) => listener());
}

/** For in-memory state elsewhere that must also reset on sign-out / user change. */
export function onRequestCacheCleared(listener: () => void): () => void {
  clearListeners.add(listener);
  return () => { clearListeners.delete(listener); };
}

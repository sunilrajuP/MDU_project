// Debounces only the *network send* of survey edits. Each edit is already saved on the device and queued in the outbox
// the moment it is made (BackendRunbookPage.edit); this decides when the engine is asked to send what is queued.
//
// Typing sends once per pause instead of once per keystroke. Anything that should not wait flushes at once: leaving a
// field, Save, changing step, Submit, the tab being hidden, the page closing or unmounting. Nothing is lost by waiting,
// because the queue lives in Dexie and is also drained by the periodic and online triggers.

export const AUTOSAVE_DELAY_MS = 700;
let delayMs = AUTOSAVE_DELAY_MS;

/** 0 sends at once (the behaviour before debouncing). The test setup uses it so existing screens test unchanged. */
export function setAutosaveDelay(ms: number): void {
  delayMs = ms;
}
export const getAutosaveDelay = () => delayMs;

export interface AutosaveKick {
  /** An edit was just saved: send soon (after a pause in editing). */
  schedule(): void;
  /** Send now if a send is waiting. */
  flush(): void;
  /** Forget a waiting send (the caller is about to send everything itself). */
  cancel(): void;
  readonly waiting: boolean;
}

export function createAutosaveKick(send: () => void): AutosaveKick {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  return {
    schedule() {
      clear();
      if (delayMs <= 0) { send(); return; }
      timer = setTimeout(() => { timer = undefined; send(); }, delayMs);
    },
    flush() {
      if (timer === undefined) return;
      clear();
      send();
    },
    cancel: clear,
    get waiting() { return timer !== undefined; },
  };
}

/** Runs `run` after the autosave pause (or in a microtask when debouncing is off). Returns a cancel function. */
export function afterAutosavePause(run: () => void): () => void {
  if (delayMs <= 0) {
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) run(); });
    return () => { cancelled = true; };
  }
  const timer = setTimeout(run, delayMs);
  return () => clearTimeout(timer);
}

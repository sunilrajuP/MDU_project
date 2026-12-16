// Tiny external store describing the service worker lifecycle. Kept free of `workbox-window` so UI and tests can import it.

export interface SwState {
  /** A new version is installed and waiting; it only activates after the surveyor accepts. */
  needRefresh: boolean;
  /** The app shell is fully precached, so it loads offline. */
  offlineReady: boolean;
}

let state: SwState = { needRefresh: false, offlineReady: false };
let applyHandler: (() => void) | undefined;
const listeners = new Set<() => void>();

export function getSwState(): SwState {
  return state;
}

export function setSwState(patch: Partial<SwState>): void {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

export function subscribeSwState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setApplyUpdateHandler(handler: (() => void) | undefined): void {
  applyHandler = handler;
}

/** Activates the waiting worker; the page reloads once it takes control. */
export function applyUpdate(): void {
  applyHandler?.();
}

export function dismissUpdate(): void {
  setSwState({ needRefresh: false });
}

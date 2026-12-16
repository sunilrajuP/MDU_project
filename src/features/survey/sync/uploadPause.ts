// Pause switch for the sync engine. `auth` is set when the server rejects the session (401): the queue stops, every
// queued item stays on the device, and the surveyor is asked to sign in again. `user` is a manual pause.

export type PauseReason = 'auth' | 'user';

let reason: PauseReason | null = null;
const listeners = new Set<() => void>();

export function getPauseReason(): PauseReason | null {
  return reason;
}

export function isPaused(): boolean {
  return reason !== null;
}

export function pauseSync(next: PauseReason): void {
  if (reason === next) return;
  reason = next;
  listeners.forEach((listener) => listener());
}

/** Clears the pause. `only` restricts it to one reason (a fresh sign-in clears `auth` but not a manual pause). */
export function resumeSync(only?: PauseReason): void {
  if (reason === null || (only && reason !== only)) return;
  reason = null;
  listeners.forEach((listener) => listener());
}

export function subscribePause(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

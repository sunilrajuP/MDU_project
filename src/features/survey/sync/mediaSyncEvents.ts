// Small event bus for the sync lifecycle. The UI (toast, live region) and the tests listen here; the engine emits.

export type SyncEvent =
  | { type: 'drain-start' }
  | { type: 'item-done'; entityType: string; jobRef: string }
  | { type: 'item-failed'; entityType: string; jobRef: string; message: string; permanent: boolean }
  | { type: 'conflict'; jobRef: string; message: string }
  | { type: 'drain-end'; sent: number; failed: number; reason: DrainStop };

export type DrainStop = 'empty' | 'offline' | 'auth' | 'paused' | 'blocked' | 'network' | 'locked';

type Listener = (event: SyncEvent) => void;
const listeners = new Set<Listener>();

export function emitSyncEvent(event: SyncEvent): void {
  listeners.forEach((listener) => listener(event));
}

export function onSyncEvent(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

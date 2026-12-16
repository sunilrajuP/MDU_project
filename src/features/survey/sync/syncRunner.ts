// Runs the engine with the real dependencies, one drain at a time per tab and one tab at a time per device.

import { authRepo } from '@/data/repos/authRepo';
import { metaRepo } from '@/data/repos/metaRepo';
import { outboxRepo } from '@/data/repos/outboxRepo';
import { isNetworkAvailable } from '@/dev/devNetwork';
import { drainOutbox, type DrainResult, type EngineDeps } from './engine';
import { surveyorHandlers } from './handlers';
import { consumeKick, withSyncLock } from './syncLock';

export const LAST_SYNCED_KEY = 'sync:lastSyncedAt';
const MAX_PASSES = 4;

export const realDeps: EngineDeps = {
  // A getter, not a value: surveyorApi -> outboxClient -> here -> handlers -> surveyorApi is an import cycle.
  get handlers() { return surveyorHandlers; },
  isOnline: isNetworkAvailable,
  getUserId: async () => (await authRepo.get())?.userId,
};

let running: Promise<DrainResult | undefined> | undefined;
let again = false;
let draining = false;
let generation = 0;
const listeners = new Set<() => void>();

export const isDraining = () => draining;
export function subscribeDraining(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function setDraining(value: boolean) {
  draining = value;
  listeners.forEach((listener) => listener());
}

/**
 * Drains the outbox now. Calls made while a drain is running are folded into one extra pass. Resolves to the last
 * result, or undefined when another tab is already syncing.
 */
export function requestSync(options: { jobRef?: string; deps?: EngineDeps } = {}): Promise<DrainResult | undefined> {
  if (running) {
    again = true;
    return running;
  }
  const deps = options.deps ?? realDeps;
  const myGeneration = generation;
  running = (async () => {
    try {
      return await withSyncLock(async () => {
        setDraining(true);
        // This tab holds the lock, so nothing is actually in flight: leftovers from a closed tab can be resent.
        await outboxRepo.recoverInterrupted();
        let result: DrainResult = { sent: 0, failed: 0, stopped: 'empty' };
        let sent = 0;
        let failed = 0;
        for (let pass = 0; pass < MAX_PASSES; pass += 1) {
          again = false;
          result = await drainOutbox(deps, { jobRef: options.jobRef, shouldStop: () => generation !== myGeneration });
          sent += result.sent;
          failed += result.failed;
          if (!again && !consumeKick()) break;
        }
        await outboxRepo.purgeDone();
        if (sent > 0) await metaRepo.set(LAST_SYNCED_KEY, Date.now());
        return { ...result, sent, failed };
      });
    } finally {
      // A reset replaced this run; it must not clobber the state of the run that took over.
      if (generation === myGeneration) {
        setDraining(false);
        running = undefined;
      }
    }
  })();
  return running;
}

/** Drops any in-flight run so the next requestSync starts clean. For tests and sign-out; never needed in normal use. */
export function resetSyncRunner(): void {
  generation += 1; // the abandoned run stops at its next step
  running = undefined;
  again = false;
  setDraining(false);
}

/** Best effort: asks the browser to wake the app when connectivity returns (Chromium only; no Safari/iOS support). */
export async function registerBackgroundSync(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker?.ready;
    const sync = (registration as ServiceWorkerRegistration & { sync?: { register(tag: string): Promise<void> } } | undefined)?.sync;
    await sync?.register('mdu-outbox-sync');
  } catch {
    /* unsupported or denied: the in-page triggers still run */
  }
}

// Durable-storage helpers. Without persistence the browser may evict IndexedDB under storage pressure, which would
// silently drop unsynced work, so the app asks once and tells the surveyor when the answer is no or space is low.

import { metaRepo } from '@/data/repos/metaRepo';

export interface StorageHealth {
  persisted: boolean | undefined;
  usage?: number;
  quota?: number;
  /** usage / quota, 0..1 */
  fraction?: number;
  low: boolean;
}

const LOW_FRACTION = 0.85;

/** Requests persistent storage (once per session). Resolves to whether it is granted. */
export async function requestPersistentStorage(): Promise<boolean | undefined> {
  try {
    if (!navigator.storage?.persist) return undefined;
    if (await navigator.storage.persisted?.()) return true;
    const granted = await navigator.storage.persist();
    await metaRepo.set('storage:persisted', granted);
    return granted;
  } catch {
    return undefined;
  }
}

export async function readStorageHealth(): Promise<StorageHealth> {
  let persisted: boolean | undefined;
  try {
    persisted = await navigator.storage?.persisted?.();
  } catch {
    persisted = undefined;
  }
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (estimate?.usage !== undefined && estimate.quota) {
      const fraction = estimate.usage / estimate.quota;
      return { persisted, usage: estimate.usage, quota: estimate.quota, fraction, low: fraction >= LOW_FRACTION };
    }
  } catch {
    /* estimate unavailable */
  }
  return { persisted, low: false };
}

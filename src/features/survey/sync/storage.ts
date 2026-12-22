// Durable-storage helpers. Without persistence the browser may evict IndexedDB under storage pressure, which would
// silently drop unsynced work, so the app asks once and tells the surveyor when the answer is no or space is low.

import { metaRepo } from '@/data/repos/metaRepo';

export interface StorageHealth {
  persisted: boolean | undefined;
  usage?: number;
  quota?: number;
  /** quota - usage, as the browser estimates it. An estimate only: the browser can refuse writes before it is reached. */
  available?: number;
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
      const available = Math.max(0, estimate.quota - estimate.usage);
      return { persisted, usage: estimate.usage, quota: estimate.quota, available, fraction, low: fraction >= LOW_FRACTION };
    }
  } catch {
    /* estimate unavailable */
  }
  return { persisted, low: false };
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  return `${Math.round(bytes / 1024 ** 2).toLocaleString('en-US')} MB`;
}

/** One-line diagnostics, e.g. "Storage: 999 MB used of 11,239 MB (10.00 GB available) · persistent storage: no". */
export function describeStorage(health: StorageHealth): string {
  const persistence = health.persisted === undefined ? 'unknown' : health.persisted ? 'yes' : 'no';
  const space = health.usage !== undefined && health.quota !== undefined
    ? `${formatBytes(health.usage)} used of ${formatBytes(health.quota)} (${formatBytes(health.available ?? 0)} available, browser estimate)`
    : 'usage not reported by this browser';
  return `Storage: ${space} · persistent storage: ${persistence}`;
}

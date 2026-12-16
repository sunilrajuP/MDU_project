// Conflict policy (see docs/offline-sync.md): last write wins for surveyor-owned fields. When the server record changed
// after this device downloaded it, the surveyor's value is still sent but a banner says so, so nothing is silent.

import { liveQuery, type Observable } from 'dexie';
import { metaRepo } from '@/data/repos/metaRepo';
import { emitSyncEvent } from './mediaSyncEvents';

export interface ConflictNote {
  jobRef: string;
  entity: string;
  message: string;
  detectedAt: number;
}

const key = (jobRef: string) => `conflict:${jobRef}`;

/** Stable fingerprint of a record: same fields, same hash, whatever the key order. */
export function fingerprint(value: unknown): string {
  const sort = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(sort);
    if (input && typeof input === 'object') {
      return Object.fromEntries(Object.entries(input as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b)).map(([name, entry]) => [name, sort(entry)]));
    }
    return input;
  };
  return JSON.stringify(sort(value));
}

export async function flagConflict(jobRef: string, entity: string, message: string): Promise<void> {
  const note: ConflictNote = { jobRef, entity, message, detectedAt: Date.now() };
  await metaRepo.set(key(jobRef), note);
  emitSyncEvent({ type: 'conflict', jobRef, message });
}

export function dismissConflict(jobRef: string): Promise<void> {
  return metaRepo.delete(key(jobRef));
}

export function watchConflict(jobRef: string): Observable<ConflictNote | undefined> {
  return liveQuery(() => metaRepo.get<ConflictNote>(key(jobRef)));
}

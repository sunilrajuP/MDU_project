// What the surveyor screens call to queue work. Every writer saves to Dexie first, then calls one of these, then
// requestSync() — the UI never waits for the network.

import type { MediaRecord } from '@/data/db/schema';
import { authRepo } from '@/data/repos/authRepo';
import { jobsRepo } from '@/data/repos/jobsRepo';
import { outboxRepo } from '@/data/repos/outboxRepo';
import { isNetworkAvailable } from '@/dev/devNetwork';
import { registerBackgroundSync, requestSync } from './syncRunner';

async function owner(jobRef: string): Promise<{ userId: string; jobId: string } | undefined> {
  const session = await authRepo.get();
  if (!session) return undefined;
  const job = (await jobsRepo.getAll()).find((entry) => entry.jobRef === jobRef);
  return { userId: session.userId, jobId: job?.id ?? '' };
}

const merge = (a: Record<string, unknown>, b: Record<string, unknown>) => ({ ...a, ...b });

// Writes are queued in the order they were *started*: a floor configuration waits for a progress/site-info save that
// began earlier to reach the queue, so the older change is never sent after (and on top of) the newer one.
const queueing = new Set<Promise<unknown>>();
export function trackQueueing<T>(work: Promise<T>): Promise<T> {
  queueing.add(work);
  const done = () => { queueing.delete(work); };
  work.then(done, done);
  return work;
}
// Bounded: a write that is stuck must never block a floor save forever.
const earlierQueueing = () => queueing.size === 0 ? Promise.resolve() : Promise.race([
  Promise.allSettled([...queueing]),
  new Promise<void>((resolve) => { setTimeout(resolve, 300); }),
]);

/** Kicks the engine and, when online, waits for the pass so callers see the server's answer; offline resolves at once. */
export async function kickSyncAndWait(jobRef?: string): Promise<void> {
  if (!isNetworkAvailable()) {
    kickSync(jobRef);
    return;
  }
  void registerBackgroundSync();
  await requestSync({ jobRef }).catch(() => undefined);
}

/** Hands the queued work to the engine and a Background Sync wake-up; never throws. */
export function kickSync(jobRef?: string): void {
  void registerBackgroundSync();
  void requestSync({ jobRef }).catch(() => undefined);
}

const prioritiesOf = (payload: Record<string, unknown>): number[] => [
  ...(Array.isArray(payload.prioritySectionIds) ? payload.prioritySectionIds : []),
  ...(typeof payload.prioritySectionId === 'number' ? [payload.prioritySectionId] : []),
].filter((id): id is number => typeof id === 'number');

/** `prioritySectionId` (the section the surveyor pressed Save on) is sent before the other pending sections. */
export async function queueAnswers(jobRef: string, prioritySectionId?: number): Promise<void> {
  const who = await owner(jobRef);
  if (!who) return;
  await outboxRepo.enqueue({
    ...who, entityType: 'answers', entityId: jobRef, operation: 'update', jobRef,
    payload: prioritySectionId === undefined ? {} : { prioritySectionIds: [prioritySectionId] },
    // Every explicitly saved section is kept (not just the newest), so coalescing never drops a section's Save.
    merge: (a, b) => {
      const ids = [...new Set([...prioritiesOf(a), ...prioritiesOf(b)])];
      return ids.length ? { prioritySectionIds: ids } : {};
    },
  });
}

export async function queueFloorConfiguration(jobRef: string, revision: string): Promise<void> {
  await earlierQueueing();
  const who = await owner(jobRef);
  if (who) await outboxRepo.enqueue({ ...who, entityType: 'floorConfig', entityId: jobRef, operation: 'update', jobRef, payload: { revision } });
}

export async function queueSurveyStart(jobRef: string, tempSessionId: string): Promise<void> {
  const who = await owner(jobRef);
  if (who) await outboxRepo.enqueue({ ...who, entityType: 'survey', entityId: tempSessionId, operation: 'create', jobRef, payload: { tempSessionId } });
}

export async function queueSiteInfo(jobRef: string, jobId: string, changes: Record<string, unknown>): Promise<void> {
  const who = await owner(jobRef);
  if (!who) return;
  await outboxRepo.enqueue({
    ...who, jobId, entityType: 'siteInfo', entityId: jobId, operation: 'update', jobRef, payload: { changes },
    merge: (a, b) => ({ changes: merge((a.changes ?? {}) as Record<string, unknown>, (b.changes ?? {}) as Record<string, unknown>) }),
  });
}

export async function queueLocation(jobRef: string, jobId: string, latitude: number, longitude: number): Promise<void> {
  const who = await owner(jobRef);
  if (who) await outboxRepo.enqueue({ ...who, jobId, entityType: 'location', entityId: jobId, operation: 'update', jobRef, payload: { latitude, longitude } });
}

export async function queueProgress(jobRef: string, percent: number): Promise<void> {
  const who = await owner(jobRef);
  if (who) await outboxRepo.enqueue({ ...who, entityType: 'progress', entityId: who.jobId || jobRef, operation: 'update', jobRef, payload: { percent } });
}

export async function queueSubmit(jobRef: string): Promise<void> {
  const who = await owner(jobRef);
  if (who) await outboxRepo.enqueue({ ...who, entityType: 'submit', entityId: jobRef, operation: 'create', jobRef, payload: {} });
}

export interface MediaTarget {
  jobId: number | string;
  sessionId: number | string;
  itemId: number;
  /** Floor code (e.g. `B1`) the question belongs to; the media API reads it from the multipart `floorId` field. */
  floorId?: number | string;
  /** Unit label (e.g. `B1-01`) for unit questions; absent for floor questions, which must not send a unit. */
  unitId?: string;
}

const targetPayload = (id: string, target: MediaTarget) =>
  ({ mediaId: id, jobId: String(target.jobId), sessionId: String(target.sessionId), itemId: target.itemId,
    ...(target.floorId !== undefined && target.floorId !== '' ? { floorId: String(target.floorId) } : {}),
    ...(target.unitId ? { unitId: target.unitId } : {}) });

export async function queueMediaUpload(record: Pick<MediaRecord, 'id' | 'jobRef'>, target: MediaTarget): Promise<void> {
  const who = await owner(record.jobRef);
  if (who) {
    await outboxRepo.enqueue({
      ...who, entityType: 'media', entityId: record.id, operation: 'create', jobRef: record.jobRef,
      jobId: String(target.jobId), payload: targetPayload(record.id, target),
    });
  }
}

/** A new marked-up copy. If the photo has not been sent yet its upload picks the copy up, so nothing extra is queued. */
export async function queueMarkup(record: Pick<MediaRecord, 'id' | 'jobRef'>, target: MediaTarget): Promise<void> {
  const who = await owner(record.jobRef);
  if (!who) return;
  const pending = (await outboxRepo.forJob(who.userId, record.jobRef))
    .find((entry) => entry.entityType === 'media' && entry.entityId === record.id && entry.status !== 'syncing');
  if (pending) return;
  await outboxRepo.enqueue({
    ...who, entityType: 'markup', entityId: record.id, operation: 'update', jobRef: record.jobRef,
    jobId: String(target.jobId), payload: targetPayload(record.id, target),
  });
}

/** Cancels a photo that never reached the server. A photo already uploaded is not deleted remotely (no endpoint). */
export async function cancelMediaUpload(record: Pick<MediaRecord, 'id' | 'jobRef'>): Promise<void> {
  const who = await owner(record.jobRef);
  if (who) await outboxRepo.enqueue({ ...who, entityType: 'media', entityId: record.id, operation: 'delete', jobRef: record.jobRef, payload: {} });
}

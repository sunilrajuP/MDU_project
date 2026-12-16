import { liveQuery, type Observable } from 'dexie';
import { getDb } from '../db/getDb';
import type {
  IdMapRecord, OutboxEntityType, OutboxOperation, OutboxRecord, OutboxStatus,
} from '../db/schema';
import { pickNext } from '@/features/survey/sync/outboxRules';

export interface EnqueueInput {
  userId: string;
  entityType: OutboxEntityType;
  entityId: string;
  operation: OutboxOperation;
  jobRef: string;
  jobId: string;
  payload: Record<string, unknown>;
  /** How to fold a new edit into a record that has not been sent yet. Default: the newer payload replaces it. */
  merge?: (existing: Record<string, unknown>, incoming: Record<string, unknown>) => Record<string, unknown>;
}

export interface OutboxSummary {
  pending: number;
  syncing: number;
  failed: number;
  /** pending + syncing + failed: everything not yet on the server. */
  unsynced: number;
}

const OPEN: OutboxStatus[] = ['pending', 'syncing', 'failed'];

function summarize(records: OutboxRecord[]): OutboxSummary {
  const count = (status: OutboxStatus) => records.filter((record) => record.status === status).length;
  return {
    pending: count('pending'), syncing: count('syncing'), failed: count('failed'),
    unsynced: records.filter((record) => OPEN.includes(record.status)).length,
  };
}

export const outboxRepo = {
  /**
   * Queues a mutation. Edits to the same entity are coalesced into the record that has not been sent yet, keeping its
   * id (idempotency key) and place in the queue. A record that is already in flight is left alone and a new one queued
   * behind it, so the in-flight request and the newer edit are never merged half-sent.
   */
  async enqueue(input: EnqueueInput): Promise<OutboxRecord | undefined> {
    const db = getDb();
    return db.transaction('rw', db.outbox, async () => {
      const now = Date.now();
      const same = await db.outbox.where('[entityType+entityId]').equals([input.entityType, input.entityId]).toArray();
      const unsent = same.find((record) => record.userId === input.userId && (record.status === 'pending' || record.status === 'failed'));
      if (unsent) {
        // Deleting something that never reached the server just cancels it.
        if (input.operation === 'delete' && unsent.operation === 'create') {
          await db.outbox.delete(unsent.seq!);
          return undefined;
        }
        const next: OutboxRecord = {
          ...unsent,
          operation: unsent.operation === 'create' && input.operation === 'update' ? 'create' : input.operation,
          payload: input.merge ? input.merge(unsent.payload, input.payload) : input.payload,
          updatedAt: now, status: 'pending', attempts: 0, lastError: undefined, lastErrorStatus: undefined, nextAttemptAt: 0,
        };
        await db.outbox.put(next);
        return next;
      }
      // Nothing queued to cancel (and there is no remote delete to send).
      if (input.operation === 'delete') return undefined;
      const record: OutboxRecord = {
        id: crypto.randomUUID(), userId: input.userId, entityType: input.entityType, entityId: input.entityId,
        operation: input.operation, jobRef: input.jobRef, jobId: input.jobId, payload: input.payload,
        createdAt: now, updatedAt: now, attempts: 0, status: 'pending', nextAttemptAt: 0,
      };
      const seq = await db.outbox.add(record);
      return { ...record, seq };
    });
  },

  /** Marks the next sendable record `syncing` and returns it. */
  async claimNext(userId: string, now = Date.now(), jobRef?: string): Promise<OutboxRecord | undefined> {
    const db = getDb();
    return db.transaction('rw', db.outbox, async () => {
      const open = (await db.outbox.where('userId').equals(userId).toArray()).filter((record) => record.status !== 'done');
      const next = pickNext(open, now, jobRef);
      if (!next) return undefined;
      const claimed: OutboxRecord = { ...next, status: 'syncing', updatedAt: now };
      await db.outbox.put(claimed);
      return claimed;
    });
  },

  async get(id: string): Promise<OutboxRecord | undefined> {
    return getDb().outbox.where('id').equals(id).first();
  },

  async complete(id: string): Promise<void> {
    await getDb().outbox.where('id').equals(id).modify({ status: 'done', updatedAt: Date.now(), lastError: undefined, lastErrorStatus: undefined });
  },

  /** Records partial progress (e.g. the original photo uploaded, markup still to go) so a retry skips finished steps. */
  async patchPayload(id: string, patch: Record<string, unknown>): Promise<void> {
    await getDb().outbox.where('id').equals(id).modify((record) => { record.payload = { ...record.payload, ...patch }; });
  },

  /** Back to pending without counting an attempt (offline, or the queue was paused). */
  async release(id: string, patch: { lastError?: string; lastErrorStatus?: number } = {}): Promise<void> {
    await getDb().outbox.where('id').equals(id).modify({ status: 'pending', updatedAt: Date.now(), ...patch });
  },

  /** Counts one failed attempt: retry at `nextAttemptAt`, or park as `failed` when `permanent`. */
  async fail(id: string, failure: { message: string; status?: number; permanent: boolean; nextAttemptAt?: number }): Promise<OutboxRecord | undefined> {
    const db = getDb();
    return db.transaction('rw', db.outbox, async () => {
      const record = await db.outbox.where('id').equals(id).first();
      if (!record) return undefined;
      const next: OutboxRecord = {
        ...record, attempts: record.attempts + 1, updatedAt: Date.now(),
        lastError: failure.message, lastErrorStatus: failure.status,
        status: failure.permanent ? 'failed' : 'pending', nextAttemptAt: failure.nextAttemptAt ?? 0,
      };
      await db.outbox.put(next);
      return next;
    });
  },

  /** Manual retry of one record, or of all failed records of a user. */
  async retry(target: { id: string } | { userId: string }): Promise<void> {
    const db = getDb();
    const reset = { status: 'pending' as const, attempts: 0, nextAttemptAt: 0, lastError: undefined, lastErrorStatus: undefined, updatedAt: Date.now() };
    if ('id' in target) await db.outbox.where('id').equals(target.id).filter((r) => r.status === 'failed').modify(reset);
    else await db.outbox.where('[userId+status]').equals([target.userId, 'failed']).modify(reset);
  },

  /** Removes a record. The UI asks the surveyor to confirm first: a discarded edit is not sent. */
  async discard(id: string): Promise<void> {
    await getDb().outbox.where('id').equals(id).delete();
  },

  /** A tab that closed mid-request leaves `syncing` behind; those go back to pending. Call under the sync lock. */
  async recoverInterrupted(): Promise<number> {
    return getDb().outbox.where('status').equals('syncing').modify({ status: 'pending', updatedAt: Date.now() });
  },

  async purgeDone(olderThanMs = 24 * 60 * 60_000): Promise<void> {
    const cutoff = Date.now() - olderThanMs;
    await getDb().outbox.where('status').equals('done').filter((record) => record.updatedAt < cutoff).delete();
  },

  async list(userId: string): Promise<OutboxRecord[]> {
    const rows = await getDb().outbox.where('userId').equals(userId).toArray();
    return rows.filter((record) => record.status !== 'done').sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  },

  async forJob(userId: string, jobRef: string): Promise<OutboxRecord[]> {
    return (await outboxRepo.list(userId)).filter((record) => record.jobRef === jobRef);
  },

  async summary(userId: string): Promise<OutboxSummary> {
    return summarize(await outboxRepo.list(userId));
  },

  /** Number of records waiting to leave this device (used by the sign-out guard). */
  async unsyncedCount(userId: string): Promise<number> {
    return (await outboxRepo.summary(userId)).unsynced;
  },

  watchList(userId: string): Observable<OutboxRecord[]> {
    return liveQuery(() => outboxRepo.list(userId));
  },

  // ---- temp id -> server id ------------------------------------------------------------------------------------
  async mapId(entityType: string, tempId: string, serverId: string): Promise<void> {
    const record: IdMapRecord = { key: `${entityType}:${tempId}`, entityType, tempId, serverId, createdAt: Date.now() };
    await getDb().idMap.put(record);
  },

  /** The server id for a temp id, or the value itself when it was never a temp id. */
  async resolveId(entityType: string, id: string): Promise<string> {
    return (await getDb().idMap.get(`${entityType}:${id}`))?.serverId ?? id;
  },
};

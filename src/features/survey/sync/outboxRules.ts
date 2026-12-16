// Pure scheduling rules for the outbox: dependency ordering and retry backoff. No I/O, so they are unit-tested directly.

import type { OutboxRecord } from '@/data/db/schema';

/** Attempts (counting failures that are not "device is offline") before an item is parked as failed. */
export const MAX_ATTEMPTS = 8;
const BASE_DELAY_MS = 2_000;
const MAX_DELAY_MS = 5 * 60_000;

/**
 * Exponential backoff with full jitter: a random delay in [delay/2, delay] where delay = base * 2^(attempt-1),
 * capped. `random` is injectable for tests.
 */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1));
  return Math.round(ceiling / 2 + random() * (ceiling / 2));
}

const SNAPSHOT_TYPES: ReadonlySet<string> = new Set(['answers', 'floorConfig']);

export const entityKey = (record: Pick<OutboxRecord, 'entityType' | 'entityId'>) =>
  `${record.entityType}:${record.entityId}`;

/**
 * Why `record` may not be sent yet, or undefined when it is free to go. `queue` is every non-done record of the
 * same owner. Rules:
 *  - FIFO per entity: an earlier record for the same entity goes first.
 *  - `answers` wait for a queued `floorConfig` of the same job.
 *  - A queued `survey` (offline start) blocks everything else for that job: the real session id does not exist yet.
 *  - `submit` waits for every earlier record of its job that is untried, in flight or permanently failed. One that
 *    is only backing off after a transient error does not block it (the answers remain queued locally).
 * A *failed* earlier record keeps blocking its dependants until it is retried or discarded, so data is never skipped.
 * (Jobs and buildings are created by managers, so the surveyor outbox has no "job before survey" step.)
 */
export function blockedBy(record: OutboxRecord, queue: readonly OutboxRecord[]): OutboxRecord | undefined {
  return queue.find((other) => {
    if (other.id === record.id || other.status === 'done') return false;
    const sameJob = other.userId === record.userId && other.jobRef === record.jobRef;
    // Floors are configured before the answers that depend on them, whichever was queued first.
    if (sameJob && record.entityType === 'answers' && other.entityType === 'floorConfig') return true;
    if ((other.seq ?? 0) >= (record.seq ?? 0)) return false;
    if (entityKey(other) === entityKey(record)) {
      // Snapshot records carry no data of their own (the handler sends whatever is pending in Dexie), so one that is
      // merely backing off must not hold up a newer record of the same entity: the newer one sends the full state.
      return !(SNAPSHOT_TYPES.has(record.entityType) && other.status === 'pending' && other.attempts > 0);
    }
    if (!sameJob) return false;
    if (other.entityType === 'survey') return true;
    // A record already tried and waiting out a transient failure (backoff) does not hold the submit back: the
    // answers stay queued locally and sync later. A permanently failed or in-flight/untried one still does.
    if (record.entityType === 'submit') return !(other.status === 'pending' && other.attempts > 0);
    return false;
  });
}

/** Next record to send: lowest seq that is pending, due, and not blocked. */
export function pickNext(queue: readonly OutboxRecord[], now: number, jobRef?: string): OutboxRecord | undefined {
  const open = queue.filter((record) => record.status !== 'done').sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  return open.find((record) => (!jobRef || record.jobRef === jobRef)
    && record.status === 'pending' && record.nextAttemptAt <= now && !blockedBy(record, open));
}

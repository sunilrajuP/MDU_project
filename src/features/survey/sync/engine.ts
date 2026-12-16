// The sync engine: drains the outbox one record at a time, oldest first, honouring dependencies (see outboxRules).
// It owns no network code: each entity type has a handler that performs the request and reports an outcome.
// Everything environmental (connectivity, clock, randomness, signed-in user) is injected, so it is unit-testable.

import { outboxRepo } from '@/data/repos/outboxRepo';
import type { OutboxEntityType, OutboxRecord } from '@/data/db/schema';
import { MAX_ATTEMPTS, backoffDelay } from './outboxRules';
import { emitSyncEvent, type DrainStop } from './mediaSyncEvents';
import { isPaused, pauseSync } from './uploadPause';

export type SendOutcome =
  | { kind: 'ok' }
  /** Could not reach the server. */
  | { kind: 'network' }
  /** 401 that a token refresh could not fix: stop and ask the surveyor to sign in again. */
  | { kind: 'auth' }
  /** 408/429/5xx: try again later with backoff. */
  | { kind: 'retry'; message: string; status?: number }
  /** 4xx: the server refused this request; retrying the same data will not help. */
  | { kind: 'reject'; message: string; status?: number };

export type Handler = (record: OutboxRecord) => Promise<SendOutcome>;

export interface ErrorLike {
  status: number;
  message: string;
}

/** Maps an API error to what the engine should do next. */
export function outcomeFromError(error: ErrorLike): SendOutcome {
  if (error.status === 0) return { kind: 'network' };
  if (error.status === 401) return { kind: 'auth' };
  if (error.status === 408 || error.status === 425 || error.status === 429 || error.status >= 500) {
    return { kind: 'retry', message: error.message, status: error.status };
  }
  if (error.status === 409 || error.status === 412) {
    return { kind: 'reject', status: error.status, message: `The server has a newer version of this item (${error.message}). Review it, then retry to overwrite or discard your change.` };
  }
  return { kind: 'reject', message: error.message, status: error.status };
}

export interface EngineDeps {
  handlers: Partial<Record<OutboxEntityType, Handler>>;
  isOnline: () => boolean;
  getUserId: () => Promise<string | undefined>;
  now?: () => number;
  random?: () => number;
}

export interface DrainResult {
  sent: number;
  failed: number;
  stopped: DrainStop;
}

export async function drainOutbox(deps: EngineDeps, options: { jobRef?: string; shouldStop?: () => boolean } = {}): Promise<DrainResult> {
  const now = deps.now ?? Date.now;
  let sent = 0;
  let failed = 0;
  let stopped: DrainStop | undefined;
  emitSyncEvent({ type: 'drain-start' });

  for (;;) {
    if (options.shouldStop?.()) { stopped = 'locked'; break; }
    if (isPaused()) { stopped = 'paused'; break; }
    if (!deps.isOnline()) { stopped = 'offline'; break; }
    const userId = await deps.getUserId();
    if (!userId) { stopped = 'auth'; break; }

    const record = await outboxRepo.claimNext(userId, now(), options.jobRef);
    if (!record) {
      const open = (await outboxRepo.list(userId)).filter((entry) => !options.jobRef || entry.jobRef === options.jobRef);
      stopped = open.length ? 'blocked' : 'empty';
      break;
    }

    const handler = deps.handlers[record.entityType];
    let outcome: SendOutcome;
    try {
      outcome = handler ? await handler(record) : { kind: 'reject', message: `Unsupported item type "${record.entityType}".` };
    } catch (error) {
      outcome = { kind: 'retry', message: error instanceof Error ? error.message : 'The request could not be completed.' };
    }

    if (options.shouldStop?.()) {
      // This run was abandoned while the request was in flight: its outcome must not touch the queue or the pause switch.
      await outboxRepo.release(record.id).catch(() => undefined);
      stopped = 'locked';
      break;
    }

    if (outcome.kind === 'ok') {
      await outboxRepo.complete(record.id);
      sent += 1;
      emitSyncEvent({ type: 'item-done', entityType: record.entityType, jobRef: record.jobRef });
      continue;
    }
    if (outcome.kind === 'auth') {
      // Keep the data and the place in the queue; nothing is sent until the surveyor signs in again.
      await outboxRepo.release(record.id, { lastError: 'Your session expired. Sign in again to finish syncing.', lastErrorStatus: 401 });
      pauseSync('auth');
      stopped = 'auth';
      break;
    }
    if (outcome.kind === 'network') {
      if (!deps.isOnline()) {
        await outboxRepo.release(record.id);
        stopped = 'offline';
        break;
      }
      // Online but the server is unreachable: count it, back off, and stop this pass rather than hammer a dead server.
      const attempt = record.attempts + 1;
      const permanent = attempt >= MAX_ATTEMPTS;
      await outboxRepo.fail(record.id, {
        message: 'Unable to reach the server.', status: 0, permanent, nextAttemptAt: now() + backoffDelay(attempt, deps.random),
      });
      if (permanent) failed += 1;
      stopped = 'network';
      break;
    }
    if (outcome.kind === 'retry') {
      const attempt = record.attempts + 1;
      const permanent = attempt >= MAX_ATTEMPTS;
      await outboxRepo.fail(record.id, {
        message: outcome.message, status: outcome.status, permanent, nextAttemptAt: now() + backoffDelay(attempt, deps.random),
      });
      emitSyncEvent({ type: 'item-failed', entityType: record.entityType, jobRef: record.jobRef, message: outcome.message, permanent });
      if (permanent) failed += 1;
      continue;
    }
    await outboxRepo.fail(record.id, { message: outcome.message, status: outcome.status, permanent: true });
    failed += 1;
    emitSyncEvent({ type: 'item-failed', entityType: record.entityType, jobRef: record.jobRef, message: outcome.message, permanent: true });
  }

  const reason = stopped ?? 'empty';
  emitSyncEvent({ type: 'drain-end', sent, failed, reason });
  return { sent, failed, stopped: reason };
}

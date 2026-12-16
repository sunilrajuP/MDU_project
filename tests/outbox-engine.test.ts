import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/data/db/schema';
import { outboxRepo, type EnqueueInput } from '@/data/repos/outboxRepo';
import { drainOutbox, outcomeFromError, type EngineDeps, type Handler, type SendOutcome } from '@/features/survey/sync/engine';
import { MAX_ATTEMPTS, backoffDelay, blockedBy } from '@/features/survey/sync/outboxRules';
import { pauseSync, resumeSync, isPaused } from '@/features/survey/sync/uploadPause';

const base: Omit<EnqueueInput, 'entityType' | 'entityId' | 'operation' | 'payload'> = { userId: 'u1', jobRef: 'MDU-1', jobId: '1' };
const enqueue = (input: Partial<EnqueueInput> & Pick<EnqueueInput, 'entityType' | 'entityId'>) =>
  outboxRepo.enqueue({ ...base, operation: 'update', payload: {}, ...input });

function deps(handler: Handler | Record<string, Handler>, extra: Partial<EngineDeps> = {}): EngineDeps {
  const handlers = typeof handler === 'function'
    ? new Proxy({}, { get: () => handler })
    : handler;
  return { handlers: handlers as EngineDeps['handlers'], isOnline: () => true, getUserId: async () => 'u1', now: () => 1_000_000, random: () => 0.5, ...extra };
}
const ok: SendOutcome = { kind: 'ok' };

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.idMap.clear(), db.meta.clear()]);
  resumeSync();
});

describe('outbox enqueue and coalescing', () => {
  it('queues a record with a client-generated idempotency key', async () => {
    const record = await enqueue({ entityType: 'siteInfo', entityId: '1', payload: { changes: { a: 1 } } });
    expect(record).toMatchObject({ status: 'pending', attempts: 0, userId: 'u1' });
    expect(record?.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('folds repeated edits of one entity into the unsent record, keeping its id and queue position', async () => {
    const merge: EnqueueInput['merge'] = (a, b) => ({ changes: { ...(a.changes as object), ...(b.changes as object) } });
    const first = await enqueue({ entityType: 'siteInfo', entityId: '1', payload: { changes: { a: 1 } }, merge });
    await enqueue({ entityType: 'location', entityId: '1', payload: { latitude: 1 } });
    const second = await enqueue({ entityType: 'siteInfo', entityId: '1', payload: { changes: { b: 2 } }, merge });
    expect(second?.id).toBe(first?.id);
    expect(second?.seq).toBe(first?.seq);
    expect(second?.payload).toEqual({ changes: { a: 1, b: 2 } });
    expect(await db.outbox.count()).toBe(2);
  });

  it('never merges into a record that is already in flight: a new one is queued behind it', async () => {
    const first = await enqueue({ entityType: 'siteInfo', entityId: '1', payload: { v: 1 } });
    await outboxRepo.claimNext('u1');
    const second = await enqueue({ entityType: 'siteInfo', entityId: '1', payload: { v: 2 } });
    expect(second?.id).not.toBe(first?.id);
    expect(await db.outbox.count()).toBe(2);
  });

  it('cancels an unsent create when it is deleted', async () => {
    await enqueue({ entityType: 'media', entityId: 'm1', operation: 'create' });
    expect(await enqueue({ entityType: 'media', entityId: 'm1', operation: 'delete' })).toBeUndefined();
    expect(await db.outbox.count()).toBe(0);
  });

  it('resets a failed record to pending when its entity is edited again', async () => {
    const first = await enqueue({ entityType: 'siteInfo', entityId: '1' });
    await outboxRepo.fail(first!.id, { message: 'bad', status: 422, permanent: true });
    const again = await enqueue({ entityType: 'siteInfo', entityId: '1', payload: { fixed: true } });
    expect(again).toMatchObject({ id: first!.id, status: 'pending', attempts: 0, lastError: undefined });
  });
});

describe('ordering and dependencies', () => {
  it('sends oldest first', async () => {
    await enqueue({ entityType: 'siteInfo', entityId: '1' });
    await enqueue({ entityType: 'location', entityId: '1' });
    await enqueue({ entityType: 'progress', entityId: '1' });
    const order: string[] = [];
    await drainOutbox(deps(async (record) => { order.push(record.entityType); return ok; }));
    expect(order).toEqual(['siteInfo', 'location', 'progress']);
  });

  it('holds everything for a job until its offline survey-start is sent', async () => {
    await enqueue({ entityType: 'survey', entityId: 'tmp:1', operation: 'create' });
    await enqueue({ entityType: 'answers', entityId: 'MDU-1' });
    await enqueue({ entityType: 'media', entityId: 'm1', operation: 'create' });
    await enqueue({ entityType: 'siteInfo', entityId: '9', jobRef: 'MDU-2', jobId: '9' }); // another job is unaffected
    const order: string[] = [];
    await drainOutbox(deps(async (record) => { order.push(`${record.jobRef}:${record.entityType}`); return ok; }));
    expect(order).toEqual(['MDU-1:survey', 'MDU-1:answers', 'MDU-1:media', 'MDU-2:siteInfo']);
  });

  it('a failed survey-start blocks its dependants but not other jobs', async () => {
    await enqueue({ entityType: 'survey', entityId: 'tmp:1', operation: 'create' });
    await enqueue({ entityType: 'answers', entityId: 'MDU-1' });
    await enqueue({ entityType: 'siteInfo', entityId: '9', jobRef: 'MDU-2', jobId: '9' });
    const sent: string[] = [];
    const result = await drainOutbox(deps(async (record) => {
      sent.push(record.entityType);
      return record.entityType === 'survey' ? { kind: 'reject', message: 'No such job', status: 404 } : ok;
    }));
    expect(sent).toEqual(['survey', 'siteInfo']);
    expect(result).toMatchObject({ sent: 1, failed: 1, stopped: 'blocked' });
    expect((await outboxRepo.list('u1')).map((r) => `${r.entityType}:${r.status}`)).toEqual(['survey:failed', 'answers:pending']);
  });

  it('submit waits for every earlier record of the job, including a failed one', async () => {
    const answers = await enqueue({ entityType: 'answers', entityId: 'MDU-1' });
    await enqueue({ entityType: 'submit', entityId: 'MDU-1', operation: 'create' });
    await outboxRepo.fail(answers!.id, { message: 'Validation', status: 422, permanent: true });
    const sent = vi.fn(async () => ok);
    await drainOutbox(deps(sent));
    expect(sent).not.toHaveBeenCalled();
    await outboxRepo.retry({ id: answers!.id });
    await drainOutbox(deps(sent));
    expect(sent).toHaveBeenCalledTimes(2);
  });

  it('configures floors before answers even if the answers were queued first', async () => {
    await enqueue({ entityType: 'answers', entityId: 'MDU-1' });
    await enqueue({ entityType: 'floorConfig', entityId: 'MDU-1' });
    const order: string[] = [];
    await drainOutbox(deps(async (record) => { order.push(record.entityType); return ok; }));
    expect(order).toEqual(['floorConfig', 'answers']);
  });

  it('blockedBy ignores finished records', () => {
    const done = { id: 'a', seq: 1, userId: 'u1', jobRef: 'J', entityType: 'survey', status: 'done' } as never;
    const next = { id: 'b', seq: 2, userId: 'u1', jobRef: 'J', entityType: 'answers', status: 'pending' } as never;
    expect(blockedBy(next, [done, next])).toBeUndefined();
  });
});

describe('retry and backoff', () => {
  it('backoff grows exponentially with jitter, capped', () => {
    expect(backoffDelay(1, () => 0)).toBe(1_000);
    expect(backoffDelay(1, () => 1)).toBe(2_000);
    expect(backoffDelay(3, () => 1)).toBe(8_000);
    expect(backoffDelay(30, () => 1)).toBe(5 * 60_000);
  });

  it('a 5xx is retried later with the same idempotency key, then succeeds', async () => {
    const record = await enqueue({ entityType: 'siteInfo', entityId: '1' });
    let now = 1_000_000;
    const keys: string[] = [];
    let calls = 0;
    const handler: Handler = async (r) => { keys.push(r.id); calls += 1; return calls === 1 ? { kind: 'retry', message: 'Server busy', status: 503 } : ok; };
    const d = deps(handler, { now: () => now });

    const first = await drainOutbox(d);
    expect(first.stopped).toBe('blocked');
    const waiting = (await outboxRepo.list('u1'))[0];
    expect(waiting).toMatchObject({ status: 'pending', attempts: 1, lastError: 'Server busy', lastErrorStatus: 503 });
    expect(waiting.nextAttemptAt).toBeGreaterThan(now);

    expect((await drainOutbox(d)).sent).toBe(0); // still backing off
    now = waiting.nextAttemptAt + 1;
    expect((await drainOutbox(d)).sent).toBe(1);
    expect(keys).toEqual([record!.id, record!.id]);
  });

  it('parks a record as failed after the maximum attempts, and a manual retry puts it back', async () => {
    const record = await enqueue({ entityType: 'siteInfo', entityId: '1' });
    let now = 1_000_000;
    const d = deps(async () => ({ kind: 'retry', message: 'down', status: 500 }), { now: () => now });
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      await drainOutbox(d);
      now += 10 * 60_000;
    }
    expect((await outboxRepo.get(record!.id))).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS });
    await outboxRepo.retry({ id: record!.id });
    expect(await outboxRepo.get(record!.id)).toMatchObject({ status: 'pending', attempts: 0 });
  });

  it('a 4xx validation error is failed at once with the reason; nothing is retried automatically', async () => {
    const record = await enqueue({ entityType: 'siteInfo', entityId: '1' });
    const handler = vi.fn<Handler>(async () => outcomeFromError({ status: 422, message: 'Phone is invalid' }));
    await drainOutbox(deps(handler));
    await drainOutbox(deps(handler));
    expect(handler).toHaveBeenCalledOnce();
    expect(await outboxRepo.get(record!.id)).toMatchObject({ status: 'failed', lastError: 'Phone is invalid', lastErrorStatus: 422 });
  });

  it('going offline mid-sync releases the record without counting an attempt', async () => {
    const record = await enqueue({ entityType: 'siteInfo', entityId: '1' });
    let online = true;
    const result = await drainOutbox(deps(async () => { online = false; return { kind: 'network' }; }, { isOnline: () => online }));
    expect(result.stopped).toBe('offline');
    expect(await outboxRepo.get(record!.id)).toMatchObject({ status: 'pending', attempts: 0 });
  });

  it('an unreachable server while the browser is online counts an attempt and backs off', async () => {
    const record = await enqueue({ entityType: 'siteInfo', entityId: '1' });
    const result = await drainOutbox(deps(async () => ({ kind: 'network' })));
    expect(result.stopped).toBe('network');
    expect(await outboxRepo.get(record!.id)).toMatchObject({ status: 'pending', attempts: 1 });
  });

  it('an interrupted record (tab closed mid-send) is recovered to pending', async () => {
    await enqueue({ entityType: 'siteInfo', entityId: '1' });
    await outboxRepo.claimNext('u1');
    expect(await outboxRepo.recoverInterrupted()).toBe(1);
    expect((await outboxRepo.list('u1'))[0].status).toBe('pending');
  });
});

describe('401 pause and resume', () => {
  it('stops the queue, keeps the data in place, and resumes after sign-in', async () => {
    const record = await enqueue({ entityType: 'siteInfo', entityId: '1' });
    const result = await drainOutbox(deps(async () => ({ kind: 'auth' })));
    expect(result.stopped).toBe('auth');
    expect(isPaused()).toBe(true);
    expect(await outboxRepo.get(record!.id)).toMatchObject({ status: 'pending', attempts: 0, lastErrorStatus: 401 });

    const sent = vi.fn(async () => ok);
    expect((await drainOutbox(deps(sent))).stopped).toBe('paused');
    expect(sent).not.toHaveBeenCalled();

    resumeSync('auth');
    expect((await drainOutbox(deps(sent))).sent).toBe(1);
  });

  it('a manual pause is not lifted by a sign-in', () => {
    pauseSync('user');
    resumeSync('auth');
    expect(isPaused()).toBe(true);
  });

  it('only sends the signed-in user\'s records', async () => {
    await enqueue({ entityType: 'siteInfo', entityId: '1', userId: 'someone-else' });
    const sent = vi.fn(async () => ok);
    expect((await drainOutbox(deps(sent))).stopped).toBe('empty');
    expect(sent).not.toHaveBeenCalled();
  });
});

describe('error classification', () => {
  it.each([
    [0, 'network'], [401, 'auth'], [408, 'retry'], [429, 'retry'], [500, 'retry'], [503, 'retry'],
    [400, 'reject'], [404, 'reject'], [409, 'reject'], [422, 'reject'],
  ])('status %i -> %s', (status, kind) => {
    expect(outcomeFromError({ status, message: 'x' }).kind).toBe(kind);
  });

  it('explains a 409/412 as a newer server version', () => {
    const outcome = outcomeFromError({ status: 409, message: 'Stale' });
    expect(outcome.kind === 'reject' && outcome.message).toMatch(/newer version/);
  });
});

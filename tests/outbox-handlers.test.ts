import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, type BackendSurveyRecord, type MediaRecord, type OutboxRecord } from '@/data/db/schema';
import { authRepo } from '@/data/repos/authRepo';
import { outboxRepo } from '@/data/repos/outboxRepo';
import { metaRepo } from '@/data/repos/metaRepo';
import { fingerprint } from '@/features/survey/sync/conflicts';
import { apiRequest } from '@/api/baseApi';
import { store } from '@/store';
import { surveyorHandlers } from '@/features/survey/sync/handlers';
import { siteInfoStore } from '@/features/survey/sync/siteInfoStore';
import type { BackendSurvey } from '@/types/backendSurvey';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

interface Call { method: string; url: string; headers: Record<string, string>; body?: string }
let calls: Call[];
let respond: (call: Call) => Response | Promise<Response>;

function record(over: Partial<OutboxRecord>): OutboxRecord {
  return {
    seq: 1, id: 'rec-1', userId: 'u1', entityType: 'siteInfo', entityId: '1', operation: 'update', jobRef: 'MDU-1', jobId: '1',
    payload: {}, createdAt: 1, updatedAt: 1, attempts: 0, status: 'syncing', nextAttemptAt: 0, ...over,
  };
}

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.idMap.clear(), db.meta.clear(), db.authSession.clear(), db.backendSurveys.clear(), db.media.clear(), db.jobs.clear()]);
  await authRepo.set({ userId: 'u1', name: 'Sam', role: 'Surveyor', accessToken: 'opaque-token', refreshToken: 'refresh', expiry: new Date(Date.now() + 3_600_000).toISOString() });
  calls = [];
  respond = () => json({});
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const call: Call = { method: init.method ?? 'GET', url, headers: (init.headers ?? {}) as Record<string, string>, body: typeof init.body === 'string' ? init.body : undefined };
    calls.push(call);
    return respond(call);
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('idempotency', () => {
  it('sends a key derived from the record id as the Idempotency-Key header and as clientRequestId in the body', async () => {
    respond = (call) => json(call.method === 'GET' ? { contactName: 'Old' } : {});
    const outcome = await surveyorHandlers.siteInfo!(record({ payload: { changes: { contactName: 'New' } } }));
    expect(outcome).toEqual({ kind: 'ok' });
    const put = calls.find((call) => call.method === 'PUT')!;
    expect(put.headers['Idempotency-Key']).toMatch(/^rec-1:/);
    expect(put.headers.Authorization).toBe('Bearer opaque-token');
    expect(JSON.parse(put.body!)).toMatchObject({ contactName: 'New', clientRequestId: put.headers['Idempotency-Key'] });
  });

  it('a retry of the same record repeats the same key, so the server can drop the duplicate', async () => {
    let attempts = 0;
    respond = (call) => (call.method === 'PUT' && ++attempts === 1 ? json({ title: 'Busy' }, 503) : json({}));
    const first = await surveyorHandlers.siteInfo!(record({ payload: { changes: { contactName: 'A' } } }));
    expect(first.kind).toBe('retry');
    const second = await surveyorHandlers.siteInfo!(record({ payload: { changes: { contactName: 'A' } } }));
    expect(second.kind).toBe('ok');
    const keys = calls.filter((call) => call.method === 'PUT').map((call) => call.headers['Idempotency-Key']);
    expect(keys[0]).toMatch(/^rec-1:/);
    expect(keys[1]).toBe(keys[0]);
  });

  it('a changed body (edits merged into a retried record) gets a new key, so the server cannot replay the old reply', async () => {
    respond = () => json({});
    await surveyorHandlers.siteInfo!(record({ payload: { changes: { contactName: 'A' } } }));
    await surveyorHandlers.siteInfo!(record({ payload: { changes: { contactName: 'B' } } }));
    const keys = calls.filter((call) => call.method === 'PUT').map((call) => call.headers['Idempotency-Key']);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('submit carries its own key and marks the survey and job submitted locally', async () => {
    const survey = { jobId: 1, jobRef: 'MDU-1', sessionId: '77', status: 'InProgress', sections: [] } as unknown as BackendSurvey;
    await db.backendSurveys.put({ id: JSON.stringify(['u1', 'MDU-1']), survey, pending: {} } satisfies BackendSurveyRecord);
    await db.jobs.put({ id: '1', jobRef: 'MDU-1', status: 'in_progress', updatedAt: '2026-01-01T00:00:00Z' } as never);
    const outcome = await surveyorHandlers.submit!(record({ entityType: 'submit', entityId: 'MDU-1' }));
    expect(outcome.kind).toBe('ok');
    const post = calls.find((call) => call.method === 'POST')!;
    expect(post.url).toContain('/api/jobs/1/survey-sessions/77/submit');
    expect(post.headers['Idempotency-Key']).toBe('rec-1');
    expect((await db.backendSurveys.toArray())[0].survey.status).toBe('Submitted');
    expect((await db.jobs.get('1'))?.status).toBe('submitted');
  });
});

describe('temp id -> server id', () => {
  it('rewrites the session id everywhere it was used offline and records the mapping', async () => {
    const survey = { jobId: 1, jobRef: 'MDU-1', sessionId: 'tmp:abc', status: 'InProgress', sections: [] } as unknown as BackendSurvey;
    await db.backendSurveys.put({
      id: JSON.stringify(['u1', 'MDU-1']), survey, pending: { '1:2': { itemId: 2, value: 'Yes', isFlagged: false, note: '' } },
      localUnitDraft: { sessionId: 'tmp:abc', sectionId: 4, units: [] },
    });
    const context = { sectionKey: 'internal' as const, itemCode: 'session-tmp:abc-item-9', floorCode: 'L1' };
    await db.media.put({ id: 'm1', jobRef: 'MDU-1', kind: 'photo', mimeType: 'image/jpeg', context, itemKey: 'internal:session-tmp:abc-item-9:L1', capturedAt: 'x', capturedBy: 's', durationSec: null, originalBlob: new Blob(['x']), syncStatus: 'pending' } as MediaRecord);
    respond = () => json({ jobId: 1, status: 'in_progress', sessionId: 4242, startedAt: 'now', resumed: false });

    const outcome = await surveyorHandlers.survey!(record({ entityType: 'survey', entityId: 'tmp:abc', payload: { tempSessionId: 'tmp:abc' } }));

    expect(outcome.kind).toBe('ok');
    const saved = (await db.backendSurveys.toArray())[0];
    expect(saved.survey.sessionId).toBe('4242');
    expect(saved.localUnitDraft?.sessionId).toBe('4242');
    expect(Object.keys(saved.pending)).toEqual(['1:2']); // offline answers survive the remap
    expect((await db.media.get('m1'))?.context.itemCode).toBe('session-4242-item-9');
    expect(await outboxRepo.resolveId('survey', 'tmp:abc')).toBe('4242');
    expect(await outboxRepo.resolveId('survey', 'already-real')).toBe('already-real');
  });

  it('warns when the server already had a session for the job (started on another device)', async () => {
    const survey = { jobId: 1, jobRef: 'MDU-1', sessionId: 'tmp:abc', status: 'InProgress', sections: [] } as unknown as BackendSurvey;
    await db.backendSurveys.put({ id: JSON.stringify(['u1', 'MDU-1']), survey, pending: {} });
    respond = () => json({ jobId: 1, status: 'in_progress', sessionId: 9, startedAt: 'then', resumed: true });
    await surveyorHandlers.survey!(record({ entityType: 'survey', entityId: 'tmp:abc', payload: { tempSessionId: 'tmp:abc' } }));
    expect(await metaRepo.get('conflict:MDU-1')).toMatchObject({ entity: 'survey' });
  });
});

describe('conflict policy: last write wins, but say so', () => {
  const serverThen = { contactName: 'Original', contactPhone: '111' };

  it('sends the surveyor\'s change and raises a banner when the server copy changed since download', async () => {
    await siteInfoStore.saveFromServer('1', serverThen, false);
    respond = (call) => json(call.method === 'GET' ? { ...serverThen, contactPhone: '999' } : {}); // changed by someone else
    const outcome = await surveyorHandlers.siteInfo!(record({ payload: { changes: { contactName: 'Mine' } } }));
    expect(outcome.kind).toBe('ok');
    expect(JSON.parse(calls.find((call) => call.method === 'PUT')!.body!)).toMatchObject({ contactName: 'Mine', contactPhone: '999' });
    expect(await metaRepo.get('conflict:MDU-1')).toMatchObject({ entity: 'siteInfo' });
  });

  it('stays quiet when the server copy is unchanged', async () => {
    await siteInfoStore.saveFromServer('1', serverThen, false);
    respond = (call) => json(call.method === 'GET' ? serverThen : {});
    await surveyorHandlers.siteInfo!(record({ payload: { changes: { contactName: 'Mine' } } }));
    expect(await metaRepo.get('conflict:MDU-1')).toBeUndefined();
  });

  it('turns a 409 into a failed item that explains the newer server version', async () => {
    respond = (call) => (call.method === 'PUT' ? json({ message: 'Stale' }, 409) : json({}));
    const outcome = await surveyorHandlers.siteInfo!(record({ payload: { changes: { contactName: 'Mine' } } }));
    expect(outcome).toMatchObject({ kind: 'reject', status: 409 });
  });

  it('fingerprint ignores key order', () => {
    expect(fingerprint({ a: 1, b: { c: 2, d: 3 } })).toBe(fingerprint({ b: { d: 3, c: 2 }, a: 1 }));
  });
});

describe('session handling while offline (apiRequest, outbox path only)', () => {
  const expired = () => authRepo.set({ userId: 'u1', name: 'Sam', role: 'Surveyor', accessToken: 'opaque-token', refreshToken: 'refresh', expiry: new Date(Date.now() - 60_000).toISOString() });

  it('keeps the session when the refresh fails only because the network is down', async () => {
    await expired();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const outcome = await surveyorHandlers.siteInfo!(record({ payload: { changes: { a: 1 } } }));
    expect(outcome.kind).toBe('network');
    expect(await authRepo.get()).toMatchObject({ userId: 'u1', refreshToken: 'refresh' });
  });

  it('keeps the session on a 5xx from the refresh endpoint too', async () => {
    await expired();
    vi.stubGlobal('fetch', vi.fn(async () => json({ title: 'Down' }, 503)));
    const outcome = await surveyorHandlers.siteInfo!(record({ payload: { changes: { a: 1 } } }));
    expect(outcome.kind).toBe('retry'); // retried later with backoff; the session and the queue are untouched
    expect(await authRepo.get()).toBeDefined();
  });

  it('every caller keeps the session when the server cannot be reached at all (status 0)', async () => {
    await expired();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const result = await apiRequest('/api/jobs', store.dispatch, { method: 'GET' }, 'u1');
    expect(result).toMatchObject({ error: { status: 0 } });
    expect(await authRepo.get()).toMatchObject({ userId: 'u1', refreshToken: 'refresh' });
  });

  it('without preserveSession a plain 5xx from the refresh endpoint still ends the session', async () => {
    await expired();
    vi.stubGlobal('fetch', vi.fn(async () => json({ message: 'Boom' }, 500)));
    const result = await apiRequest('/api/jobs', store.dispatch, { method: 'GET' }, 'u1');
    expect(result).toMatchObject({ error: { status: 401 } });
    expect(await authRepo.get()).toBeUndefined();
  });

  it('still ends the session when the server really rejects the refresh token, and asks to sign in again', async () => {
    await expired();
    vi.stubGlobal('fetch', vi.fn(async () => json({ message: 'Invalid refresh token' }, 401)));
    const outcome = await surveyorHandlers.siteInfo!(record({ payload: { changes: { a: 1 } } }));
    expect(outcome.kind).toBe('auth');
    expect(await authRepo.get()).toBeUndefined();
    expect(await db.outbox.count()).toBe(0); // (nothing queued here) — the data itself is never touched by sign-out
  });
});

describe('answers: unusable PUT reply', () => {
  it('confirms against the session responses instead of failing when the PUT reply is not the survey', async () => {
    const survey = {
      jobId: 1, jobRef: 'MDU-1', sessionId: '77', status: 'InProgress',
      sections: [{ id: 1, code: 'WHS', title: 'WHS', sortOrder: 1, repeatPerFloor: false, isCompleted: false, items: [{
        id: 11, sectionId: 1, code: 'PPE', prompt: 'PPE', answerType: 'TEXT', isRequired: false, minPhotos: 0, flagOn: null,
        sortOrder: 1, responseValue: null, isAnswered: false, isFlagged: false, note: null,
      }] }],
    } as unknown as BackendSurvey;
    await db.backendSurveys.put({
      id: JSON.stringify(['u1', 'MDU-1']), survey, pending: { '1:11': { itemId: 11, value: 'Yes', isFlagged: false, note: '' } },
    } satisfies BackendSurveyRecord);
    respond = (call) => {
      if (call.method === 'PUT') return json({ saved: true }); // not a survey
      if (call.url.endsWith('/responses')) return json({ responses: [{ itemId: 11, sectionId: 1, value: 'Yes', isFlagged: false, note: '' }] });
      return json({});
    };
    const outcome = await surveyorHandlers.answers!(record({ entityType: 'answers', entityId: 'MDU-1' }));
    expect(outcome).toEqual({ kind: 'ok' });
    expect((await db.backendSurveys.toArray())[0].pending).toEqual({});
  });
});

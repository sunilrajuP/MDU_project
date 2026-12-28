// Step 3 at the handler level: the PUT reply is used only when it is the full record, a pin move is still verified,
// a retried send keeps its key, and a progress percentage the server confirmed is not sent again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, type OutboxRecord } from '@/data/db/schema';
import { authRepo } from '@/data/repos/authRepo';
import { surveyorHandlers } from '@/features/survey/sync/handlers';
import { siteInfoStore } from '@/features/survey/sync/siteInfoStore';
import { isFullRecord } from '@/api/surveyorApi';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
interface Call { method: string; headers: Record<string, string>; body?: string }
let calls: Call[];
let server: Record<string, unknown>;
let putReply: ((merged: Record<string, unknown>) => Response) | undefined;

const record = (over: Partial<OutboxRecord>): OutboxRecord => ({
  seq: 1, id: 'rec-1', userId: 'u1', entityType: 'siteInfo', entityId: '1', operation: 'update', jobRef: 'MDU-1', jobId: '1',
  payload: {}, createdAt: 1, updatedAt: 1, attempts: 0, status: 'syncing', nextAttemptAt: 0, ...over,
});
const gets = () => calls.filter((call) => call.method === 'GET').length;

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await authRepo.set({ userId: 'u1', name: 'Sam', role: 'Surveyor', accessToken: 't', refreshToken: 'r', expiry: new Date(Date.now() + 3_600_000).toISOString() });
  await siteInfoStore.applyLocal('1', { contactName: 'x' });
  calls = [];
  server = { jobId: 1, contactName: 'Pat', buildingName: 'B', latitude: 1, longitude: 2 };
  putReply = undefined;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit = {}) => {
    const call: Call = { method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: typeof init.body === 'string' ? init.body : undefined };
    calls.push(call);
    if (call.method === 'PUT') {
      server = { ...server, ...JSON.parse(call.body!) };
      return putReply ? putReply(server) : json(server);
    }
    return json(server);
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('isFullRecord', () => {
  const before = { a: 1, b: 2 };
  it('accepts a reply with every earlier field and every sent value', () => expect(isFullRecord({ a: 1, b: 3, c: 9 }, before, { a: 1, b: 3 })).toBe(true));
  it('rejects an empty or partial reply', () => {
    expect(isFullRecord({}, before, { b: 3 })).toBe(false);
    expect(isFullRecord({ b: 3 }, before, { b: 3 })).toBe(false);
    expect(isFullRecord(null, before, { b: 3 })).toBe(false);
  });
  it('rejects a stale reply that does not hold the value just sent', () => expect(isFullRecord({ a: 1, b: 2 }, before, { b: 3 })).toBe(false));
  it('rejects any reply when there was no earlier record to compare with', () => expect(isFullRecord({ b: 3 }, undefined, { b: 3 })).toBe(false));
});

describe('site information handler', () => {
  it('a form save with a full PUT reply is GET + PUT (the reply replaces the second GET)', async () => {
    const outcome = await surveyorHandlers.siteInfo!(record({ payload: { changes: { contactName: 'New' } } }));
    expect(outcome.kind).toBe('ok');
    expect(calls.map((call) => call.method)).toEqual(['GET', 'PUT']);
  });

  it('an empty PUT reply falls back to reading the record, as before', async () => {
    putReply = () => json({});
    await surveyorHandlers.siteInfo!(record({ payload: { changes: { contactName: 'New' } } }));
    expect(calls.map((call) => call.method)).toEqual(['GET', 'PUT', 'GET']);
  });

  it('the read before the PUT carries another person\'s change into the PUT body', async () => {
    server = { ...server, buildingName: 'Changed elsewhere' };
    await surveyorHandlers.siteInfo!(record({ payload: { changes: { contactName: 'New' } } }));
    expect(JSON.parse(calls.find((call) => call.method === 'PUT')!.body!)).toMatchObject({ buildingName: 'Changed elsewhere', contactName: 'New' });
  });

  it('a pin move with a full reply is GET + PUT; a server that does not store the pin is rejected', async () => {
    const pin = { latitude: -37.8, longitude: 144.9 };
    expect((await surveyorHandlers.location!(record({ entityType: 'location', payload: pin }))).kind).toBe('ok');
    expect(calls.map((call) => call.method)).toEqual(['GET', 'PUT']);

    calls = [];
    putReply = (merged) => { server = { ...merged, latitude: 0, longitude: 0 }; return json(server); };
    const outcome = await surveyorHandlers.location!(record({ entityType: 'location', payload: { latitude: -38, longitude: 145 } }));
    expect(outcome).toMatchObject({ kind: 'reject', status: 422 });
  });

  it('a failed PUT is retried with the same key, and the full reply is used on the retry', async () => {
    let attempt = 0;
    putReply = (merged) => (++attempt === 1 ? json({ title: 'Busy' }, 503) : json(merged));
    const first = await surveyorHandlers.siteInfo!(record({ payload: { changes: { contactName: 'A' } } }));
    expect(first.kind).toBe('retry');
    const second = await surveyorHandlers.siteInfo!(record({ payload: { changes: { contactName: 'A' } } }));
    expect(second.kind).toBe('ok');
    const keys = calls.filter((call) => call.method === 'PUT').map((call) => call.headers['Idempotency-Key']);
    expect(keys[1]).toBe(keys[0]);
  });
});

describe('progress handler', () => {
  const progress = (percent: number) => record({ entityType: 'progress', payload: { percent } });
  it('sends a percentage, then sends nothing for the same percentage', async () => {
    expect((await surveyorHandlers.progress!(progress(25))).kind).toBe('ok');
    const sent = calls.length;
    expect(sent).toBeGreaterThan(0);
    expect((await surveyorHandlers.progress!(progress(25))).kind).toBe('ok');
    expect(calls.length).toBe(sent);
  });
  it('sends again when the percentage changed, and when the earlier send failed', async () => {
    putReply = () => json({ title: 'Busy' }, 503);
    expect((await surveyorHandlers.progress!(progress(25))).kind).toBe('retry');
    putReply = undefined;
    calls = [];
    expect((await surveyorHandlers.progress!(progress(25))).kind).toBe('ok'); // not confirmed before, so sent
    expect(calls.some((call) => call.method === 'PUT')).toBe(true);
    calls = [];
    await surveyorHandlers.progress!(progress(50));
    expect(calls.some((call) => call.method === 'PUT')).toBe(true);
    expect(gets()).toBeLessThanOrEqual(1);
  });
});

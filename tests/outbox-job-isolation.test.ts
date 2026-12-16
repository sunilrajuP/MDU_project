import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, type BackendSurveyRecord } from '@/data/db/schema';
import { authRepo } from '@/data/repos/authRepo';
import { outboxRepo } from '@/data/repos/outboxRepo';
import { drainOutbox } from '@/features/survey/sync/engine';
import { surveyorHandlers } from '@/features/survey/sync/handlers';
import type { BackendSurvey } from '@/types/backendSurvey';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

interface Call { method: string; url: string; headers: Record<string, string>; body?: string }
let calls: Call[];
let respond: (call: Call) => Response | Promise<Response>;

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


const mkItem = (id: number, sectionId: number) => ({ id, sectionId, code: `C${id}`, prompt: 'P', answerType: 'TEXT', isRequired: false, minPhotos: 0, flagOn: null, sortOrder: 1, responseValue: null, isAnswered: false, isFlagged: false, note: null });
const mkSurvey = (jobId: number, jobRef: string, sessionId: string) => ({
  jobId, jobRef, sessionId, status: 'InProgress',
  sections: [1, 2, 3].map((n) => ({ id: n, code: `S${n}`, title: `S${n}`, sortOrder: n, repeatPerFloor: false, isCompleted: false, items: [mkItem(n * 10, n)] })),
}) as unknown as BackendSurvey;
const answer = (itemId: number, value: string) => ({ itemId, value, isFlagged: false, note: '' });

describe('answers are stored and sent strictly per job', () => {
  it('syncing job A then filling one section of job B sends only job B\'s section, to job B, once', async () => {
    const surveys: Record<string, BackendSurvey> = { '1': mkSurvey(1, 'MDU-A', '100'), '2': mkSurvey(2, 'MDU-B', '200') };
    // The server replies with only the saved section (a trimmed reply), which must not disturb other sections or jobs.
    respond = (call) => {
      const match = /jobs\/(\d+)\/survey-sessions\/(\d+)\/sections\/(\d+)\/answers/.exec(call.url);
      if (call.method === 'PUT' && match) {
        const sent = JSON.parse(call.body!)[0].answers[0];
        const survey = surveys[match[1]];
        const section = survey.sections[Number(match[3]) - 1];
        return json({ ...survey, sections: [{ ...section, items: [{ ...section.items[0], responseValue: sent.value, isAnswered: true }] }] });
      }
      return json({});
    };
    const deps = { handlers: surveyorHandlers, isOnline: () => true, getUserId: async () => 'u1' };
    const fill = async (jobRef: string, jobId: string, entries: Array<[number, number, string]>) => {
      for (const [sectionId, itemId, value] of entries) {
        const record = (await db.backendSurveys.get(JSON.stringify(['u1', jobRef])))!;
        record.pending[`${sectionId}:${itemId}`] = answer(itemId, value);
        await db.backendSurveys.put(record);
      }
      await outboxRepo.enqueue({ userId: 'u1', entityType: 'answers', entityId: jobRef, operation: 'update', jobRef, jobId, payload: {} });
    };
    const puts = () => calls.filter((call) => call.method === 'PUT').map((call) => call.url.replace(/.*jobs\//, ''));

    for (const [jobRef, survey] of [['MDU-A', surveys['1']], ['MDU-B', surveys['2']]] as const) {
      await db.backendSurveys.put({ id: JSON.stringify(['u1', jobRef]), survey, pending: {} } as BackendSurveyRecord);
    }
    await fill('MDU-A', '1', [[1, 10, 'a1'], [2, 20, 'a2']]);
    await drainOutbox(deps);
    expect(puts()).toEqual(['1/survey-sessions/100/sections/1/answers', '1/survey-sessions/100/sections/2/answers']);

    calls.length = 0;
    await fill('MDU-B', '2', [[3, 30, 'b3']]);
    await drainOutbox(deps);
    expect(puts()).toEqual(['2/survey-sessions/200/sections/3/answers']);
    expect(JSON.parse(calls.find((call) => call.method === 'PUT')!.body!)[0].answers[0].value).toBe('b3');

    // Nothing is resent once everything is done, and each job keeps only its own sections and answers.
    calls.length = 0;
    await drainOutbox(deps);
    expect(puts()).toEqual([]);
    const a = (await db.backendSurveys.get(JSON.stringify(['u1', 'MDU-A'])))!;
    const b = (await db.backendSurveys.get(JSON.stringify(['u1', 'MDU-B'])))!;
    expect(a.survey.jobId).toBe(1);
    expect(b.survey.jobId).toBe(2);
    expect(a.survey.sections.map((section) => section.id)).toEqual([1, 2, 3]);
    expect(b.survey.sections.map((section) => section.id)).toEqual([1, 2, 3]);
    expect(a.pending).toEqual({});
    expect(b.pending).toEqual({});
    expect(await db.outbox.where('status').notEqual('done').count()).toBe(0);
  });

  it('refuses to send a record whose survey belongs to another job', async () => {
    await db.backendSurveys.put({
      id: JSON.stringify(['u1', 'MDU-A']), survey: mkSurvey(2, 'MDU-B', '200'), pending: { '1:10': answer(10, 'x') },
    } as BackendSurveyRecord);
    const outcome = await surveyorHandlers.answers!({
      seq: 1, id: 'r', userId: 'u1', entityType: 'answers', entityId: 'MDU-A', operation: 'update', jobRef: 'MDU-A', jobId: '1',
      payload: {}, createdAt: 1, updatedAt: 1, attempts: 0, status: 'syncing', nextAttemptAt: 0,
    });
    expect(outcome.kind).toBe('reject');
    expect(calls.filter((call) => call.method === 'PUT')).toEqual([]);
  });
});

// A small stand-in for the real backend, shaped like the "My Jobs" capture: 14 jobs, 1 not started, 13 in progress.
// Tests stub `fetch` with `backend.fetch`; the request counter (src/api/requestLog) observes what the app really sent,
// and the backend keeps its own count as a cross-check.

import { vi } from 'vitest';

export interface FakeJob { id: number; jobRef: string; status: string; scheduledDate?: string }

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const QUESTIONNAIRE = {
  sections: [{
    id: 1, code: 'WHS', title: 'Work health and safety', sortOrder: 1, repeatPerFloor: false,
    questions: [{ id: 11, code: 'WHS_1', prompt: 'Is the site safe?', answerType: 'TEXT', isRequired: true, sortOrder: 1 }],
  }],
};

export interface Seen { method: string; path: string; body?: string }

export function createFakeBackend(options: { startedJobs?: number; startFails?: number[]; unstarted?: number } = {}) {
  const started = options.startedJobs ?? 13;
  const jobs: FakeJob[] = [
    ...Array.from({ length: options.unstarted ?? 1 }, (_, i) => ({ id: 101 + i, jobRef: `MDU-${101 + i}`, status: 'NotStarted' })),
    ...Array.from({ length: started }, (_, i) => ({ id: 102 + i, jobRef: `MDU-${102 + i}`, status: 'InProgress' })),
  ];
  const startFails = new Set(options.startFails ?? []);
  const seen: Seen[] = [];
  const siteInfo = new Map<number, Record<string, unknown>>();
  const state = { startFails, jobs, siteInfo, startReply: undefined as ((id: number) => Response) | undefined, responsesReply: undefined as ((jobId: number) => Response) | undefined, putReply: undefined as ((id: number, merged: Record<string, unknown>) => Response) | undefined };

  const apiJob = (job: FakeJob) => ({
    id: job.id, jobRef: job.jobRef, siteName: `Site ${job.id}`, siteAddress: `${job.id} Test St`, status: job.status,
    scheduledDate: job.scheduledDate ?? '2026-12-22', assignedSurveyorId: 1, surveyorAssignedAt: '2026-12-01T00:00:00Z',
  });

  async function handle(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url, 'http://local').pathname;
    const method = (init.method ?? 'GET').toUpperCase();
    seen.push({ method, path, body: typeof init.body === 'string' ? init.body : undefined });
    let match: RegExpMatchArray | null;

    if (method === 'GET' && path === '/api/jobs') return json(jobs.map(apiJob));
    if (method === 'GET' && (match = path.match(/^\/api\/job\/(\d+)$/))) {
      const job = jobs.find((entry) => entry.id === Number(match![1]));
      return job ? json(apiJob(job)) : json({ message: 'Not found' }, 404);
    }
    if ((match = path.match(/^\/api\/jobs\/(\d+)\/site-information$/))) {
      const id = Number(match[1]);
      if (method === 'GET') {
        return json({ jobId: id, contactName: 'Pat', parkingAvailable: true, siteAddress: `${id} Test St`, ...siteInfo.get(id) });
      }
      if (method === 'PUT') {
        const merged = { ...siteInfo.get(id), ...(JSON.parse(String(init.body)) as object) };
        siteInfo.set(id, merged);
        return state.putReply ? state.putReply(id, merged) : json({ jobId: id, ...merged });
      }
    }
    if (method === 'GET' && /^\/api\/jobs\/\d+\/questionnaire$/.test(path)) return json(QUESTIONNAIRE);
    if (method === 'POST' && (match = path.match(/^\/api\/jobs\/(\d+)\/survey-start$/))) {
      const id = Number(match[1]);
      if (state.startReply) return state.startReply(id);
      if (startFails.has(id)) return json({ message: 'Validation failed', errors: { jobId: ['Cannot start this survey'] } }, 422);
      return json({ jobId: id, status: 'InProgress', sessionId: 9000 + id, startedAt: '2026-12-20T00:00:00Z', resumed: true });
    }
    if (method === 'GET' && /^\/api\/jobs\/\d+\/survey-sessions\/\d+\/responses$/.test(path)) {
      if (state.responsesReply) return state.responsesReply(Number(path.split('/')[3]));
      return json({ jobStatus: 'InProgress', responses: [] });
    }
    return json({}, 200);
  }

  const fetchStub = vi.fn(handle);
  return {
    jobs, state, seen, fetch: fetchStub,
    count: (method: string, pattern: RegExp) => seen.filter((entry) => entry.method === method && pattern.test(entry.path)).length,
    resetSeen: () => { seen.length = 0; },
    stub: () => vi.stubGlobal('fetch', fetchStub),
  };
}

export type FakeBackend = ReturnType<typeof createFakeBackend>;

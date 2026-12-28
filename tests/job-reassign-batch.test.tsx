import { configureStore } from '@reduxjs/toolkit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseApi } from '@/api/baseApi';
import { db } from '@/data/db/schema';
import { runHydrators } from '@/data/hydration/registry';
import { authRepo } from '@/data/repos/authRepo';
import { jobsRepo } from '@/data/repos/jobsRepo';
import authReducer from '@/features/auth/authSlice';
import { syncPendingJobs } from '@/features/jobs/jobSync';
import jobsReducer, { selectJobById } from '@/features/jobs/jobsSlice';
import { assignJobLocalFirst, assignJobsLocalFirst } from '@/features/jobs/jobsThunks';
import teamReducer, { usersHydrated } from '@/features/teamlead/teamSlice';
import type { ApiJob } from '@/types/api';

function makeStore() {
  return configureStore({
    reducer: { auth: authReducer, jobs: jobsReducer, team: teamReducer, api: baseApi.reducer },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(baseApi.middleware),
  });
}

const manager = { userId: '1', role: 'Manager' as const };
const lead = { userId: '8', role: 'TeamLead' as const };
const serverJobs: ApiJob[] = [120, 162, 175].map((id) => ({
  id, jobRef: `MDU-000${id}`, siteName: `Site ${id}`, siteAddress: `${id} Street`,
  scheduledDate: '2099-12-01', status: 'YetToAssign', assigneeName: null,
}));

let store: ReturnType<typeof makeStore>;
let requests: { method: string; url: string; body: Record<string, unknown> }[];
/** What PATCH /api/job/reassign_job answers; by default the reassigned jobs. */
let reassignReply: (body: { jobIds: number[]; assignedId: number }) => Response;

function online(value: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value);
}

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await authRepo.set({ ...manager, name: 'Manager', accessToken: 'test-token' });
  requests = [];
  reassignReply = ({ jobIds }) => Response.json(serverJobs
    .filter((job) => jobIds.includes(job.id))
    .map((job) => ({ ...job, status: 'AssignedToTeamLead', assigneeName: 'Lead' })));
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    requests.push({ url, method: init?.method ?? 'GET', body });
    if (url === '/api/jobs') return Response.json(serverJobs);
    if (url === '/api/job/reassign_job' && init?.method === 'PATCH') return reassignReply(body);
    return Response.json([]);
  }));
  online(true);
  store = makeStore();
  await runHydrators(store.dispatch);
  await store.dispatch(baseApi.endpoints.getJobs.initiate());
  store.dispatch(usersHydrated([{ id: '8', name: 'Lead', role: 'TeamLead' }]));
  requests = [];
});

afterEach(() => {
  store.dispatch(baseApi.util.resetApiState());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const jobs = (...ids: string[]) => ids.map((id) => selectJobById(store.getState(), id)!);
const reassignRequests = () => requests.filter((request) => request.url === '/api/job/reassign_job');

describe('PATCH /api/job/reassign_job', () => {
  it('sends a single job as a one-id list', async () => {
    const saved = await store.dispatch(assignJobLocalFirst({ job: jobs('120')[0], assignedTo: lead, actor: manager })).unwrap();
    expect(reassignRequests()).toEqual([
      { url: '/api/job/reassign_job', method: 'PATCH', body: { jobIds: [120], assignedId: 8 } },
    ]);
    expect(saved).toMatchObject({ id: '120', assigneeName: 'Lead', syncStatus: 'synced', dirty: false });
  });

  it('sends every selected job in one request and keeps each one synced', async () => {
    const outcomes = await store.dispatch(assignJobsLocalFirst({
      jobs: jobs('120', '162'), assignedTo: lead, actor: manager,
    })).unwrap();
    expect(reassignRequests()).toEqual([
      { url: '/api/job/reassign_job', method: 'PATCH', body: { jobIds: [120, 162], assignedId: 8 } },
    ]);
    expect(outcomes.map((outcome) => [outcome.job.id, outcome.saved?.syncStatus, outcome.error])).toEqual([
      ['120', 'synced', undefined], ['162', 'synced', undefined],
    ]);
    for (const id of ['120', '162']) {
      expect(await jobsRepo.getById(id)).toMatchObject({ assignedTo: lead, assigneeName: 'Lead', dirty: false });
    }
    expect(selectJobById(store.getState(), '175')?.assigneeName).toBeUndefined();
  });

  it('queues the selection offline and sends it as one request once back online', async () => {
    online(false);
    const outcomes = await store.dispatch(assignJobsLocalFirst({
      jobs: jobs('120', '162', '175'), assignedTo: lead, actor: manager,
    })).unwrap();
    expect(outcomes.every((outcome) => outcome.saved?.syncStatus === 'pending')).toBe(true);
    expect(reassignRequests()).toHaveLength(0);

    online(true);
    await store.dispatch(syncPendingJobs());
    expect(reassignRequests().map((request) => request.body)).toEqual([{ jobIds: [120, 162, 175], assignedId: 8 }]);
    expect((await jobsRepo.getById('175'))?.syncStatus).toBe('synced');
  });

  it('keeps the local assignment when the response does not list the jobs', async () => {
    reassignReply = () => Response.json({ message: 'Jobs reassigned' });
    await store.dispatch(assignJobsLocalFirst({ jobs: jobs('120', '162'), assignedTo: lead, actor: manager })).unwrap();
    for (const id of ['120', '162']) {
      expect(await jobsRepo.getById(id)).toMatchObject({ assignedTo: lead, syncStatus: 'synced', dirty: false });
    }
  });

  it('marks every job of the request failed when the server refuses it', async () => {
    reassignReply = () => Response.json({ message: 'Assignee is inactive.' }, { status: 400 });
    const outcomes = await store.dispatch(assignJobsLocalFirst({
      jobs: jobs('120', '162'), assignedTo: lead, actor: manager,
    })).unwrap();
    expect(reassignRequests()).toHaveLength(1);
    expect(outcomes.map((outcome) => outcome.error)).toEqual(['Assignee is inactive.', 'Assignee is inactive.']);
    expect((await jobsRepo.getById('162'))?.syncStatus).toBe('failed');
  });
});

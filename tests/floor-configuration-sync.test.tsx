import { configureStore } from '@reduxjs/toolkit';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseApi } from '@/api/baseApi';
import { surveyorApi } from '@/api/surveyorApi';
import { db } from '@/data/db/schema';
import { authRepo } from '@/data/repos/authRepo';
import { backendSurveyRepo } from '@/data/repos/backendSurveyRepo';
import { jobsRepo } from '@/data/repos/jobsRepo';
import { setSimulatedOffline } from '@/dev/devNetwork';
import authReducer, { authHydrated } from '@/features/auth/authSlice';
import { BackendRunbookPage } from '@/features/survey/runbook/BackendRunbookPage';
import type { BackendSurvey } from '@/types/backendSurvey';
import type { Job } from '@/types/domain';

const session = { userId: '7', name: 'Surveyor', role: 'Surveyor' as const, accessToken: 'test-token' };
const job: Job = {
  id: '6', jobRef: 'MDU-000006', siteName: 'Test Site', address: 'Test address',
  status: 'in_progress', createdBy: { userId: '7', role: 'Surveyor' },
  siteDetails: { notes: '' }, assignmentHistory: [], attempt: 0,
  updatedAt: '2026-01-01T00:00:00Z', dirty: false, syncStatus: 'synced',
};
const survey: BackendSurvey = {
  jobId: 6, jobRef: job.jobRef!, sessionId: 'session-1', status: 'InProgress',
  sections: [{
    id: 4, code: 'INTERNAL_NETWORK', title: 'Internal Network', sortOrder: 1,
    repeatPerFloor: true, isCompleted: false, items: [],
  }],
};
const configuration = { jobid: 6, basementLevels: 2, floorsAboveGround: 3 };
const stores: ReturnType<typeof makeStore>[] = [];
let site: Record<string, unknown>;
let floorPuts: Record<string, unknown>[];
let failure: number;

function makeStore() {
  const store = configureStore({
    reducer: { auth: authReducer, [baseApi.reducerPath]: baseApi.reducer, [surveyorApi.reducerPath]: surveyorApi.reducer },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(baseApi.middleware, surveyorApi.middleware),
  });
  store.dispatch(authHydrated(session));
  stores.push(store);
  return store;
}

function mount() {
  const store = makeStore();
  return render(<Provider store={store}>
    <MemoryRouter initialEntries={['/survey/jobs/MDU-000006/runbook']}>
      <Routes><Route path="/survey/jobs/:jobRef/runbook" element={<BackendRunbookPage />} /></Routes>
    </MemoryRouter>
  </Provider>);
}

/** Finds a survey step in the steps list (the Figma stepper). */
async function findStep(name: string | RegExp) {
  return within(await screen.findByRole('navigation', { name: 'Survey steps' })).findByRole('button', { name });
}

async function openStep(name: string | RegExp) {
  fireEvent.click(await findStep(name));
}

async function openFloors() {
  const card = await findStep(/Internal Network/);
  fireEvent.click(card);
  fireEvent.click(screen.getByRole('button', { name: /Configure floors/ }));
  return within(screen.getByRole('dialog', { name: 'Configure floors' }));
}

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await authRepo.set(session);
  await jobsRepo.upsert(job);
  site = { contactName: 'Keep contact', surveyProgress: 37, buildingName: 'Keep building', eupCount: 19 };
  floorPuts = [];
  failure = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/site-information')) {
      if (init?.method !== 'PUT') return Response.json(site);
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      if ('basementLevels' in body) {
        floorPuts.push(body);
        if (failure) return Response.json({ message: 'Floor save unavailable' }, { status: failure });
      }
      site = body;
      return Response.json(site);
    }
    return Response.json(survey);
  }));
});

afterEach(() => {
  for (const store of stores.splice(0)) {
    store.dispatch(surveyorApi.util.resetApiState());
    store.dispatch(baseApi.util.resetApiState());
  }
  setSimulatedOffline(false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('durable floor configuration sync', () => {
  it('does not enqueue or PUT a floor configuration on Cancel', async () => {
    mount();
    const dialog = await openFloors();
    fireEvent.click(dialog.getByRole('button', { name: 'Increase Basements' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect((await backendSurveyRepo.get('7', job.jobRef!))?.pendingFloorConfiguration).toBeUndefined();
    expect(floorPuts).toEqual([]);
  });

  it('restores an offline Save floors after reload and sends integer Levels excluding GF on reconnect', async () => {
    const first = mount();
    const dialog = await openFloors();
    act(() => setSimulatedOffline(true));
    for (let i = 0; i < 2; i++) fireEvent.click(dialog.getByRole('button', { name: 'Increase Basements' }));
    for (let i = 0; i < 3; i++) fireEvent.click(dialog.getByRole('button', { name: 'Increase Levels' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save floors' }));
    await waitFor(async () => {
      expect((await backendSurveyRepo.get('7', job.jobRef!))?.pendingFloorConfiguration?.request).toEqual(configuration);
    });
    expect(floorPuts).toEqual([]);
    first.unmount();
    mount();
    await openStep(/Internal Network/);
    expect(await screen.findByRole('tab', { name: /^L3/ })).toBeTruthy();
    act(() => setSimulatedOffline(false));
    await waitFor(async () => {
      expect(floorPuts).toHaveLength(1);
      expect((await backendSurveyRepo.get('7', job.jobRef!))?.pendingFloorConfiguration).toBeUndefined();
    });
    expect(floorPuts[0]).toMatchObject({ ...configuration, contactName: 'Keep contact', eupCount: 19 });
    expect((await backendSurveyRepo.get('7', job.jobRef!))?.localUnitDraft?.floors).toHaveLength(6);
  });

  it('keeps failed saves and zero counts durable and supports manual Retry', async () => {
    failure = 422;
    const first = mount();
    const dialog = await openFloors();
    fireEvent.click(dialog.getByRole('button', { name: 'Decrease Ground floor' }));
    // The initial empty configuration cannot be saved, so retain GF: both API counts are still zero.
    fireEvent.click(dialog.getByRole('button', { name: 'Increase Ground floor' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save floors' }));
    await screen.findByText(/Answers remain saved locally but could not sync/);
    expect((await backendSurveyRepo.get('7', job.jobRef!))?.pendingFloorConfiguration?.request)
      .toEqual({ jobid: 6, basementLevels: 0, floorsAboveGround: 0 });
    expect((await backendSurveyRepo.get('7', job.jobRef!))?.pendingFloorConfiguration?.failure?.status).toBe(422);
    first.unmount();
    mount();
    await screen.findByText(/Answers remain saved locally but could not sync/);
    expect(floorPuts).toHaveLength(1);
    failure = 0;
    fireEvent.click(screen.getByRole('button', { name: /^Retry$/ }));
    await waitFor(async () => {
      expect((await backendSurveyRepo.get('7', job.jobRef!))?.pendingFloorConfiguration).toBeUndefined();
    });
    expect(floorPuts).toHaveLength(2);
    expect((await backendSurveyRepo.get('7', job.jobRef!))?.localUnitDraft?.floors).toHaveLength(1);
  });

  it('retains the latest revision through refresh and an older in-flight acknowledgment', async () => {
    await backendSurveyRepo.receive('7', job.jobRef!, survey);
    const draft = { sessionId: survey.sessionId, sectionId: 4, units: [], floors: [] };
    await backendSurveyRepo.saveLocalUnits('7', job.jobRef!, draft, { revision: 'old', request: configuration });
    await backendSurveyRepo.saveLocalUnits('7', job.jobRef!, draft, {
      revision: 'new', request: { ...configuration, floorsAboveGround: 4 },
    });
    await backendSurveyRepo.receive('7', job.jobRef!, { ...survey, sessionId: 'new-session' });
    const record = await backendSurveyRepo.acknowledgeFloorConfiguration('7', job.jobRef!, 'old');
    expect(record.pendingFloorConfiguration?.revision).toBe('new');
    expect(record.localUnitDraft).toEqual(draft);
  });

  it('sends a newer configuration saved while the previous PUT is in flight', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const originalFetch = globalThis.fetch;
    let intercepted = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (!intercepted && url.endsWith('/site-information') && init?.method === 'PUT' &&
          String(init.body).includes('basementLevels')) {
        intercepted = true;
        await gate;
      }
      return originalFetch(url, init);
    }));
    try {
      mount();
      const first = await openFloors();
      fireEvent.click(first.getByRole('button', { name: 'Increase Levels' }));
      fireEvent.click(first.getByRole('button', { name: 'Save floors' }));
      await waitFor(() => expect(intercepted).toBe(true));
      fireEvent.click(screen.getByRole('button', { name: /Configure floors/ }));
      const second = within(screen.getByRole('dialog', { name: 'Configure floors' }));
      fireEvent.click(second.getByRole('button', { name: 'Increase Levels' }));
      fireEvent.click(second.getByRole('button', { name: 'Save floors' }));
      await waitFor(async () => {
        expect((await backendSurveyRepo.get('7', job.jobRef!))?.pendingFloorConfiguration?.request.floorsAboveGround).toBe(2);
      });
      release();
      await waitFor(async () => {
        expect(floorPuts.map((put) => put.floorsAboveGround)).toEqual([1, 2]);
        expect((await backendSurveyRepo.get('7', job.jobRef!))?.pendingFloorConfiguration).toBeUndefined();
      });
    } finally {
      release();
    }
  });

  it('serializes progress, floor and site form updates without overwriting fields from stale snapshots', async () => {
    const store = makeStore();
    await Promise.all([
      store.dispatch(surveyorApi.endpoints.saveSurveyProgress.initiate({ jobRef: job.jobRef!, percent: 84 })).unwrap(),
      store.dispatch(surveyorApi.endpoints.saveFloorConfiguration.initiate({
        jobRef: job.jobRef!, userId: '7', configuration,
      })).unwrap(),
      store.dispatch(surveyorApi.endpoints.saveSiteInfo.initiate({
        jobRef: job.jobRef!, baseRev: 0, clientRequestId: 'site-form-save',
        siteInfo: {
          stakeholder: { role: { value: 'Manager' }, name: { value: 'New contact' }, phone: { value: '' }, email: { value: '' } },
          access: { parking: 'Yes', accessWindow: '', entryInstructions: { value: '' }, accessRequirements: '' },
          building: { name: 'Updated building', type: 'Vertical', ground: 'Brown field' },
          surveyProgress: 1,
        },
      })).unwrap(),
    ]);
    expect(site).toMatchObject({
      ...configuration, surveyProgress: 84, contactName: 'New contact', buildingName: 'Updated building', eupCount: 19,
    });
  });

  it('never sends a destructive PUT when the preserving GET fails', async () => {
    const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(Response.json({ message: 'Unavailable' }, { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    const store = makeStore();
    const response = await store.dispatch(surveyorApi.endpoints.saveFloorConfiguration.initiate({
      jobRef: job.jobRef!, userId: '7', configuration,
    }));
    expect(response.error).toMatchObject({ status: 503 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1]?.method).toBe('GET');
  });

  it('uses the numeric job ID for both the preserving GET and PUT', async () => {
    const fetch = vi.mocked(globalThis.fetch);
    const store = makeStore();
    await store.dispatch(surveyorApi.endpoints.saveFloorConfiguration.initiate({
      jobRef: job.jobRef!, userId: '7', configuration,
    })).unwrap();
    const requests = fetch.mock.calls.filter(([url]) => String(url).endsWith('/site-information'));
    expect(requests.map(([url, init]) => [String(url), init?.method ?? 'GET'])).toEqual([
      ['/api/jobs/6/site-information', 'GET'],
      ['/api/jobs/6/site-information', 'PUT'],
    ]);
  });

  it.each([
    { ...configuration, jobid: 0 },
    { ...configuration, jobid: 6.5 },
    { ...configuration, basementLevels: -1 },
    { ...configuration, basementLevels: 1.5 },
    { ...configuration, floorsAboveGround: -1 },
    { ...configuration, floorsAboveGround: 2.5 },
  ])('rejects invalid IDs or floor counts without making a request: %o', async (invalid) => {
    const fetch = vi.mocked(globalThis.fetch);
    const store = makeStore();
    const response = await store.dispatch(surveyorApi.endpoints.saveFloorConfiguration.initiate({
      jobRef: job.jobRef!, userId: '7', configuration: invalid,
    }));
    expect(response.error).toMatchObject({ status: 422 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects a floor configuration whose numeric job ID belongs to another job', async () => {
    const fetch = vi.mocked(globalThis.fetch);
    const store = makeStore();
    const response = await store.dispatch(surveyorApi.endpoints.saveFloorConfiguration.initiate({
      jobRef: job.jobRef!, userId: '7', configuration: { ...configuration, jobid: 99 },
    }));
    expect(response.error).toMatchObject({ status: 422 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not apply an obsolete failure to a newer floor revision', async () => {
    await backendSurveyRepo.receive('7', job.jobRef!, survey);
    const draft = { sessionId: survey.sessionId, sectionId: 4, units: [], floors: [] };
    await backendSurveyRepo.saveLocalUnits('7', job.jobRef!, draft, { revision: 'new', request: configuration });
    await backendSurveyRepo.failFloorConfiguration('7', job.jobRef!, 'old', { status: 422, message: 'Old failure' });
    expect((await backendSurveyRepo.get('7', job.jobRef!))?.pendingFloorConfiguration)
      .toEqual({ revision: 'new', request: configuration });
  });

  it('still shows a transient sync failure after an offline reload', async () => {
    failure = 503;
    const first = mount();
    const dialog = await openFloors();
    fireEvent.click(dialog.getByRole('button', { name: 'Increase Levels' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save floors' }));
    await screen.findByText(/Answers remain saved locally but could not sync/);
    act(() => setSimulatedOffline(true));
    first.unmount();
    mount();
    expect((await backendSurveyRepo.get('7', job.jobRef!))?.pendingFloorConfiguration).toMatchObject({
      request: { floorsAboveGround: 1 }, failure: { status: 503, message: 'Floor save unavailable' },
    });
    expect(await screen.findByText(/Answers remain saved locally but could not sync/)).toBeTruthy();
    expect(floorPuts).toHaveLength(1);
    failure = 0;
    act(() => setSimulatedOffline(false));
    await waitFor(async () => {
      expect(floorPuts).toHaveLength(2);
      expect((await backendSurveyRepo.get('7', job.jobRef!))?.pendingFloorConfiguration).toBeUndefined();
    });
  });

  it('resumes automatic retries of a persisted transient failure after an online reload', async () => {
    failure = 503;
    const first = mount();
    const dialog = await openFloors();
    fireEvent.click(dialog.getByRole('button', { name: 'Increase Levels' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save floors' }));
    await screen.findByText(/Answers remain saved locally but could not sync/);
    first.unmount();
    failure = 0;
    mount();
    await screen.findByText(/Answers remain saved locally but could not sync/);
    await waitFor(async () => {
      expect(floorPuts).toHaveLength(2);
      expect((await backendSurveyRepo.get('7', job.jobRef!))?.pendingFloorConfiguration).toBeUndefined();
    }, { timeout: 3500 });
  });

  it('automatically retries a transient floor save failure while keeping the local draft', async () => {
    failure = 503;
    mount();
    const dialog = await openFloors();
    fireEvent.click(dialog.getByRole('button', { name: 'Increase Levels' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save floors' }));
    await screen.findByText(/Answers remain saved locally but could not sync/);
    expect((await backendSurveyRepo.get('7', job.jobRef!))?.localUnitDraft?.floors).toHaveLength(2);
    failure = 0;
    await waitFor(async () => {
      expect(floorPuts).toHaveLength(2);
      expect((await backendSurveyRepo.get('7', job.jobRef!))?.pendingFloorConfiguration).toBeUndefined();
    }, { timeout: 3500 });
  });
});

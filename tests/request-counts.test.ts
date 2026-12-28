// Measures how many requests each user flow sends, against the fake backend (see fake-backend.ts).
// `npm test -- request-counts` prints the table. The numbers are what the app's fetch calls produced, counted by
// src/api/requestLog.ts and cross-checked against the backend's own tally.

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/data/db/schema';
import { authRepo } from '@/data/repos/authRepo';
import { baseApi } from '@/api/baseApi';
import { clearRequestCache } from '@/api/requestCache';
import { requestLog, installRequestLog } from '@/api/requestLog';
import { fromSiteInformationDto, surveyorApi } from '@/api/surveyorApi';
import { JOB_STATES_KEY, prefetchOfflineData, READY_KEY } from '@/features/survey/sync/offlineData';
import { kickSync } from '@/features/survey/sync/outboxClient';
import { markJobListRendered } from '@/features/survey/sync/jobListSignal';
import { metaRepo } from '@/data/repos/metaRepo';
import { store } from '@/store';
import { createFakeBackend, json, type FakeBackend } from './fake-backend';

// vitest buffers console output for passing files; write straight to stdout so the table always shows.
const print = (text: string) => (globalThis as unknown as { process: { stdout: { write(text: string): void } } }).process.stdout.write(text);

let backend: FakeBackend;
const report: { flow: string; total: number; detail: string }[] = [];

// Measured with this same harness on the unmodified code (before step 1).
const BEFORE: Record<string, number> = {
  'Download: cold (first sign-in)': 66,
  'Download: 2nd trigger (tab focus / reconnect / layout switch)': 66,
  'Download: 3rd trigger': 66,
  'Download: cold, no failures': 68,
  'Download: 2nd trigger, no failures': 0,
  'Runbook open: survey load only': 3,
  'Runbook open: progress save that follows': 3,
  'Job Overview open (job + site-info queries)': 3,
  'Contacts & Access save (page queries mounted)': 6,
  'Map: pin moved (page query mounted)': 5,
  'Runbook re-open: same progress': 3,
};

async function reset(options: Parameters<typeof createFakeBackend>[0] = {}) {
  await Promise.all(db.tables.map((table) => table.clear()));
  clearRequestCache(); // what a fresh sign-in starts with
  store.dispatch(baseApi.util.resetApiState());
  store.dispatch(surveyorApi.util.resetApiState());
  await authRepo.set({
    userId: 'u1', name: 'Sam', role: 'Surveyor', accessToken: 'opaque-token', refreshToken: 'refresh',
    expiry: new Date(Date.now() + 3_600_000).toISOString(),
  });
  backend = createFakeBackend(options);
  backend.stub();
  installRequestLog({ force: true });
  requestLog.reset();
}

/** Runs `work`, then records the requests it caused. */
async function measure(flow: string, work: () => Promise<unknown>) {
  requestLog.reset();
  backend.resetSeen();
  await work();
  const rows = requestLog.summary();
  const total = requestLog.entries().length;
  // Cross-check: what the app logged is what reached the (fake) server.
  expect(total).toBe(backend.seen.length);
  report.push({ flow, total, detail: rows.map((row) => `${row.count}× ${row.request}${row.failed ? ` (${row.failed} failed)` : ''}`).join('; ') });
  return { total, rows, count: (request: string) => rows.find((row) => row.request === request)?.count ?? 0 };
}

beforeEach(async () => {
  vi.useRealTimers();
});

afterAll(() => {
  const lines = report.map((row) => `| ${row.flow} | ${BEFORE[row.flow] ?? '-'} | ${row.total} | ${row.detail} |`);
  print(`\n\nREQUEST COUNTS\n| Flow | Before | Now | Breakdown |\n|---|---|---|---|\n${lines.join('\n')}\n\n`);
});

const NOW = (extra = {}) => ({ listWaitMs: 0, ...extra });

describe('background download (13 started jobs + 1 not started; jobs 103 and 107 answer survey-start with 422)', () => {
  it('cold download, then repeated triggers', async () => {
    await reset({ startFails: [103, 107] });
    const cold = await measure('Download: cold (first sign-in)', () => prefetchOfflineData(NOW()));
    const again = await measure('Download: 2nd trigger (tab focus / reconnect / layout switch)', () => prefetchOfflineData(NOW()));
    const third = await measure('Download: 3rd trigger', () => prefetchOfflineData(NOW()));

    // The template is fetched once per job, not twice.
    expect(cold.count('GET /api/jobs/{id}/questionnaire')).toBe(14);
    expect(cold.count('GET /api/jobs/{id}/site-information')).toBe(14);
    expect(cold.count('POST /api/jobs/{id}/survey-start')).toBe(13);
    expect(cold.total).toBe(53);
    // Two refused jobs no longer make every later trigger repeat the whole download.
    expect(again.total).toBe(0);
    expect(third.total).toBe(0);
  }, 60_000);

  it('repeated triggers when nothing fails', async () => {
    await reset({ startFails: [] });
    await measure('Download: cold, no failures', () => prefetchOfflineData(NOW()));
    const again = await measure('Download: 2nd trigger, no failures', () => prefetchOfflineData(NOW()));
    expect(again.total).toBe(0);
  }, 60_000);

  it('reads an existing session instead of POSTing survey-start, and remembers why a job was refused', async () => {
    await reset({ startFails: [103, 107] });
    await prefetchOfflineData(NOW());
    const refused = await metaRepo.get<Record<string, { outcome: string; status?: number; message?: string }>>(JOB_STATES_KEY('u1'));
    expect(refused?.['103']).toMatchObject({ outcome: 'unavailable', status: 422 });
    expect(refused?.['103'].message).toContain('Validation failed');
    expect((await metaRepo.get<{ problems?: unknown[] }>(READY_KEY))?.problems).toHaveLength(2);

    // Everything is due again (forced). Jobs the device holds a session for are read, never started again.
    backend.state.startFails.clear();
    const forced = await measure('Download: forced refresh, device already has the sessions', () => prefetchOfflineData(NOW({ force: true })));
    expect(forced.count('POST /api/jobs/{id}/survey-start')).toBe(2); // only the two jobs that never had a session
    expect(forced.count('GET /api/jobs/{id}/survey-sessions/{id}/responses')).toBe(13);
    expect(forced.count('GET /api/jobs/{id}/questionnaire')).toBe(0); // template still fresh
  }, 60_000);

  it('retries a refused job only when the job changes or after six hours', async () => {
    await reset({ startFails: [103, 107] });
    await prefetchOfflineData(NOW());
    backend.state.startFails.clear();
    const start = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      // 11 minutes on: downloaded jobs are due again. Job 103 changed on the server; 107 did not.
      vi.setSystemTime(start + 11 * 60_000);
      backend.jobs.find((entry) => entry.id === 103)!.scheduledDate = '2026-12-30';
      const later = await measure('Download: 11 min later, one refused job changed', () => prefetchOfflineData(NOW()));
      expect(later.count('POST /api/jobs/{id}/survey-start')).toBe(1);

      // Six hours on: the other refused job is tried again as well.
      vi.setSystemTime(start + 7 * 60 * 60_000);
      await authRepo.set({ ...(await authRepo.get())!, expiry: new Date(start + 9 * 60 * 60_000).toISOString() });
      const much = await measure('Download: 7 h later', () => prefetchOfflineData(NOW()));
      expect(much.count('POST /api/jobs/{id}/survey-start')).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  }, 60_000);

  it('never blocks the user opening a survey the background download was refused', async () => {
    await reset({ startFails: [103] });
    await prefetchOfflineData(NOW());
    backend.resetSeen();
    // The surveyor taps Continue: the start must be sent even though the background state says "unavailable".
    backend.state.startFails.clear();
    const opened = await store.dispatch(surveyorApi.endpoints.getBackendSurvey.initiate({ jobRef: 'MDU-103', userId: 'u1' }, { forceRefetch: true }));
    expect(opened.data?.sessionId).toBe('9103');
    expect(backend.count('POST', /survey-start$/)).toBe(1);
  }, 60_000);

  it('clears cached answers and download state on sign-out', async () => {
    await reset({ startFails: [] });
    await prefetchOfflineData(NOW());
    expect(await metaRepo.get(READY_KEY)).toBeDefined();
    const session = (await authRepo.get())!;
    await authRepo.replaceIfCurrent(session, null);
    expect(await metaRepo.get(READY_KEY)).toBeUndefined();
    expect(await metaRepo.get(JOB_STATES_KEY('u1'))).toBeUndefined();
    // A new sign-in downloads again, and the template is fetched again (the stored copy was dropped).
    await authRepo.set({ ...session, accessToken: 'second-token' });
    const next = await measure('Download: after sign-out and sign-in', () => prefetchOfflineData(NOW()));
    expect(next.count('GET /api/jobs/{id}/questionnaire')).toBe(14);
  }, 60_000);

  it('waits for My Jobs to draw its list, but not forever', async () => {
    await reset({ startFails: [] });
    window.history.pushState({}, '', '/survey');
    const started = prefetchOfflineData({ listWaitMs: 5_000 });
    await new Promise<void>((resolve) => { setTimeout(resolve, 200); });
    expect(backend.seen).toHaveLength(0); // list not drawn yet: nothing sent
    markJobListRendered();
    await started;
    expect(backend.seen.length).toBeGreaterThan(0);

    await reset({ startFails: [] });
    window.history.pushState({}, '', '/survey');
    const t0 = Date.now();
    await prefetchOfflineData({ listWaitMs: 300 }); // the list never signals: starts after the limit
    expect(Date.now() - t0).toBeGreaterThanOrEqual(280);
    expect(backend.seen.length).toBeGreaterThan(0);
    window.history.pushState({}, '', '/');
  }, 60_000);
});

describe('single-job flows (after a download)', () => {
  const settle = () => new Promise<void>((resolve) => { setTimeout(resolve, 150); });
  const job = (ref = 'MDU-102') => store.dispatch(surveyorApi.endpoints.getSurveyorJob.initiate(ref, { forceRefetch: true }));
  const info = (ref = 'MDU-102') => store.dispatch(surveyorApi.endpoints.getSiteInfo.initiate(ref, { forceRefetch: true }));

  it('runbook open, with the progress save it triggers', async () => {
    await reset({ startFails: [] });
    await prefetchOfflineData(NOW());
    const open = () => store.dispatch(surveyorApi.endpoints.getBackendSurvey.initiate({ jobRef: 'MDU-102', userId: 'u1' }, { forceRefetch: true }));
    const subscription = open();
    await measure('Runbook open: survey load only', async () => { await subscription; });
    subscription.unsubscribe();
    // The runbook then reports its completion percentage (every open, even when unchanged).
    await measure('Runbook open: progress save that follows', async () => {
      await store.dispatch(surveyorApi.endpoints.saveSurveyProgress.initiate({ jobRef: 'MDU-102', percent: 25 }));
      await settle();
    });
  }, 60_000);

  it('job overview, contacts save, pin move', async () => {
    await reset({ startFails: [] });
    await prefetchOfflineData(NOW());

    // Job Overview mounts both queries.
    const subscriptions: { unsubscribe(): void }[] = [];
    await measure('Job Overview open (job + site-info queries)', async () => {
      subscriptions.push(job(), info());
      await Promise.all(subscriptions as unknown as Promise<unknown>[]);
      await settle();
    });

    // Contacts & Access page: both queries stay mounted while the form saves (a save refetches them).
    await measure('Contacts & Access save (page queries mounted)', async () => {
      await store.dispatch(surveyorApi.endpoints.saveSiteInfo.initiate({
        jobRef: 'MDU-102', clientRequestId: 'c1', baseRev: 0,
        siteInfo: { ...fromSiteInformationDto({ contactName: 'New Name' }) },
      }));
      await settle();
    });
    subscriptions.forEach((subscription) => subscription.unsubscribe());

    // Map page: only the job query is mounted.
    const mapJob = job();
    await mapJob;
    await measure('Map: pin moved (page query mounted)', async () => {
      await store.dispatch(surveyorApi.endpoints.saveSiteLocation.initiate({ jobRef: 'MDU-102', latitude: -37.8, longitude: 144.9 }));
      await settle();
    });
    mapJob.unsubscribe();
  }, 60_000);
});

describe('site information and progress (step 3)', () => {
  const settle = () => new Promise<void>((resolve) => { setTimeout(resolve, 150); });
  const saveContact = (name: string, id = 'c') => store.dispatch(surveyorApi.endpoints.saveSiteInfo.initiate({
    jobRef: 'MDU-102', clientRequestId: id, baseRev: 0, siteInfo: { ...fromSiteInformationDto({ contactName: name }) },
  }));
  const putsOf = () => backend.seen.filter((entry) => entry.method === 'PUT');

  it('sends a progress percentage once, not on every runbook open', async () => {
    await reset({ startFails: [] });
    await prefetchOfflineData(NOW());
    const save = (percent: number) => store.dispatch(surveyorApi.endpoints.saveSurveyProgress.initiate({ jobRef: 'MDU-102', percent })).then(settle);
    await measure('Runbook open: first progress save', () => save(25));
    const again = await measure('Runbook re-open: same progress', () => save(25));
    expect(again.total).toBe(0);
    const changed = await measure('Runbook: progress changed', () => save(50));
    expect(changed.count('PUT /api/jobs/{id}/site-information')).toBe(1);
    // Back to a value the server saw earlier, but 50 is what it holds now: must be sent.
    const back = await measure('Runbook: progress back to 25', () => save(25));
    expect(back.count('PUT /api/jobs/{id}/site-information')).toBe(1);
  }, 60_000);

  it('a progress send that failed is sent again', async () => {
    await reset({ startFails: [] });
    await prefetchOfflineData(NOW());
    backend.state.putReply = () => json({ message: 'boom' }, 503);
    await store.dispatch(surveyorApi.endpoints.saveSurveyProgress.initiate({ jobRef: 'MDU-102', percent: 25 }));
    await settle();
    backend.state.putReply = undefined;
    backend.resetSeen();
    await store.dispatch(surveyorApi.endpoints.saveSurveyProgress.initiate({ jobRef: 'MDU-102', percent: 25 }));
    await kickSync('MDU-102');
    await settle();
    expect(putsOf().length).toBe(1);
  }, 60_000);

  it('the read before a PUT is fresh, even right after a display read', async () => {
    await reset({ startFails: [] });
    await prefetchOfflineData(NOW());
    const display = store.dispatch(surveyorApi.endpoints.getSiteInfo.initiate('MDU-102', { forceRefetch: true }));
    await display;
    display.unsubscribe();
    backend.state.siteInfo.set(102, { contactName: 'Changed by someone else', parkingAvailable: false });
    backend.resetSeen();
    await store.dispatch(surveyorApi.endpoints.saveSiteInfo.initiate({
      jobRef: 'MDU-102', clientRequestId: 'x', baseRev: 0, siteInfo: { ...fromSiteInformationDto({ buildingName: 'New building' }) },
    }));
    await settle();
    const body = JSON.parse(putsOf()[0].body ?? '{}') as Record<string, unknown>;
    expect(body.parkingAvailable).toBe(false); // someone else's change was read, not a 5-second-old copy
    expect(body.buildingName).toBe('New building');
  }, 60_000);

  it('uses the PUT reply only when it is the full record', async () => {
    await reset({ startFails: [] });
    await prefetchOfflineData(NOW());
    const readsAfterSave = async (reply: typeof backend.state.putReply) => {
      backend.state.putReply = reply;
      backend.resetSeen();
      await saveContact(`Name ${Math.random()}`);
      await settle();
      return backend.count('GET', /site-information$/);
    };
    const full = await readsAfterSave(undefined);
    const empty = await readsAfterSave(() => json({}));
    const partial = await readsAfterSave((id) => json({ jobId: id }));
    const stale = await readsAfterSave((id, merged) => json({ ...merged, jobId: id, contactName: 'stale' }));
    print(`\nsite-information GETs per save: full reply ${full}, empty ${empty}, partial ${partial}, stale ${stale}\n`);
    expect(empty).toBeGreaterThan(full);
    expect(partial).toBeGreaterThan(full);
    expect(stale).toBeGreaterThan(full);
  }, 60_000);

  it('a pin move is verified from the PUT reply when it is the full record, and read back when it is not', async () => {
    await reset({ startFails: [] });
    await prefetchOfflineData(NOW());
    const move = async (reply: typeof backend.state.putReply) => {
      backend.state.putReply = reply;
      backend.resetSeen();
      const result = await store.dispatch(surveyorApi.endpoints.saveSiteLocation.initiate({ jobRef: 'MDU-102', latitude: -37.8, longitude: 144.9 }));
      await settle();
      return { result, gets: backend.count('GET', /site-information$/) };
    };
    const full = await move(undefined);
    const ignoring = await move((id, merged) => {
      const kept = { ...merged, latitude: 0, longitude: 0 }; // a server that ignores the new coordinates
      backend.state.siteInfo.set(id, kept);
      return json({ jobId: id, ...kept });
    });
    expect('error' in full.result).toBe(false);
    expect('error' in ignoring.result).toBe(true); // a server that does not store the pin is still caught
  }, 60_000);
});

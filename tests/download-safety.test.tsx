// Safety checks around the background download:
//  - a surveyor can retry a "Partly ready" job at once, without a full re-download
//  - a stored session that is closed, reassigned or submitted elsewhere fails safely and keeps unsent local edits
//  - switching to another user without signing out drops the first user's caches and download state

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { baseApi } from '@/api/baseApi';
import { clearRequestCache } from '@/api/requestCache';
import { installRequestLog, requestLog } from '@/api/requestLog';
import { surveyorApi } from '@/api/surveyorApi';
import { db } from '@/data/db/schema';
import { authRepo } from '@/data/repos/authRepo';
import { backendSurveyRepo } from '@/data/repos/backendSurveyRepo';
import { metaRepo } from '@/data/repos/metaRepo';
import { JOB_STATES_KEY, prefetchOfflineData, READY_KEY, type OfflineReadiness } from '@/features/survey/sync/offlineData';
import { SyncSheet } from '@/features/survey/sync/SyncSheet';
import type { SyncStatus } from '@/features/survey/sync/useSyncStatus';
import { store } from '@/store';
import { createFakeBackend, json, type FakeBackend } from './fake-backend';

let backend: FakeBackend;
const NOW = (extra = {}) => ({ listWaitMs: 0, ...extra });
const session = (userId: string) => ({
  userId, name: userId, role: 'Surveyor' as const, accessToken: 'opaque-token', refreshToken: 'refresh',
  expiry: new Date(Date.now() + 3_600_000).toISOString(),
});
type States = Record<string, { outcome: string; status?: number; message?: string }>;

async function reset(options: Parameters<typeof createFakeBackend>[0] = {}) {
  vi.useRealTimers();
  await Promise.all(db.tables.map((table) => table.clear()));
  clearRequestCache();
  store.dispatch(baseApi.util.resetApiState());
  store.dispatch(surveyorApi.util.resetApiState());
  await authRepo.set(session('u1'));
  backend = createFakeBackend(options);
  backend.stub();
  installRequestLog({ force: true });
  requestLog.reset();
}

beforeEach(() => { requestLog.reset(); });

describe('manual "Retry download"', () => {
  it('retries only the jobs that failed, now, and ignores the six-hour wait', async () => {
    await reset({ startFails: [103, 107] });
    await prefetchOfflineData(NOW());
    expect((await metaRepo.get<OfflineReadiness>(READY_KEY))?.incomplete).toHaveLength(2);

    backend.state.startFails.clear(); // the server will accept them now
    backend.resetSeen();
    await prefetchOfflineData(NOW()); // an ordinary trigger: not due yet, so nothing is sent
    expect(backend.seen).toHaveLength(0);

    await prefetchOfflineData(NOW({ retryFailed: true }));
    const posts = backend.seen.filter((entry) => entry.method === 'POST').map((entry) => entry.path);
    expect(posts.sort()).toEqual(['/api/jobs/103/survey-start', '/api/jobs/107/survey-start']);
    // The 12 jobs that were fine are not downloaded again.
    expect(backend.seen.filter((entry) => /\/(survey-sessions|site-information)/.test(entry.path)).length).toBeLessThanOrEqual(4);
    expect((await metaRepo.get<OfflineReadiness>(READY_KEY))?.incomplete).toHaveLength(0);
  }, 60_000);

  it('a job that is still refused stays listed, and a later ordinary trigger does not repeat it', async () => {
    await reset({ startFails: [103] });
    await prefetchOfflineData(NOW());
    await prefetchOfflineData(NOW({ retryFailed: true })); // refused again
    expect((await metaRepo.get<OfflineReadiness>(READY_KEY))?.incomplete).toEqual(['MDU-103']);
    backend.resetSeen();
    await prefetchOfflineData(NOW());
    expect(backend.seen).toHaveLength(0);
  }, 60_000);

  it('the Sync details sheet shows the button only when jobs are not downloaded, and it runs the retry', async () => {
    await reset({ startFails: [103] });
    await prefetchOfflineData(NOW());
    const readinessInfo = await metaRepo.get<OfflineReadiness>(READY_KEY);
    const status: SyncStatus = {
      state: 'online', online: true, pending: 0, failed: 0, unsynced: 0, paused: null,
      readiness: 'partial', readinessInfo, records: [],
    };
    const { unmount } = render(<SyncSheet status={status} onClose={() => undefined} />);
    expect(screen.getByText(/Partly ready/)).toBeTruthy();
    backend.state.startFails.clear();
    backend.resetSeen();
    fireEvent.click(screen.getByRole('button', { name: 'Retry download' }));
    await waitFor(() => expect(backend.seen.some((entry) => entry.path === '/api/jobs/103/survey-start')).toBe(true));
    unmount();

    render(<SyncSheet status={{ ...status, readinessInfo: { ...readinessInfo!, incomplete: [], problems: [] } }} onClose={() => undefined} />);
    expect(screen.queryByRole('button', { name: 'Retry download' })).toBeNull();
  }, 60_000);
});

describe('a stored session that is closed, reassigned or submitted elsewhere', () => {
  const answer = { itemId: 11, value: 'typed offline', isFlagged: false, note: '' };
  const cases: [string, () => Response, string][] = [
    ['closed (404)', () => json({ message: 'Session closed' }, 404), 'unavailable'],
    ['already finished (409)', () => json({ message: 'Session already submitted' }, 409), 'unavailable'],
    ['reassigned to someone else (403)', () => json({ message: 'Not your job' }, 403), 'unavailable'],
    ['server error (500)', () => json({ message: 'boom' }, 500), 'retry'],
    ['submitted elsewhere (200, status Submitted)', () => json({ jobStatus: 'Submitted', responses: [] }), 'ok'],
  ];

  it.each(cases)('keeps unsent edits when the session is %s', async (_name, reply, outcome) => {
    await reset({ startFails: [] });
    await prefetchOfflineData(NOW());
    const before = await backendSurveyRepo.get('u1', 'MDU-102');
    expect(before).toBeTruthy();
    const sectionId = before!.survey.sections[0].id;
    await backendSurveyRepo.edit('u1', 'MDU-102', sectionId, answer);

    backend.state.responsesReply = reply;
    backend.resetSeen();
    await prefetchOfflineData(NOW({ force: true }));

    const after = await backendSurveyRepo.get('u1', 'MDU-102');
    expect(after?.pending[`${sectionId}:${answer.itemId}`]).toMatchObject({ value: 'typed offline' });
    expect(after?.survey.sessionId).toBe(before!.survey.sessionId);
    // Nothing the user typed was sent or lost by a read.
    expect(backend.seen.filter((entry) => entry.method !== 'GET' && !/survey-start/.test(entry.path))).toHaveLength(0);
    const states = await metaRepo.get<States>(JOB_STATES_KEY('u1'));
    expect(states?.['102'].outcome).toBe(outcome);
    if (outcome !== 'ok') expect(states?.['102'].message).toBeTruthy();
    // The other jobs are unaffected by this job's refusal only when the reply is per job; here it is for all, so just
    // check that the failure was recorded, not thrown.
  }, 60_000);
});

describe('switching users without signing out', () => {
  it('drops the first user\'s cached answers and download state, and downloads again for the second', async () => {
    await reset({ startFails: [] });
    await prefetchOfflineData(NOW());
    expect((await metaRepo.get<OfflineReadiness>(READY_KEY))?.userId).toBe('u1');
    expect(await metaRepo.get(JOB_STATES_KEY('u1'))).toBeTruthy();

    await authRepo.set(session('u2')); // another person signs in on the same device; no sign-out in between
    expect(await metaRepo.get(READY_KEY)).toBeUndefined();
    expect(await metaRepo.get(JOB_STATES_KEY('u1'))).toBeUndefined();

    backend.resetSeen();
    await prefetchOfflineData(NOW());
    const second = await metaRepo.get<OfflineReadiness>(READY_KEY);
    expect(second?.userId).toBe('u2');
    // u1's cached questionnaire answers were not reused for u2: the questionnaire was requested again for every job.
    expect(backend.seen.filter((entry) => /\/questionnaire$/.test(entry.path)).length).toBe(14);
  }, 60_000);

  it('setting the same user again keeps the caches', async () => {
    await reset({ startFails: [] });
    await prefetchOfflineData(NOW());
    await authRepo.set(session('u1'));
    expect((await metaRepo.get<OfflineReadiness>(READY_KEY))?.userId).toBe('u1');
    backend.resetSeen();
    await prefetchOfflineData(NOW());
    expect(backend.seen).toHaveLength(0);
  }, 60_000);
});

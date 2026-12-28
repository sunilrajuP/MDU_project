// The runbook with the autosave delay switched ON: an edit is saved on the device at once, and the network send waits for
// a pause, unless the surveyor leaves the field, changes step, saves, hides the tab or closes the page.

import { configureStore } from '@reduxjs/toolkit';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseApi } from '@/api/baseApi';
import { surveyorApi } from '@/api/surveyorApi';
import { db } from '@/data/db/schema';
import { authRepo } from '@/data/repos/authRepo';
import { backendSurveyRepo } from '@/data/repos/backendSurveyRepo';
import { jobsRepo } from '@/data/repos/jobsRepo';
import authReducer, { authHydrated } from '@/features/auth/authSlice';
import { BackendRunbookPage } from '@/features/survey/runbook/BackendRunbookPage';
import { setAutosaveDelay } from '@/features/survey/sync/autosave';
import type { BackendSurvey, SurveyCardAnswers } from '@/types/backendSurvey';
import type { Job } from '@/types/domain';

const session = { userId: '7', name: 'Surveyor', role: 'Surveyor' as const, accessToken: 'test-token' };
const job: Job = {
  id: '6', jobRef: 'MDU-000006', siteName: 'Test Site', address: 'Test address',
  status: 'in_progress', createdBy: { userId: '7', role: 'Surveyor' },
  siteDetails: { notes: '' }, assignmentHistory: [], attempt: 0,
  updatedAt: '2026-01-01T00:00:00Z', dirty: false, syncStatus: 'synced',
};

const textItem = (id: number, sectionId: number, prompt: string, sortOrder: number) => ({
  id, sectionId, code: `Q${id}`, prompt, answerType: 'TEXT' as const, isRequired: false, minPhotos: 0, flagOn: null,
  sortOrder, responseValue: null, isAnswered: false, isFlagged: false, note: null,
});
const makeSurvey = (): BackendSurvey => ({
  jobId: 6, jobRef: job.jobRef!, sessionId: 'session-1', status: 'InProgress',
  sections: [
    { id: 1, code: 'WHS', title: 'WHS Check', sortOrder: 1, repeatPerFloor: false, isCompleted: false, items: [textItem(11, 1, 'Site note', 1), { ...textItem(12, 1, 'Other note', 2), isRequired: true }] },
    { id: 2, code: 'FLOOR_PLANS', title: 'Floor Plans', sortOrder: 2, repeatPerFloor: false, isCompleted: false, items: [textItem(21, 2, 'Access note', 1)] },
  ],
});

let data: BackendSurvey;
let puts: SurveyCardAnswers[][];

function makeStore() {
  const store = configureStore({
    reducer: { auth: authReducer, [baseApi.reducerPath]: baseApi.reducer, [surveyorApi.reducerPath]: surveyorApi.reducer },
    middleware: (getDefault) => getDefault().concat(baseApi.middleware, surveyorApi.middleware),
  });
  store.dispatch(authHydrated(session));
  return store;
}

const mount = () => render(
  <Provider store={makeStore()}>
    <MemoryRouter initialEntries={[{ pathname: '/survey/jobs/MDU-000006/runbook', state: { startSurvey: false } }]}>
      <Routes><Route path="/survey/jobs/:jobRef/runbook" element={<BackendRunbookPage />} /></Routes>
    </MemoryRouter>
  </Provider>,
);

async function openSection(title: RegExp) {
  fireEvent.click(await screen.findByRole('button', { name: title, expanded: false }));
  await screen.findByRole('textbox', { name: /^Site note/ });
  // Opening the runbook saves its progress, which also drains the queue once; let that finish before typing.
  await wait(500);
  puts.length = 0;
}

/** Types into a field the way a person does: focus it, then change its value. */
function type(label: RegExp, value: string) {
  const box = screen.getByRole('textbox', { name: label }) as HTMLInputElement;
  act(() => box.focus());
  fireEvent.change(box, { target: { value } });
  return box;
}

const pending = async () => (await backendSurveyRepo.get('7', job.jobRef!))?.pending ?? {};
const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
const LONG = 5000; // far longer than any wait below, so a send inside the test can only come from a flush

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await authRepo.set(session);
  await jobsRepo.upsert(job);
  data = makeSurvey();
  puts = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT' && url.endsWith('/answers')) {
      const body = JSON.parse(String(init.body)) as SurveyCardAnswers[];
      puts.push(body);
      for (const card of body) {
        const section = data.sections.find((entry) => entry.id === card.sectionId)!;
        section.savedAnswers = card.answers.map((answer) => ({ ...answer, value: answer.value ?? '', unitId: answer.unitId ?? undefined })) as typeof section.savedAnswers;
      }
    }
    return Response.json(data);
  }));
});

afterEach(() => {
  setAutosaveDelay(0);
  vi.unstubAllGlobals();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

describe('runbook autosave with the delay on', () => {
  it('saves every keystroke on the device at once, and sends once after a pause', async () => {
    setAutosaveDelay(300);
    mount();
    await openSection(/WHS Check/);
    for (const text of ['S', 'Si', 'Sit', 'Site', 'Site ok']) { type(/^Site note/, text); await wait(20); }
    await waitFor(async () => expect(Object.values(await pending())[0]).toMatchObject({ value: 'Site ok' }));
    expect(puts).toHaveLength(0); // nothing on the network yet
    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 2000 });
    await wait(500);
    expect(puts).toHaveLength(1); // one send for the whole burst
    expect(puts[0][0].answers[0].value).toBe('Site ok');
  });

  it('sends at once when the field loses focus', async () => {
    setAutosaveDelay(LONG);
    mount();
    await openSection(/WHS Check/);
    const box = type(/^Site note/, 'typed');
    await wait(150);
    expect(puts).toHaveLength(0);
    fireEvent.focusOut(box);
    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 1500 });
  });

  it('sends at once when the surveyor moves to another step', async () => {
    setAutosaveDelay(LONG);
    mount();
    await openSection(/WHS Check/);
    type(/^Site note/, 'typed before leaving');
    await wait(150);
    expect(puts).toHaveLength(0);
    const next = await screen.findByRole('button', { name: /Floor Plans/, expanded: false });
    act(() => next.focus()); // moving focus is what a real click does
    fireEvent.click(next);
    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 1500 });
    expect(puts[0][0].answers[0].value).toBe('typed before leaving');
  });

  it('sends when the tab is hidden', async () => {
    setAutosaveDelay(LONG);
    mount();
    await openSection(/WHS Check/);
    type(/^Site note/, 'typed');
    await wait(150);
    expect(puts).toHaveLength(0);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 1500 });
  });

  it('does not send when the tab is only shown again', async () => {
    setAutosaveDelay(LONG);
    mount();
    await openSection(/WHS Check/);
    type(/^Site note/, 'typed');
    document.dispatchEvent(new Event('visibilitychange')); // visibilityState is "visible"
    await wait(200);
    expect(puts).toHaveLength(0);
  });

  it('sends when the page is closed', async () => {
    setAutosaveDelay(LONG);
    mount();
    await openSection(/WHS Check/);
    type(/^Site note/, 'typed');
    await wait(150);
    expect(puts).toHaveLength(0);
    window.dispatchEvent(new Event('pagehide'));
    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 1500 });
  });

  it('sends when the page is left (unmounted)', async () => {
    setAutosaveDelay(LONG);
    const view = mount();
    await openSection(/WHS Check/);
    type(/^Site note/, 'typed');
    await wait(150);
    expect(puts).toHaveLength(0);
    view.unmount();
    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 1500 });
  });

  it('an edit that is still waiting is on the device even if the page is closed without any event', async () => {
    setAutosaveDelay(LONG);
    const view = mount();
    await openSection(/WHS Check/);
    type(/^Site note/, 'never lost');
    await waitFor(async () => expect(Object.values(await pending())[0]).toMatchObject({ value: 'never lost' }));
    view.unmount();
    // Whatever happens to the network send, the local copy is there for the outbox to send later.
    expect(Object.values(await pending())[0]).toMatchObject({ value: 'never lost' });
  });
});

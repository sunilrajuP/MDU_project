import { configureStore } from '@reduxjs/toolkit';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseApi } from '@/api/baseApi';
import { surveyorApi } from '@/api/surveyorApi';
import { db } from '@/data/db/schema';
import { authRepo } from '@/data/repos/authRepo';
import { backendSurveyRepo } from '@/data/repos/backendSurveyRepo';
import { jobsRepo } from '@/data/repos/jobsRepo';
import { mediaRepo } from '@/data/repos/mediaRepo';
import authReducer, { authHydrated } from '@/features/auth/authSlice';
import { BackendRunbookPage } from '@/features/survey/runbook/BackendRunbookPage';
import { answerLines, describeMarkup } from '@/features/survey/runbook/preview/previewAnswers';
import type { BackendSurvey, SurveyItem } from '@/types/backendSurvey';
import type { Job } from '@/types/domain';
import type { MarkupObject, MediaContext } from '@/types/surveyor';

// The Figma "Survey Runbook" layout: survey guide and step list beside one step at a time, Next / Submit below it.

const session = { userId: '7', name: 'Surveyor', role: 'Surveyor' as const, accessToken: 'test-token' };
const job: Job = {
  id: '6', jobRef: 'MDU-000006', siteName: 'Test Site', address: '10 Smith St',
  status: 'in_progress', createdBy: { userId: '7', role: 'Surveyor' },
  siteDetails: { notes: '', buildingType: 'Apartment', numUnits: 1 },
  assignmentHistory: [], attempt: 0, updatedAt: '2026-01-01T00:00:00Z',
  dirty: false, syncStatus: 'synced',
};

const question = (sectionId: number, id: number, prompt: string, answered = false): SurveyItem => ({
  id, sectionId, code: `Q${id}`, prompt, answerType: 'YES_NO_NA', isRequired: true, minPhotos: 0, flagOn: null,
  sortOrder: id, responseValue: answered ? 'true' : null, isAnswered: answered, isFlagged: false, note: null,
});

/** WHS (answered), External Network (one of two answered), Sign off; Pre-flight Validation is added before Sign off. */
function survey(): BackendSurvey {
  return {
    jobId: 6, jobRef: 'MDU-000006', sessionId: 'session-1', status: 'InProgress',
    sections: [
      { id: 1, code: 'WHS', title: 'WHS Check', sortOrder: 1, repeatPerFloor: false, isCompleted: true,
        items: [question(1, 11, 'PPE confirmed?', true)] },
      { id: 3, code: 'INTERNAL_NETWORK', title: 'Internal Network', sortOrder: 3, repeatPerFloor: false, isCompleted: false,
        items: [question(3, 31, 'Riser located?', true), question(3, 32, 'Cabling path clear?')] },
      { id: 9, code: 'SIGN_OFF', title: 'Sign off', sortOrder: 9, repeatPerFloor: false, isCompleted: false,
        items: [question(9, 91, 'Site left tidy?')] },
    ],
  };
}

function makeStore() {
  const store = configureStore({
    reducer: { auth: authReducer, [baseApi.reducerPath]: baseApi.reducer, [surveyorApi.reducerPath]: surveyorApi.reducer },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(baseApi.middleware, surveyorApi.middleware),
  });
  store.dispatch(authHydrated(session));
  return store;
}

function renderPage(state: Record<string, unknown> = {}) {
  return render(
    <Provider store={makeStore()}>
      <MemoryRouter initialEntries={[{ pathname: '/survey/jobs/MDU-000006/runbook', state }]}>
        <Routes><Route path="/survey/jobs/:jobRef/runbook" element={<BackendRunbookPage />} /></Routes>
      </MemoryRouter>
    </Provider>,
  );
}

const stepsNav = () => screen.findByRole('navigation', { name: 'Survey steps' });
/** Step title and status as read out (the step number beside it is decorative). */
const stepNames = async () => within(await stepsNav()).getAllByRole('button')
  .map((step) => step.textContent!.replace(/^\d+/, ''));
const shownStep = async () => within(await stepsNav()).getByRole('button', { current: 'step' });
const stepTitle = () => screen.getByRole('heading', { level: 2, name: /^(WHS Check|Internal Network|Pre-flight Validation|Sign off)$/ });

/** Phones: the steps panel becomes a sheet (min-width: 768px does not match). */
function usePhoneWidth() {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  })));
}

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await authRepo.set(session);
  await jobsRepo.upsert(job);
  window.localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(survey())));
});

const createObjectURL = URL.createObjectURL;
const revokeObjectURL = URL.revokeObjectURL;

afterEach(() => {
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('survey runbook stepper', () => {
  it('keeps the runbook header and lists every step with its status, Pre-flight before Sign off', async () => {
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'Survey Runbook' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to Site Information' })).toBeTruthy();
    expect(await screen.findByText('MDU-000006 · 10 Smith St')).toBeTruthy();

    expect(await stepNames()).toEqual([
      'WHS Check Completed',
      'Internal Network Current · 1/2',
      'Pre-flight Validation Needs attention',
      'Sign off Draft · 0/1',
    ]);
    expect(within(await stepsNav()).getByRole('button', { name: 'Internal Network Current · 1/2' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Your survey steps · 4 steps' })).toBeTruthy();
    expect(screen.getByText('1 of 4 steps complete')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Continue · Internal Network/ })).toBeTruthy();
  });

  it('opens on the first unfinished step and shows one step at a time', async () => {
    renderPage();
    expect((await shownStep()).textContent).toContain('Internal Network');
    expect(stepTitle().textContent).toBe('Internal Network');
    expect(screen.getByText('1 of 2 answered')).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: 'Cabling path clear?' })).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: 'PPE confirmed?' })).toBeNull();
    expect(screen.getByText('Step 2 of 4')).toBeTruthy();

    fireEvent.click(within(await stepsNav()).getByRole('button', { name: /WHS Check/ }));
    expect((await shownStep()).textContent).toContain('WHS Check');
    expect(stepTitle().textContent).toBe('WHS Check');
    expect(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: 'Cabling path clear?' })).toBeNull();
    expect(screen.getByText('WHS Check completed. You can update answers at any time.')).toBeTruthy();
  });

  it('moves through the steps with Next, offers Submit on the last step, and Continue returns to the unfinished step', async () => {
    renderPage();
    await waitFor(async () => expect((await shownStep()).textContent).toContain('Internal Network'));
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect((await shownStep()).textContent).toContain('Pre-flight Validation');
    expect(stepTitle().textContent).toBe('Pre-flight Validation');
    await waitFor(() => expect(document.activeElement).toBe(stepTitle()));

    // Next is disabled while the step it left is being saved.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect((await shownStep()).textContent).toContain('Sign off');
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Submit' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Continue · Internal Network/ }));
    expect((await shownStep()).textContent).toContain('Internal Network');
  });

  it('shows the question prompt beside its Yes / No / N/A choices', async () => {
    renderPage({ step: 'whs' });
    const choices = await screen.findByRole('radiogroup', { name: 'PPE confirmed?' });
    const row = choices.parentElement!;
    expect(within(row).getByText(/^PPE confirmed\?/)).toBeTruthy();
    expect(within(choices).getAllByRole('radio').map((radio) => radio.textContent)).toEqual(['Yes', 'No', 'N/A']);
  });

  it('reopens the step it was on when coming back to the runbook', async () => {
    renderPage({ step: 'signoff' });
    await waitFor(async () => expect((await shownStep()).textContent).toContain('Sign off'));
    expect(screen.getByRole('radiogroup', { name: 'Site left tidy?' })).toBeTruthy();
  });

  it('collapses the steps panel on wider screens, remembers it, and keeps keyboard focus', async () => {
    const page = renderPage();
    await stepsNav();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse survey steps' }));
    expect(window.localStorage.getItem('mdu-runbook-steps-collapsed')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show steps' })));

    page.unmount();
    renderPage();
    await stepsNav();
    fireEvent.click(screen.getByRole('button', { name: 'Show steps' }));
    expect(window.localStorage.getItem('mdu-runbook-steps-collapsed')).toBe('false');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Collapse survey steps' })));
  });

  it('opens the steps as a sheet on phones and closes it after a step is chosen or on Escape', async () => {
    usePhoneWidth();
    renderPage();
    await stepsNav();
    expect(screen.queryByRole('dialog', { name: 'Survey guide and steps' })).toBeNull();

    const toggle = screen.getByRole('button', { name: 'Show steps' });
    fireEvent.click(toggle);
    const sheet = screen.getByRole('dialog', { name: 'Survey guide and steps' });
    expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Close survey steps' }));
    fireEvent.click(within(sheet).getByRole('button', { name: /Sign off/ }));
    expect(screen.queryByRole('dialog', { name: 'Survey guide and steps' })).toBeNull();
    expect(stepTitle().textContent).toBe('Sign off');

    fireEvent.click(screen.getByRole('button', { name: 'Show steps' }));
    expect(screen.getByRole('dialog', { name: 'Survey guide and steps' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Survey guide and steps' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show steps' }));
  });
  it('previews every step\'s questions and answers from the last step in a full-screen overlay', async () => {
    renderPage();
    await waitFor(async () => expect((await shownStep()).textContent).toContain('Internal Network'));
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();

    fireEvent.click(within(await stepsNav()).getByRole('button', { name: /Sign off/ }));
    const previewButton = screen.getByRole('button', { name: 'Preview' });
    fireEvent.click(previewButton);

    const preview = screen.getByRole('dialog', { name: 'Survey preview' });
    expect(within(preview).getByText('MDU-000006 · 10 Smith St')).toBeTruthy();
    expect(within(preview).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent))
      .toEqual(['WHS Check', 'Internal Network', 'Pre-flight Validation', 'Sign off']);
    expect(within(preview).getByText('1 mandatory item is still outstanding. See Pre-flight Validation below.')).toBeTruthy();

    const answerTo = (step: string, prompt: string) =>
      within(within(preview).getByRole('region', { name: step })).getByText(prompt).nextElementSibling?.textContent;
    expect(answerTo('WHS Check', 'PPE confirmed?')).toBe('Yes');
    expect(answerTo('Internal Network', 'Riser located?')).toBe('Yes');
    expect(answerTo('Internal Network', 'Cabling path clear?')).toBe('Not answered');
    expect(answerTo('Sign off', 'Site left tidy?')).toBe('Not answered');
    expect(within(within(preview).getByRole('region', { name: 'WHS Check' })).getByText('Completed')).toBeTruthy();
    expect(within(within(preview).getByRole('region', { name: 'Internal Network' })).getByText('1 of 2 answered')).toBeTruthy();
    expect(within(within(preview).getByRole('region', { name: 'Pre-flight Validation' })).getByText('Cabling path clear?')).toBeTruthy();

    fireEvent.click(within(preview).getByRole('button', { name: 'Close preview' }));
    expect(screen.queryByRole('dialog', { name: 'Survey preview' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(previewButton));

    fireEvent.click(previewButton);
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Survey preview' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Survey preview' })).toBeNull();
  });
});

describe('survey preview photos', () => {
  const mark = (kind: MarkupObject['kind'], extra: Partial<MarkupObject> = {}): MarkupObject => ({
    id: crypto.randomUUID(), kind, points: [[0.1, 0.1], [0.4, 0.4]],
    style: { color: 'red', widthPx: 4, lineStyle: 'solid' }, ...extra,
  });

  async function addPhoto(id: string, context: MediaContext, objects?: MarkupObject[], note = '') {
    await mediaRepo.addOriginal({
      id, jobRef: job.jobRef!, kind: 'photo', mimeType: 'image/jpeg', context,
      capturedAt: '2026-01-01T00:00:00Z', capturedBy: 'Surveyor', durationSec: null,
      originalBlob: new Blob([id], { type: 'image/jpeg' }),
    });
    if (objects) {
      await mediaRepo.saveMarkup(id, new Blob([`${id}-marked`], { type: 'image/jpeg' }), { objects, note, updatedAt: '2026-01-01T00:00:00Z' });
    }
  }

  it('shows each question\'s photos with the markup drawn on them, step by step', async () => {
    const photo = (sectionId: number, id: number, prompt: string): SurveyItem => ({ ...question(sectionId, id, prompt), answerType: 'PHOTO', minPhotos: 1 });
    const data = survey();
    data.sections[1] = { ...data.sections[1], repeatPerFloor: true, items: [],
      unitItems: [photo(3, 34, 'Unit entry photo'), { ...question(3, 36, 'Unit entry notes'), answerType: 'TEXT' }], floorItems: [photo(3, 35, 'Riser cupboard photo')] };
    data.sections.splice(2, 0, { id: 5, code: 'FLOOR_PLANS', title: 'Floor Plans', sortOrder: 5, repeatPerFloor: true,
      isCompleted: false, items: [], floorItems: [] });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    await backendSurveyRepo.receive('7', job.jobRef!, data);
    await backendSurveyRepo.saveLocalUnits('7', job.jobRef!, {
      sessionId: data.sessionId, sectionId: 3,
      floors: [{ code: 'B1', name: 'Basement 1', kind: 'basement' }],
      units: [{ id: 'unit-1', label: 'B1-01', floorCode: 'B1', answers: {} }],
    });
    await addPhoto('unit-photo', { sectionKey: 'internal', itemCode: 'session-session-1-item-34', floorCode: 'B1', unitId: 'unit-1' }, [
      mark('arrow'), mark('arrow'), mark('block', { blockType: 'bfd', text: 'BFD', style: { color: 'blue', widthPx: 4, lineStyle: 'solid' } }),
      mark('dimension', { text: '1.2 m' }), mark('text', { text: 'Riser here' }),
    ], 'Check access');
    await addPhoto('notes-photo', { sectionKey: 'internal', itemCode: 'session-session-1-item-36', floorCode: 'B1', unitId: 'unit-1' });
    await addPhoto('floor-photo', { sectionKey: 'internal', itemCode: 'session-session-1-item-35', floorCode: 'B1' });
    await addPhoto('floor-plan', { sectionKey: 'floorPlans', itemCode: 'floorPlan', floorCode: 'B1' },
      [mark('block', { blockType: 'north', text: 'N', style: { color: 'navy', widthPx: 4, lineStyle: 'solid' } })]);
    URL.createObjectURL = vi.fn(() => 'blob:test');
    URL.revokeObjectURL = vi.fn();

    renderPage();
    fireEvent.click(within(await stepsNav()).getByRole('button', { name: /Sign off/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    const preview = screen.getByRole('dialog', { name: 'Survey preview' });

    const internal = within(preview).getByRole('region', { name: 'Internal Network' });
    expect(await within(internal).findByText('3 photos · 1 marked up')).toBeTruthy();
    expect(within(internal).getAllByRole('heading', { level: 4 }).map((heading) => heading.textContent))
      .toEqual(['Unit B1-01', 'B1 · Basement 1']);
    expect(within(internal).getByText('Unit entry photo').nextElementSibling?.textContent).toBe('1 photo');

    const unitPhotos = within(internal).getByRole('list', { name: 'Photos for Unit entry photo' });
    expect(within(unitPhotos).getByText('Marked up')).toBeTruthy();
    expect(within(within(unitPhotos).getByRole('list', { name: 'Markup on Photo 1' })).getAllByRole('listitem')
      .map((annotation) => annotation.textContent))
      .toEqual(['Red arrow ×2', 'BFD 450X600', 'Dimension: 1.2 m', 'Text: “Riser here”']);
    expect(within(unitPhotos).getByText('Markup note: Check access')).toBeTruthy();
    expect(unitPhotos.querySelector('img')?.getAttribute('src')).toBe('blob:test');

    const enlarge = within(unitPhotos).getByRole('button', { name: 'Enlarge Photo 1 for Unit entry photo' });
    expect(enlarge.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(enlarge);
    expect(enlarge.getAttribute('aria-pressed')).toBe('true');

    // A text question keeps its own answer (here none) above any photos taken for it.
    expect(within(internal).getByText('Unit entry notes').nextElementSibling?.textContent).toBe('Not answered');
    expect(within(internal).getByRole('list', { name: 'Photos for Unit entry notes' })).toBeTruthy();

    const floorPhotos = within(internal).getByRole('list', { name: 'Photos for Riser cupboard photo' });
    expect(within(floorPhotos).getByText('No markup')).toBeTruthy();
    expect(within(floorPhotos).queryByRole('list', { name: /Markup on/ })).toBeNull();

    const plans = within(preview).getByRole('region', { name: 'Floor Plans' });
    expect(within(plans).getByText('1 photo · 1 marked up')).toBeTruthy();
    const planPhotos = within(plans).getByRole('list', { name: 'Photos for Floor plan' });
    expect(within(planPhotos).getByRole('list', { name: 'Markup on Photo 4' }).textContent).toBe('North marker');
    expect(within(within(preview).getByRole('region', { name: 'WHS Check' })).queryByRole('list', { name: /^Photos for/ })).toBeNull();
  });

  it('lists the annotations drawn on a photo, counting repeats', () => {
    expect(describeMarkup(undefined)).toEqual([]);
    expect(describeMarkup({ note: '', updatedAt: '', objects: [
      mark('line', { style: { color: 'green', widthPx: 2, lineStyle: 'solid' } }),
      mark('rect'), mark('rect'), mark('shape'), mark('triangle', { style: { color: 'navy', widthPx: 2, lineStyle: 'solid' } }),
      mark('dimension'), mark('callout', { text: 'Cable tray' }),
      mark('block', { blockType: 'riser' }), mark('block', { blockType: 'fire-seal' }),
    ] })).toEqual([
      'Green line', 'Red box ×2', 'Red circle', 'Navy triangle', 'Dimension', 'Callout: “Cable tray”', 'Riser 600X450', 'Fire seal',
    ]);
  });
});

describe('survey preview answers', () => {
  const item = (answerType: string, extra: Partial<SurveyItem> = {}): SurveyItem => ({ ...question(1, 1, 'Q'), answerType, ...extra });

  it('shows each kind of answer the way it was chosen', () => {
    expect(answerLines(item('YES_NO_NA'), 'true')).toEqual(['Yes']);
    expect(answerLines(item('YES_NO'), 'false')).toEqual(['No']);
    expect(answerLines(item('YES_NO_NA'), 'N/A')).toEqual(['N/A']);
    expect(answerLines(item('DROPDOWN', { choiceOptions: [{ value: 'b1', label: 'Basement riser' }] }), 'b1')).toEqual(['Basement riser']);
    expect(answerLines(item('TEXT', { options: [
      { key: 'residential', label: 'Residential', type: 'NUMBER', required: true },
      { key: 'commercial', label: 'Commercial', type: 'NUMBER', required: false },
    ] }), '{"residential":"12","commercial":""}')).toEqual(['Residential: 12']);
    expect(answerLines(item('TEXT'), '2026-12-28', { picker: 'date' })).toEqual(['28/12/2026']);
    expect(answerLines(item('TEXT'), '14:05', { picker: 'time' })).toEqual(['2:05 PM']);
    expect(answerLines(item('TEXT'), '  Pavan  ')).toEqual(['Pavan']);
    expect(answerLines(item('PHOTO'), '', { photo: true })).toEqual(['Photo attached']);
    expect(answerLines(item('PHOTO'), '')).toEqual([]);
    expect(answerLines(item('TEXT'), '   ')).toEqual([]);
  });
});

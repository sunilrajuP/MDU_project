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
import { setSimulatedOffline } from '@/dev/devNetwork';
import authReducer, { authHydrated } from '@/features/auth/authSlice';
import * as imageUtils from '@/features/survey/capture/imageUtils';
import { PhotoEditorPage } from '@/features/survey/capture/PhotoEditorPage';
import { SurveyorJobCard } from '@/features/survey/jobs/SurveyorJobCard';
import { SurveyorJobTable } from '@/features/survey/jobs/SurveyorJobTable';
import { JobOverviewPage } from '@/features/survey/overview/JobOverviewPage';
import { BackendRunbookPage } from '@/features/survey/runbook/BackendRunbookPage';
import { PATHS } from '@/app/paths';
import type { BackendSurvey, SurveyCardAnswers, SurveyItem } from '@/types/backendSurvey';
import type { Job } from '@/types/domain';

const session = { userId: '7', name: 'Surveyor', role: 'Surveyor' as const, accessToken: 'test-token' };
vi.mock('@/features/survey/overview/SiteMap', () => ({ SiteMap: () => <div>Map</div> }));
const createObjectURL = URL.createObjectURL;
const revokeObjectURL = URL.revokeObjectURL;
const windowCreateObjectURL = window.URL.createObjectURL;
const windowRevokeObjectURL = window.URL.revokeObjectURL;
const job: Job = {
  id: '6', jobRef: 'MDU-000006', siteName: 'Test Site', address: 'Test address',
  status: 'in_progress', createdBy: { userId: '7', role: 'Surveyor' },
  siteDetails: { notes: '', buildingType: 'Apartment', numUnits: 1 },
  assignmentHistory: [], attempt: 0, updatedAt: '2026-01-01T00:00:00Z',
  dirty: false, syncStatus: 'synced',
};

function survey(): BackendSurvey {
  return {
    jobId: 6, jobRef: 'MDU-000006', sessionId: 'session-1', status: 'InProgress',
    sections: [
      {
        id: 1, code: 'WHS', title: 'WHS Check', sortOrder: 1, repeatPerFloor: false, isCompleted: false,
        items: [
          { id: 11, sectionId: 1, code: 'PPE', prompt: 'PPE confirmed?', answerType: 'YES_NO_NA',
            isRequired: true, minPhotos: 0, flagOn: null, sortOrder: 1, responseValue: null,
            isAnswered: false, isFlagged: false, note: null },
          { id: 12, sectionId: 1, code: 'PHOTO', prompt: 'Site photo', answerType: 'PHOTO',
            isRequired: true, minPhotos: 1, flagOn: null, sortOrder: 2, responseValue: null,
            isAnswered: false, isFlagged: false, note: null },
        ],
      },
      {
        id: 4, code: 'INTERNAL_NETWORK', title: 'Internal Network', sortOrder: 2,
        repeatPerFloor: true, isCompleted: false,
        items: [{ id: 41, sectionId: 4, code: 'FLOOR', prompt: 'Floor entry', answerType: 'TEXT',
          isRequired: true, minPhotos: 0, flagOn: null, sortOrder: 1, responseValue: null,
          isAnswered: false, isFlagged: false, note: null }],
      },
    ],
  };
}

function acceptCards(data: BackendSurvey, cards: SurveyCardAnswers[]) {
  for (const card of cards) {
    const section = data.sections.find((entry) => entry.id === card.sectionId)!;
    for (const answer of card.answers) {
      section.savedAnswers = [
        ...(section.savedAnswers ?? []).filter((saved) =>
          saved.itemId !== answer.itemId || saved.floorCode !== answer.floorCode || saved.unitId !== answer.unitId),
        answer,
      ];
      const item = section.items.find((entry) => entry.id === answer.itemId);
      if (item && !answer.floorCode && !answer.unitId) {
        Object.assign(item, {
          responseValue: answer.value || null, isFlagged: answer.isFlagged, note: answer.note, isAnswered: !!answer.value,
        });
      }
    }
  }
}

function makeStore() {
  const store = configureStore({
    reducer: { auth: authReducer, [baseApi.reducerPath]: baseApi.reducer, [surveyorApi.reducerPath]: surveyorApi.reducer },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(baseApi.middleware, surveyorApi.middleware),
  });
  store.dispatch(authHydrated(session));
  return store;
}

function renderPage(store: ReturnType<typeof makeStore>, startSurvey = false, strict = false) {
  return render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[{ pathname: '/survey/jobs/MDU-000006/runbook', state: { startSurvey } }]}>
        <Routes>
          <Route path="/survey/jobs/:jobRef/runbook" element={<BackendRunbookPage />} />
          <Route path={PATHS.SURVEYOR_PHOTO_EDITOR_ROUTE} element={<PhotoEditorPage />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
    { reactStrictMode: strict },
  );
}

function configureFloor(code: string) {
  const firstConfiguration = screen.queryAllByRole('tab').length === 0;
  fireEvent.click(screen.getByRole('button', { name: /Configure floors/ }));
  const dialog = screen.getByRole('dialog', { name: 'Configure floors' });
  if (firstConfiguration && code !== 'GF') fireEvent.click(within(dialog).getByRole('button', { name: 'Decrease Ground floor' }));
  const label = code === 'GF' ? 'Ground floor' : code.startsWith('B') ? 'Basements' : 'Levels';
  const count = code === 'GF' ? 1 : Number(code.slice(1));
  while (Number(within(dialog).getByLabelText(`${label} count`).textContent) < count) {
    fireEvent.click(within(dialog).getByRole('button', { name: `Increase ${label}` }));
  }
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save floors' }));
  fireEvent.click(screen.getByRole('tab', { name: new RegExp(code) }));
}

/** The survey steps list in the left panel (the Figma stepper that replaced the section accordion). */
async function stepsNav() {
  return screen.findByRole('navigation', { name: 'Survey steps' });
}

/** Finds a survey step in the steps list. */
async function findStep(name: string | RegExp) {
  return within(await stepsNav()).findByRole('button', { name });
}

/** Opens a step from the steps list (every step can be opened from there). */
function showStep(button: HTMLElement) {
  fireEvent.click(button);
}

/** Shows a survey step in the main column. */
async function openStep(name: string | RegExp) {
  showStep(await findStep(name));
}

/** The step shown in the main column, matched by name (throws when a different step is shown). */
function currentStep(name: string | RegExp) {
  return within(screen.getByRole('navigation', { name: 'Survey steps' })).getByRole('button', { name, current: 'step' });
}

async function findCurrentStep(name: string | RegExp) {
  return within(await stepsNav()).findByRole('button', { name, current: 'step' });
}

/** A step that is not the one shown. */
function otherStep(name: string | RegExp) {
  return within(screen.getByRole('navigation', { name: 'Survey steps' })).getByRole('button', { name, current: false });
}

/** The photo editor page, once its photo has loaded. */
async function findPhotoEditor() {
  await screen.findByRole('heading', { level: 1, name: 'Photo Markup Editor' });
  return screen.findByRole('img', { name: /Photo markup canvas/ });
}

/** Submit sits on the last step: shows that step first when another one is open. */
function submitButton() {
  const shown = screen.queryByRole('button', { name: 'Submit' });
  if (shown) return shown;
  const steps = within(screen.getByRole('navigation', { name: 'Survey steps' })).getAllByRole('button');
  showStep(steps[steps.length - 1]);
  return screen.getByRole('button', { name: 'Submit' });
}

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await authRepo.set(session);
  await jobsRepo.upsert(job);
});

afterEach(() => {
  setSimulatedOffline(false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  window.URL.createObjectURL = windowCreateObjectURL;
  window.URL.revokeObjectURL = windowRevokeObjectURL;
});

describe('backend survey runbook', () => {
  it('opens any step from the list, finished or not, and goes back with Previous', async () => {
    const data = survey();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    const buttons = within(await stepsNav()).getAllByRole('button');
    // Nothing is finished yet: every step, Pre-flight Validation included (last here, as there is no Sign-off), opens.
    expect(buttons[buttons.length - 1].textContent).toContain('Pre-flight Validation');
    for (const button of buttons) expect(button).toHaveProperty('disabled', false);
    expect(screen.queryByRole('button', { name: 'Previous' })).toBeNull();

    fireEvent.click(buttons[1]);
    expect(buttons[1].getAttribute('aria-current')).toBe('step');
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(within(await stepsNav()).getAllByRole('button')[0].getAttribute('aria-current')).toBe('step');
  });

  it.each(['an unreadable', 'an unconfirmed'])('marks a step completed from %s save response', async (kind) => {
    const data = survey();
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== 'PUT' || !_url.endsWith('/answers')) return Response.json(data);
      const saved = survey();
      saved.sections[0].isCompleted = true;
      if (kind === 'an unreadable') saved.sections[0].items = [{ id: 11 } as SurveyItem];
      return Response.json(saved);
    }));
    renderPage(makeStore());
    await openStep(/WHS Check/);
    fireEvent.click(screen.getByRole('radio', { name: 'Yes' }));
    await waitFor(async () => expect((await findStep(/WHS Check/)).textContent).toContain('Completed'));
  });

  it.each(['unit', 'floor', 'section', 'other-floor'])('toggles full %s question headers and shows prompts once', async (scope) => {
    const data = survey();
    const section = data.sections[1];
    const textItem = { ...section.items[0], prompt: 'Unit Identifier' };
    const photoItem: SurveyItem = {
      ...textItem, id: 42, code: 'ENTRY_PHOTO', prompt: 'Representative entry photo',
      answerType: 'PHOTO', minPhotos: 1, sortOrder: 2,
    };
    if (scope === 'floor' || scope === 'other-floor') {
      section.items = [];
      section.unitItems = [];
      section.floorItems = [textItem, photoItem];
    } else {
      section.items = [textItem, photoItem];
    }
    if (scope === 'section') section.repeatPerFloor = false;
    if (scope === 'other-floor') {
      section.code = 'EXTERNAL_NETWORK';
      section.title = 'External Network';
    }
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    await openStep(new RegExp(section.title));
    if (scope !== 'section') configureFloor('GF');

    for (const item of [textItem, photoItem]) {
      const card = within(screen.getByRole('region', { name: item.prompt }));
      const heading = card.getByRole('heading', { level: 3 });
      const toggle = card.getByRole('button', { name: `Collapse ${item.prompt}` });
      expect(toggle.contains(heading) || heading.contains(toggle)).toBe(true);
      expect(card.getAllByText(item.prompt)).toHaveLength(1);
      expect(card.getByRole('textbox', { name: 'Note (Optional)' })).toBeTruthy();
      const bodyId = toggle.getAttribute('aria-controls');
      expect(bodyId).toBeTruthy();
      expect(document.getElementById(bodyId!)).not.toBeNull();
      fireEvent.click(card.getByText(item.prompt));
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(card.queryByRole('textbox', { name: 'Note (Optional)' })).toBeNull();
      expect(document.getElementById(bodyId!)).toBeNull();
      fireEvent.click(toggle);
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      const note = card.getByRole('textbox', { name: 'Note (Optional)' });
      fireEvent.change(note, { target: { value: 'Retained note' } });
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      fireEvent.click(toggle.querySelector('svg')!);
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(toggle);
      expect(card.getByRole('textbox', { name: 'Note (Optional)' })).toHaveProperty('value', 'Retained note');
      if (item.answerType === 'TEXT') expect(card.getByRole('textbox', { name: item.prompt })).toBeTruthy();
    }
  });

  it('moves past unanswered WHS and BFD questions and lists them by step in Pre-flight Validation', async () => {
    const data = survey();
    data.sections[0].items = [
      data.sections[0].items[0],
      { ...data.sections[0].items[0], id: 13, prompt: 'Site details', answerType: 'TEXT', sortOrder: 2 },
    ];
    data.sections[1].sortOrder = 3;
    data.sections.push({
      ...data.sections[0], id: 2, code: 'BFD_WIZARD', title: 'BFD Selection Wizard', sortOrder: 2,
      items: [{
        ...data.sections[0].items[0], id: 21, sectionId: 2, prompt: 'Unit counts', answerType: 'TEXT',
        options: [
          { key: 'residential', label: 'Residential', type: 'NUMBER', required: true },
          { key: 'commercial', label: 'Commercial', type: 'NUMBER', required: false },
        ],
      }],
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    await openStep(/WHS Check/);
    setSimulatedOffline(true);

    // Next no longer stops on missing mandatory answers or flags them.
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await findCurrentStep(/BFD Selection Wizard/)).toBeTruthy();
    expect(screen.queryByText('Field is required.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await findCurrentStep(/Internal Network/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await findCurrentStep(/Pre-flight Validation/)).toBeTruthy();

    // Pre-flight lists every unanswered mandatory question, grouped by step.
    expect(screen.getByRole('heading', { name: '3 items outstanding' })).toBeTruthy();
    const whs = screen.getByRole('region', { name: 'WHS Check outstanding items' });
    expect(within(whs).getByText('2 to fix')).toBeTruthy();
    const bfd = screen.getByRole('region', { name: 'BFD Selection Wizard outstanding items' });
    expect(within(bfd).getByText('1 to fix')).toBeTruthy();

    // Fix opens the step with the missing fields flagged.
    fireEvent.click(within(whs).getByRole('button', { name: 'Fix: Site details' }));
    expect(await findCurrentStep(/WHS Check/)).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /Site details/ }).getAttribute('aria-invalid')).toBe('true');
    const ppe = screen.getByRole('radiogroup', { name: 'PPE confirmed?' });
    expect(ppe.getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(within(ppe).getByRole('radio', { name: 'No' }));
    fireEvent.change(screen.getByRole('textbox', { name: /Site details/ }), { target: { value: 'Checked' } });
    expect(screen.queryByText('Field is required.')).toBeNull();

    // Pre-flight opens from the steps list while items are outstanding, and now only lists BFD.
    const outstandingStep = await findStep(/Pre-flight Validation\s*1 item outstanding/);
    expect(outstandingStep).toHaveProperty('disabled', false);
    fireEvent.click(outstandingStep);
    expect(await screen.findByRole('heading', { name: '1 item outstanding' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'WHS Check outstanding items' })).toBeNull();
    fireEvent.click(within(screen.getByRole('region', { name: 'BFD Selection Wizard outstanding items' }))
      .getByRole('button', { name: 'Fix: Unit counts' }));
    expect(await findCurrentStep(/BFD Selection Wizard/)).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: /Residential/ }), { target: { value: '4' } });
    fireEvent.change(screen.getByRole('textbox', { name: /Commercial/ }), { target: { value: '2' } });

    // And still opens once every mandatory question is answered.
    const readyStep = await findStep(/Pre-flight Validation\s*Ready/);
    expect(readyStep).toHaveProperty('disabled', false);
    fireEvent.click(readyStep);
    expect(await findCurrentStep(/Pre-flight Validation/)).toBeTruthy();
    expect(screen.getByText('All mandatory checks pass. The survey is ready for sign-off.')).toBeTruthy();
  });

  it('blocks submit on missing Sign-off fields and flags them in place', async () => {
    const data = survey();
    data.sections[0].items = [{ ...data.sections[0].items[0], responseValue: 'false', isAnswered: true }];
    data.sections.push({
      ...data.sections[0], id: 9, code: 'SIGN_OFF', title: 'Surveyor Sign-off & Submit', sortOrder: 9,
      items: [{ ...data.sections[0].items[0], id: 91, sectionId: 9, prompt: 'Sign-off comments', answerType: 'TEXT',
        responseValue: null, isAnswered: false }],
    });
    const submitted = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/submit')) submitted();
      return Response.json(data);
    }));
    renderPage(makeStore());
    const preflight = await findStep(/Pre-flight Validation/);
    expect(preflight.textContent).toContain('Ready');
    fireEvent.click(submitButton());

    const dialog = await screen.findByRole('dialog', { name: 'Complete mandatory fields' });
    expect(within(dialog).getByText(/Surveyor Sign-off & Submit · 1 missing/)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: /Review in Pre-flight Validation/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    const comments = screen.getByRole('textbox', { name: /Sign-off comments/ });
    expect(comments.getAttribute('aria-invalid')).toBe('true');
    expect(submitted).not.toHaveBeenCalled();

    fireEvent.change(comments, { target: { value: 'All good' } });
    fireEvent.click(submitButton());
    await waitFor(() => expect(submitted).toHaveBeenCalledOnce());
  });

  it.each(['WHS', 'BFD_WIZARD', 'both'])('blocks submit with a warning when %s is incomplete', async (code) => {
    const data = survey();
    data.sections[0].items = [data.sections[0].items[0]];
    data.sections.push({
      ...data.sections[0], id: 2, code: 'BFD_WIZARD', title: 'BFD Selection Wizard', sortOrder: 2,
      items: [{
        ...data.sections[0].items[0], id: 21, sectionId: 2, prompt: 'Unit counts', answerType: 'TEXT',
        options: [
          { key: 'residential', label: 'Residential', type: 'NUMBER', required: true },
          { key: 'commercial', label: 'Commercial', type: 'NUMBER', required: true },
        ],
        responseValue: '{"residential":"0","commercial":"2"}', isAnswered: true,
      }],
    });
    Object.assign(data.sections[0].items[0], { responseValue: 'false', isAnswered: true });
    const incomplete = data.sections.filter((section) => section.code === code ||
      (code === 'both' && ['WHS', 'BFD_WIZARD'].includes(section.code)));
    for (const section of incomplete) {
      section.isCompleted = true;
      section.items[0].responseValue = section.code === 'WHS' ? '' : '{"residential":"0","commercial":""}';
      section.items[0].isAnswered = true;
    }
    const submitted = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/submit')) submitted();
      return Response.json(data);
    }));
    renderPage(makeStore());
    await findStep(/WHS Check/);
    fireEvent.click(submitButton());

    const dialog = await screen.findByRole('dialog', { name: 'Complete mandatory fields' });
    for (const section of incomplete) expect(within(dialog).getByText(new RegExp(`${section.title} · 1 missing`))).toBeTruthy();
    expect(submitted).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Review in Pre-flight Validation' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await findCurrentStep(/Pre-flight Validation/)).toBeTruthy();
    for (const section of incomplete) {
      expect(screen.getByRole('region', { name: `${section.title} outstanding items` })).toBeTruthy();
    }
  });

  it('allows submission after fixing both mandatory cards using the latest local answers', async () => {
    const data = survey();
    data.sections[0].items = [data.sections[0].items[0]];
    data.sections.push({
      ...data.sections[0], id: 2, code: 'BFD_WIZARD', title: 'BFD Selection Wizard', sortOrder: 2,
      items: [{
        ...data.sections[0].items[0], id: 21, sectionId: 2, prompt: 'Unit counts', answerType: 'TEXT',
        options: [{ key: 'residential', label: 'Residential', type: 'NUMBER', required: true }],
      }],
    });
    const submitted = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/submit')) submitted();
      if (url.endsWith('/answers') && init?.method === 'PUT') {
        return Response.json({ message: 'Temporary answer sync failure' }, { status: 500 });
      }
      return Response.json(data);
    }));
    renderPage(makeStore());
    await openStep(/WHS Check/);
    fireEvent.click(submitButton());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'OK' }));
    await openStep(/WHS Check/);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'No' }));
    await openStep(/BFD Selection Wizard/);
    fireEvent.change(screen.getByRole('textbox', { name: /Residential/ }), { target: { value: '0' } });
    fireEvent.click(submitButton());

    await waitFor(() => expect(submitted).toHaveBeenCalledOnce());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps Submit stable during local writes and background answer sync', async () => {
    const data = survey();
    data.sections[0].items = [data.sections[0].items[0]];
    let releaseSync!: () => void;
    const syncGate = new Promise<void>((resolve) => { releaseSync = resolve; });
    const syncing = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/answers') && init?.method === 'PUT') {
        syncing();
        await syncGate;
        acceptCards(data, JSON.parse(String(init.body)) as SurveyCardAnswers[]);
      }
      return Response.json(data);
    }));
    renderPage(makeStore());
    await openStep(/WHS Check/);
    const submit = submitButton();
    try {
      fireEvent.click(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'No' }));
      expect(submit).toHaveProperty('disabled', false);
      await waitFor(() => expect(syncing).toHaveBeenCalled());
      expect(submit).toHaveProperty('disabled', false);
    } finally {
      releaseSync();
    }
    await waitFor(() => expect(screen.getByText('Answers synced')).toBeTruthy());
    expect(submit).toHaveProperty('disabled', false);
  });

  it('includes the NBN plan photo in the card count', async () => {
    const data = survey();
    data.sections.push({
      id: 6, code: 'NBN_DESIGN', title: 'NBN Design Inputs', sortOrder: 6,
      repeatPerFloor: false, isCompleted: false,
      items: [
        ...Array.from({ length: 13 }, (_, index) => ({
          id: 60 + index, sectionId: 6, code: `NBN-${index}`, prompt: `NBN question ${index + 1}`,
          answerType: 'TEXT', isRequired: true, minPhotos: 0, flagOn: null, sortOrder: index + 1,
          responseValue: 'Recorded', isAnswered: true, isFlagged: false, note: null,
        })),
        {
          id: 73, sectionId: 6, code: 'NBN-PLAN-PHOTO', prompt: 'Relevant plan uploads',
          answerType: 'PHOTO', isRequired: false, minPhotos: 1, flagOn: null, sortOrder: 14,
          responseValue: null, isAnswered: false, isFlagged: false, note: null,
        },
      ],
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    const store = makeStore();
    const page = renderPage(store);

    const step = await findStep(/NBN Design Inputs/);
    await waitFor(() => expect(step.textContent).toContain('13/14'));
    showStep(step);
    expect(await screen.findByText('13 of 14 answered')).toBeTruthy();

    await openStep(/Pre-flight Validation/);
    fireEvent.click(within(screen.getByRole('region', { name: 'NBN Design Inputs outstanding items' })).getByRole('button'));
    expect(await screen.findByText(/NBN Design Inputs · Photo/)).toBeTruthy();

    await mediaRepo.addOriginal({
      id: 'nbn-plan', jobRef: job.jobRef!, kind: 'photo', mimeType: 'image/jpeg',
      context: { sectionKey: 'nbnDesign', itemCode: 'item-73' },
      capturedAt: '2026-01-01T00:00:00Z', capturedBy: 'Surveyor', durationSec: null,
      originalBlob: new Blob(['plan'], { type: 'image/jpeg' }),
    });
    page.unmount();
    store.dispatch(surveyorApi.util.resetApiState());
    data.sections[data.sections.length - 1].isCompleted = true;
    renderPage(store);
    const reloaded = await findStep(/NBN Design Inputs/);
    await waitFor(() => expect(reloaded.textContent).toContain('Completed'));
    showStep(reloaded);
    expect(await screen.findByText('14 of 14 answered')).toBeTruthy();
  });

  it.each(['unit', 'floor', 'other-floor', 'unit-conflict', 'unit-delayed', 'unit-photo-failed'])('uploads original and markup photos for %s questions and restores them after reload', async (scope) => {
    const unitScoped = scope.startsWith('unit');
    const data = survey();
    const section = data.sections[1];
    const item = { ...section.items[0], id: 42, prompt: 'Scoped photo', answerType: 'PHOTO', minPhotos: 1 };
    if (unitScoped) {
      section.items = [item];
    } else {
      section.items = [];
      section.unitItems = [];
      section.floorItems = [item];
    }
    if (scope === 'other-floor') {
      section.code = 'EXTERNAL_NETWORK';
      section.title = 'External Network';
    }
    await backendSurveyRepo.receive('7', job.jobRef!, data);
    await backendSurveyRepo.saveLocalUnits('7', job.jobRef!, {
      sessionId: data.sessionId, sectionId: section.id,
      floors: [{ code: 'B1', name: 'Basement 1', kind: 'basement' }],
      units: [{ id: 'unit-1', label: 'B1-01', floorCode: 'B1', answers: {} }],
    });
    URL.createObjectURL = vi.fn(() => 'blob:test');
    URL.revokeObjectURL = vi.fn();
    window.URL.createObjectURL = URL.createObjectURL;
    window.URL.revokeObjectURL = URL.revokeObjectURL;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(imageUtils, 'loadImage').mockResolvedValue({
      element: document.createElement('img'), width: 1200, height: 800, dispose: vi.fn(),
    });
    vi.spyOn(imageUtils, 'renderMarkedBlob').mockResolvedValue(new Blob(['marked'], { type: 'image/jpeg' }));
    const uploads: { url: string; body: FormData }[] = [];
    let releaseOriginal: (() => void) | undefined;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/media') && init?.method === 'POST' && init.body instanceof FormData) {
        uploads.push({ url, body: init.body });
        if (unitScoped && (!init.body.get('floorId') || !init.body.get('unitId'))) {
          return Response.json({ detail: 'UNIT-scoped item 42 requires both floorId and unitId.' }, { status: 422 });
        }
        if (scope === 'unit-photo-failed' && init.body.get('kind') === 'PHOTO') {
          return Response.json({ detail: 'Original photo upload rejected.' }, { status: 422 });
        }
        if (scope === 'unit-delayed' && init.body.get('kind') === 'PHOTO') {
          await new Promise<void>((resolve) => { releaseOriginal = resolve; });
        }
        if (scope === 'unit-conflict' && init.body.get('kind') === 'MARKUP') {
          return Response.json({ detail: 'A markup already exists for this photo.' }, { status: 409 });
        }
        return Response.json({ id: uploads.length });
      }
      return Response.json(data);
    }));
    const store = makeStore();
    const page = renderPage(store);
    await openStep(new RegExp(section.title));
    fireEvent.click(await screen.findByRole('button', { name: 'Add photo for Scoped photo' }));
    fireEvent.change(screen.getByLabelText('Choose photo file'), {
      target: { files: [new File(['original'], 'photo.jpg', { type: 'image/jpeg' })] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Save & Use Photo' }));
    await findPhotoEditor();
    await waitFor(() => expect(uploads).toHaveLength(1));
    if (scope === 'unit-photo-failed') {
      expect((await screen.findByRole('alert')).textContent).toContain('Original photo upload rejected.');
    }
    const [original] = await db.media.toArray();
    fireEvent.click(screen.getByRole('button', { name: 'Blocks' }));
    fireEvent.click(screen.getByRole('button', { name: 'BFD 450X600' }));
    const canvas = screen.getByRole('img', { name: /Photo markup canvas/ });
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
    fireEvent.pointerDown(canvas, { clientX: 40, clientY: 60 });
    fireEvent.click(screen.getByRole('button', { name: 'Save markup & Use Photo' }));
    if (scope === 'unit-delayed') {
      await waitFor(async () => expect((await db.media.toArray())[0].markup?.objects).toHaveLength(1));
      expect(uploads).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Saving…' })).toBeTruthy();
      releaseOriginal?.();
    }
    await waitFor(() => expect(uploads).toHaveLength(2));
    if (scope === 'unit-conflict' || scope === 'unit-photo-failed') {
      expect((await screen.findByRole('alert')).textContent).toContain(scope === 'unit-conflict'
        ? 'A markup already exists for this photo.' : 'Original photo upload rejected.');
      expect(screen.getByRole('heading', { level: 1, name: 'Photo Markup Editor' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel markup' }));
    }
    expect(await screen.findByText(/1 photo attached/)).toBeTruthy();
    for (const [index, upload] of uploads.entries()) {
      expect(upload.url).toContain('/api/jobs/6/survey-sessions/session-1/media');
      expect(upload.body.get('itemId')).toBe('42');
      expect(upload.body.get('kind')).toBe(index === 0 || scope === 'unit-photo-failed' ? 'PHOTO' : 'MARKUP');
      expect(upload.body.get('floorId')).toBe('B1');
      expect(upload.body.get('unitId')).toBe(unitScoped ? 'B1-01' : null);
      expect(JSON.parse(String(upload.body.get('metadata')))).toMatchObject({
        floorCode: 'B1',
        ...(unitScoped ? { unitId: 'B1-01' } : {}),
      });
      expect(upload.body.get('file')).toBeInstanceOf(Blob);
    }
    const [photo] = await mediaRepo.forItem(job.jobRef!, {
      sectionKey: scope === 'other-floor' ? 'external' : 'internal',
      itemCode: 'session-session-1-item-42', floorCode: 'B1',
      unitId: unitScoped ? 'unit-1' : undefined,
    });
    expect(photo.markup?.objects).toEqual([expect.objectContaining({ kind: 'block', blockType: 'bfd' })]);
    expect(photo.originalBlob).toEqual(original.originalBlob);
    if (scope === 'unit-conflict' || scope === 'unit-photo-failed') expect(photo.syncStatus).toBe('failed');
    expect(photo.originalUploaded).toBe(scope === 'unit-photo-failed' ? undefined : true);
    page.unmount();
    store.dispatch(surveyorApi.util.resetApiState());
    renderPage(store);
    await openStep(new RegExp(section.title));
    expect(await screen.findByText(/1 photo attached/)).toBeTruthy();
    expect(uploads).toHaveLength(2);
    if (scope !== 'unit-photo-failed') {
      fireEvent.click(screen.getByRole('button', { name: 'Edit markup for Scoped photo' }));
      await findPhotoEditor();
      fireEvent.click(screen.getByRole('button', { name: 'Save markup & Use Photo' }));
      await waitFor(() => expect(uploads).toHaveLength(3));
      expect(uploads[2].body.get('kind')).toBe('MARKUP');
      expect(uploads.filter((upload) => upload.body.get('kind') === 'PHOTO')).toHaveLength(1);
      if (scope === 'unit-conflict') {
        expect((await screen.findByRole('alert')).textContent).toContain('A markup already exists for this photo.');
      } else {
        await waitFor(() => expect(screen.queryByRole('heading', { level: 1, name: 'Photo Markup Editor' })).toBeNull());
      }
    }
  });

  it('captures and reloads NBN plan photos using the survey media endpoint', async () => {
    const data = survey();
    data.sections.push({
      id: 6, code: 'NBN_DESIGN', title: 'NBN Design Inputs', sortOrder: 6,
      repeatPerFloor: false, isCompleted: false,
      items: [
        { id: 118, sectionId: 6, code: 'DESIGN', prompt: 'Design notes', answerType: 'TEXT',
          isRequired: false, minPhotos: 0, flagOn: null, sortOrder: 1,
          responseValue: 'Recorded', isAnswered: true, isFlagged: false, note: null },
        { id: 119, sectionId: 6, code: 'RELEVANT_PLAN_UPLOADS', prompt: 'Relevant plan uploads', answerType: 'PHOTO',
          isRequired: false, minPhotos: 1, flagOn: null, sortOrder: 14,
          responseValue: null, isAnswered: false, isFlagged: false, note: null },
      ],
    });
    URL.createObjectURL = vi.fn(() => 'blob:test');
    URL.revokeObjectURL = vi.fn();
    window.URL.createObjectURL = URL.createObjectURL;
    window.URL.revokeObjectURL = URL.revokeObjectURL;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(imageUtils, 'loadImage').mockResolvedValue({
      element: document.createElement('img'), width: 1200, height: 800, dispose: vi.fn(),
    });
    const uploads: { url: string; body: FormData }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/media') && init?.method === 'POST' && init.body instanceof FormData) {
        uploads.push({ url, body: init.body });
        return Response.json({ id: 1 });
      }
      return Response.json(data);
    }));
    const store = makeStore();
    const page = renderPage(store);
    await openStep(/NBN Design Inputs/);
    expect(screen.getByText('1 of 2 answered')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Pre-flight Validation3 items outstanding/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add photo for Design notes' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add photo for Relevant plan uploads' }));
    fireEvent.change(screen.getByLabelText('Choose photo file'), {
      target: { files: [new File(['plan'], 'plan.jpg', { type: 'image/jpeg' })] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Use Photo' }));
    await findPhotoEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel markup' }));
    expect(await screen.findByText(/1 photo attached/)).toBeTruthy();
    expect(await screen.findByText('2 of 2 answered')).toBeTruthy();
    expect(await screen.findByRole('button', { name: /Pre-flight Validation2 items outstanding/ })).toBeTruthy();
    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0].url).toContain('/api/jobs/6/survey-sessions/session-1/media');
    expect(uploads[0].body.get('itemId')).toBe('119');
    const [photo] = await mediaRepo.forItem(job.jobRef!, { sectionKey: 'nbnDesign', itemCode: 'item-119' });
    expect(photo.context.tag).toBe('NBN Design Inputs · RELEVANT_PLAN_UPLOADS');

    page.unmount();
    store.dispatch(surveyorApi.util.resetApiState());
    renderPage(store);
    await openStep(/NBN Design Inputs/);
    expect(await screen.findByText(/1 photo attached/)).toBeTruthy();
    expect(await screen.findByText('2 of 2 answered')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo for Relevant plan uploads' }));
    expect(await screen.findByText('1 of 2 answered')).toBeTruthy();
    expect(await screen.findByRole('button', { name: /Pre-flight Validation3 items outstanding/ })).toBeTruthy();
  });

  it('disables NBN plan photo capture on a submitted survey', async () => {
    const data = survey();
    data.status = 'Submitted';
    data.sections.push({
      id: 6, code: 'NBN_DESIGN', title: 'NBN Design Inputs', sortOrder: 6,
      repeatPerFloor: false, isCompleted: false,
      items: [{
        id: 119, sectionId: 6, code: 'RELEVANT_PLAN_UPLOADS', prompt: 'Relevant plan uploads', answerType: 'PHOTO',
        isRequired: false, minPhotos: 1, flagOn: null, sortOrder: 14,
        responseValue: null, isAnswered: false, isFlagged: false, note: null,
      }],
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    await openStep(/NBN Design Inputs/);
    expect(screen.getByRole('button', { name: 'Add photo for Relevant plan uploads' })).toHaveProperty('disabled', true);
  });

  it('marks a fully answered card complete even when the server completion flag is stale', async () => {
    const data = survey();
    data.sections[0].items = [data.sections[0].items[0]];
    Object.assign(data.sections[0].items[0], { answerType: 'TEXT', responseValue: 'Recorded', isAnswered: true });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    const card = (await findStep(/WHS Check/)).closest('section')!;
    expect(within(card).getByText('1 of 1 answered')).toBeTruthy();
    expect(within(card).getByText('Completed')).toBeTruthy();
    expect(card.getAttribute('data-status')).toBe('complete');
    fireEvent.click(screen.getByRole('switch', { name: 'Network' }));
    fireEvent.click(within(card).getByRole('button', { name: /WHS Check/ }));
    const answer = screen.getByRole('textbox', { name: /^PPE confirmed/ });
    fireEvent.change(answer, { target: { value: '' } });
    expect(card.getAttribute('data-status')).not.toBe('complete');
    expect(within(card).getByText('0 of 1 answered')).toBeTruthy();
    fireEvent.change(answer, { target: { value: 'Updated' } });
    expect(card.getAttribute('data-status')).toBe('complete');
    expect(within(card).getByText('Completed')).toBeTruthy();
  });

  it('shows a repeat-floor step completed by the backend, counting saved unit answers and photos', async () => {
    const data = survey();
    const section = data.sections[1];
    section.isCompleted = true;
    section.floorItems = [{ ...section.items[0], id: 42, answerType: 'PHOTO', prompt: 'Floor photo' }];
    await backendSurveyRepo.receive('7', job.jobRef!, data);
    await backendSurveyRepo.saveLocalUnits('7', job.jobRef!, {
      sessionId: data.sessionId, sectionId: section.id,
      floors: [{ code: 'GF', name: 'Ground floor', kind: 'above' }],
      units: [{ id: 'gf-unit', label: 'GF-01', floorCode: 'GF',
        answers: { 41: { itemId: 41, value: 'Recorded', note: '', isFlagged: false } } }],
    });
    await mediaRepo.addOriginal({
      id: 'floor-photo', jobRef: job.jobRef!, kind: 'photo', mimeType: 'image/jpeg',
      context: { sectionKey: 'internal', itemCode: 'session-session-1-item-42', floorCode: 'GF' },
      capturedAt: '2026-01-01T00:00:00Z', capturedBy: 'Surveyor', durationSec: null,
      originalBlob: new Blob(['photo'], { type: 'image/jpeg' }),
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    const step = await findStep(/Internal Network/);
    await waitFor(() => expect(step.textContent).toContain('Completed'));
    showStep(step);
    expect(screen.getByText('2 of 2 answered')).toBeTruthy();
  });

  it('does not send a step again on Next once its answers are auto-saved', async () => {
    const data = survey();
    const requests: SurveyCardAnswers[][] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/answers') && init?.method === 'PUT') {
        const cards = JSON.parse(String(init.body)) as SurveyCardAnswers[];
        requests.push(cards);
        acceptCards(data, cards);
      }
      return Response.json(data);
    }));
    renderPage(makeStore());
    await openStep(/WHS Check/);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'Yes' }));
    await waitFor(() => expect(requests).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await findCurrentStep(/Internal Network/)).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(requests).toHaveLength(1);
  });

  it('does not send answers the server refused again until they change', async () => {
    const data = survey();
    data.sections[1].repeatPerFloor = false;
    const requests: SurveyCardAnswers[][] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/answers') && init?.method === 'PUT') {
        const cards = JSON.parse(String(init.body)) as SurveyCardAnswers[];
        requests.push(cards);
        if (cards[0].sectionId === 1) return Response.json({ message: 'Photo evidence required' }, { status: 422 });
        acceptCards(data, cards);
      }
      return Response.json(data);
    }));
    renderPage(makeStore());
    await openStep(/WHS Check/);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'Yes' }));
    await waitFor(() => expect(requests).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', false));

    // Next on the refused step sends nothing: the server already refused exactly these answers.
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await findCurrentStep(/Internal Network/)).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', false));
    expect(requests).toHaveLength(1);

    // Next on the following step saves only that step; the refused answers are not sent again after it.
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await findCurrentStep(/Pre-flight Validation/)).toBeTruthy();
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1][0].sectionId).toBe(4);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(requests).toHaveLength(2);

    // Changed answers are sent again, once.
    await openStep(/WHS Check/);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'No' }));
    await waitFor(() => expect(requests).toHaveLength(3));
    expect(requests[2][0].answers.find((answer) => answer.itemId === 11)?.value).toBe('false');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(requests).toHaveLength(3);
  });

  it('saves the selected section before unrelated pending sections', async () => {
    const data = survey();
    data.sections[1].repeatPerFloor = false;
    data.sections.push({ id: 9, code: 'SIGN_OFF', title: 'Sign off', sortOrder: 3, repeatPerFloor: false, isCompleted: false, items: [] });
    const requests: { url: string; body: SurveyCardAnswers[] }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT' && url.endsWith('/answers')) {
        const body = JSON.parse(String(init.body)) as SurveyCardAnswers[];
        requests.push({ url, body });
        acceptCards(data, body);
      }
      return Response.json(data);
    }));
    renderPage(makeStore());
    await openStep(/Internal Network/);
    await backendSurveyRepo.edit('7', job.jobRef!, 1, { itemId: 11, value: 'true', isFlagged: false, note: '' });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(requests.length).toBeGreaterThan(0));
    expect(requests[0]).toEqual({
      url: '/api/jobs/6/survey-sessions/session-1/sections/4/answers',
      body: [{ sectionId: 4, answers: [{ itemId: 41, value: '', isFlagged: false, note: '' }] }],
    });
  });

  it.each([
    { status: 'NotStarted', cachedUserId: '7', cachedJobId: 6, expected: 'in_progress' },
    { status: 'Returned', cachedUserId: '7', cachedJobId: 6, expected: 'returned' },
    { status: 'Submitted', cachedUserId: '7', cachedJobId: 6, expected: 'submitted' },
    { status: 'pending_qc', cachedUserId: '7', cachedJobId: 6, expected: 'submitted' },
    { status: 'Approved', cachedUserId: '7', cachedJobId: 6, expected: 'submitted' },
    { status: 'NotStarted', cachedUserId: '8', cachedJobId: 6, expected: 'not_started' },
    { status: 'NotStarted', cachedUserId: '7', cachedJobId: 99, expected: 'not_started' },
  ])('reconciles $status with saved survey state for user $cachedUserId and job $cachedJobId after reload', async ({
    status, cachedUserId, cachedJobId, expected,
  }) => {
    await backendSurveyRepo.receive(cachedUserId, job.jobRef!, { ...survey(), jobId: cachedJobId });
    const row = { id: 6, jobRef: job.jobRef, siteName: job.siteName, siteAddress: job.address, status, scheduledDate: null };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/jobs') return Response.json([row]);
      if (url === '/api/job/6') return Response.json(row);
      throw new Error(`Unexpected request: ${url}`);
    }));

    const fresh = makeStore();
    const list = await fresh.dispatch(surveyorApi.endpoints.getSurveyorJobs.initiate()).unwrap();
    const detail = await fresh.dispatch(surveyorApi.endpoints.getSurveyorJob.initiate(job.jobRef!)).unwrap();
    if (expected === 'submitted') {
      expect(list.jobs).toHaveLength(0);
    } else {
      expect(list.jobs[0].status).toBe(expected);
    }
    expect(detail.status).toBe(expected);
    expect(detail.surveyStarted).toBe(expected !== 'not_started');
    if (expected !== 'submitted') render(<MemoryRouter><SurveyorJobCard job={list.jobs[0]} /></MemoryRouter>);
    if (expected === 'in_progress') {
      expect(screen.getByText('In Progress')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Continue Survey for Test Site' })).toBeTruthy();
    }
    fresh.dispatch(baseApi.util.resetApiState());
    fresh.dispatch(surveyorApi.util.resetApiState());
  });

  it('moves an accepted submission to Pending QC and removes it from surveyor jobs', async () => {
    let submitted = false;
    const row = {
      id: 6, jobRef: job.jobRef, siteName: job.siteName, siteAddress: job.address,
      status: 'in_progress', scheduledDate: null,
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/survey-sessions/session-1/submit')) {
        submitted = true;
        return Response.json({ jobRef: job.jobRef, status: 'pending_qc', submittedAt: '2026-12-11T00:00:00Z' });
      }
      if (url === '/api/jobs') return Response.json([{ ...row, status: submitted ? 'pending_qc' : row.status }]);
      throw new Error(`Unexpected request: ${url}`);
    }));

    const store = makeStore();
    await store.dispatch(surveyorApi.endpoints.submitBackendSurvey.initiate({
      jobId: 6, sessionId: 'session-1', userId: '7', jobRef: job.jobRef!,
    })).unwrap();
    const managerJobs = await store.dispatch(baseApi.endpoints.getJobs.initiate(undefined, { forceRefetch: true })).unwrap();
    const surveyorJobs = await store.dispatch(surveyorApi.endpoints.getSurveyorJobs.initiate(undefined, { forceRefetch: true })).unwrap();

    expect(managerJobs.jobs[0].status).toBe('pending_qc');
    expect(surveyorJobs.jobs).toHaveLength(0);
    store.dispatch(baseApi.util.resetApiState());
    store.dispatch(surveyorApi.util.resetApiState());
  });

  it('refreshes an already-cached job list and overview after opening a survey', async () => {
    const row = { id: 6, jobRef: job.jobRef, siteName: job.siteName, siteAddress: job.address, status: 'NotStarted', scheduledDate: null };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/jobs') return Response.json([row]);
      if (url === '/api/job/6') return Response.json(row);
      return Response.json(survey());
    }));
    const store = makeStore();
    await store.dispatch(surveyorApi.endpoints.getSurveyorJobs.initiate()).unwrap();
    await store.dispatch(surveyorApi.endpoints.getSurveyorJob.initiate(job.jobRef!)).unwrap();
    expect(surveyorApi.endpoints.getSurveyorJobs.select()(store.getState()).data?.jobs[0].status).toBe('not_started');

    renderPage(store);
    await waitFor(() => {
      expect(surveyorApi.endpoints.getSurveyorJobs.select()(store.getState()).data?.jobs[0].status).toBe('in_progress');
      expect(surveyorApi.endpoints.getSurveyorJob.select(job.jobRef!)(store.getState()).data?.surveyStarted).toBe(true);
    });
    store.dispatch(baseApi.util.resetApiState());
    store.dispatch(surveyorApi.util.resetApiState());
  });

  it('answers BFD counts from a 1–5 list, or a number typed after choosing Other', async () => {
    const data = survey();
    data.sections.push({
      id: 2, code: 'BFD_WIZARD', title: 'BFD Selection Wizard', sortOrder: 2,
      repeatPerFloor: false, isCompleted: false,
      items: [
        { id: 19, sectionId: 2, code: 'P2P', prompt: 'Potential business (P2P) locations?', answerType: 'TEXT',
          isRequired: false, minPhotos: 0, flagOn: null, sortOrder: 4, responseValue: null,
          isAnswered: false, isFlagged: false, note: null },
        { id: 20, sectionId: 2, code: 'OTHER', prompt: 'Optional field', answerType: 'TEXT',
          isRequired: false, minPhotos: 0, flagOn: null, sortOrder: 5, responseValue: null,
          isAnswered: false, isFlagged: false, note: null },
      ],
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    await openStep(/BFD Selection Wizard/);

    const p2p = screen.getByRole('combobox', { name: /^Potential business \(P2P\) locations\?\s*\*$/ });
    const optional = screen.getByRole('combobox', { name: /^Optional field\s*\*$/ });
    expect(p2p.getAttribute('aria-required')).toBe('true');
    expect(optional.getAttribute('aria-required')).toBe('true');

    fireEvent.click(optional);
    fireEvent.click(screen.getByRole('option', { name: '4' }));
    fireEvent.click(p2p);
    expect(screen.getAllByRole('option').map((option) => option.textContent))
      .toEqual(['1', '2', '3', '4', '5', 'Other (please specify)']);
    fireEvent.click(screen.getByRole('option', { name: 'Other (please specify)' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Potential business (P2P) locations? (other number)' }), { target: { value: '12' } });
    fireEvent.keyDown(screen.getByRole('textbox', { name: /other number/ }), { key: 'Enter' });

    expect(p2p.textContent).toBe('12');
    expect(optional.textContent).toBe('4');
    await waitFor(async () => {
      const saved = await backendSurveyRepo.get('7', 'MDU-000006');
      expect(saved?.pending['2:19']?.value).toBe('12');
      expect(saved?.pending['2:20']?.value).toBe('4');
    });
  });

  it('answers the NBN Design site counts from the 1–5 list and keeps other NBN questions as text', async () => {
    const data = survey();
    const nbnItem = (id: number, prompt: string, isRequired: boolean, responseValue: string | null = null): SurveyItem => ({
      id, sectionId: 6, code: `NBN_${id}`, prompt, answerType: 'TEXT', isRequired, minPhotos: 0, flagOn: null,
      sortOrder: id, responseValue, isAnswered: responseValue !== null, isFlagged: false, note: null,
    });
    data.sections.push({
      id: 6, code: 'NBN_DESIGN', title: 'NBN Design Inputs', sortOrder: 6,
      repeatPerFloor: false, isCompleted: false,
      items: [
        nbnItem(1, 'Floors (Above Ground)', true),
        nbnItem(2, 'Basement levels', true),
        nbnItem(3, 'Total EUP (letterbox)', true, '22'),
        nbnItem(4, 'Common areas', false),
        nbnItem(5, 'Business / P2P', false),
        nbnItem(6, 'Design notes', false),
      ],
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    await openStep(/NBN Design Inputs/);

    for (const name of [/^Floors \(Above Ground\)\s*\*$/, /^Basement levels\s*\*$/, /^Total EUP \(letterbox\)\s*\*$/, /^Common areas$/, /^Business \/ P2P$/]) {
      expect(screen.getByRole('combobox', { name })).toBeTruthy();
    }
    expect(screen.queryByRole('combobox', { name: /Design notes/ })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Design notes' })).toBeTruthy();
    // A saved count above 5 shows as itself.
    const eup = screen.getByRole('combobox', { name: /^Total EUP \(letterbox\)\s*\*$/ });
    expect(eup.textContent).toBe('22');

    const floors = screen.getByRole('combobox', { name: /^Floors \(Above Ground\)\s*\*$/ });
    fireEvent.click(floors);
    fireEvent.click(screen.getByRole('option', { name: '5' }));
    const commonAreas = screen.getByRole('combobox', { name: 'Common areas' });
    fireEvent.click(commonAreas);
    fireEvent.click(screen.getByRole('option', { name: 'Other (please specify)' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Common areas (other number)' }), { target: { value: '9' } });
    fireEvent.keyDown(screen.getByRole('textbox', { name: /other number/ }), { key: 'Enter' });

    expect(floors.textContent).toBe('5');
    expect(commonAreas.textContent).toBe('9');
    await waitFor(async () => {
      const saved = await backendSurveyRepo.get('7', 'MDU-000006');
      expect(saved?.pending['6:1']?.value).toBe('5');
      expect(saved?.pending['6:4']?.value).toBe('9');
    });
  });

  it('labels required text, choices and photos consistently while excluding optional questions', async () => {
    const data = survey();
    data.sections[0].code = 'EXTERNAL_NETWORK';
    data.sections[0].title = 'External Network';
    const makeItem = (id: number, prompt: string, answerType: string, isRequired: boolean): SurveyItem => ({
      id, sectionId: 1, code: `ITEM_${id}`, prompt, answerType, isRequired, minPhotos: 0,
      flagOn: null, sortOrder: id, responseValue: null, isAnswered: false, isFlagged: false, note: null,
      ...(answerType === 'DROPDOWN' ? { choiceOptions: [{ value: 'A', label: 'Option A' }] } : {}),
    });
    data.sections[0].items = [
      makeItem(101, 'Required text', 'TEXT', true),
      makeItem(102, 'Optional text', 'TEXT', false),
      makeItem(103, 'Required yes no', 'YES_NO', true),
      makeItem(104, 'Optional yes no', 'YES_NO', false),
      makeItem(105, 'Required yes no na', 'YES_NO_NA', true),
      makeItem(106, 'Optional yes no na', 'YES_NO_NA', false),
      makeItem(107, 'Required dropdown', 'DROPDOWN', true),
      makeItem(108, 'Optional dropdown', 'DROPDOWN', false),
      makeItem(109, 'Required photo', 'PHOTO', true),
      makeItem(110, 'Optional photo', 'PHOTO', false),
    ];
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    await openStep(/External Network/);

    const requiredText = screen.getByRole('textbox', { name: /^Required text\s*\*$/ });
    const optionalText = screen.getByRole('textbox', { name: 'Optional text' });
    expect(requiredText.getAttribute('aria-required')).toBe('true');
    expect(optionalText.getAttribute('aria-required')).not.toBe('true');
    for (const kind of ['yes no', 'yes no na', 'dropdown']) {
      const requiredGroup = screen.getByRole('radiogroup', { name: `Required ${kind}` });
      const optionalGroup = screen.getByRole('radiogroup', { name: `Optional ${kind}` });
      expect(requiredGroup.previousElementSibling?.textContent).toBe(`Required ${kind} *`);
      expect(optionalGroup.previousElementSibling?.textContent).toBe(`Optional ${kind}`);
      expect(requiredGroup.getAttribute('aria-required')).toBe('true');
      expect(optionalGroup.getAttribute('aria-required')).not.toBe('true');
    }
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === 'Required photo *')).toBeTruthy();
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === 'Optional photo')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add photo for Required photo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add photo for Optional photo' })).toBeTruthy();
  });

  it('marks required text subfields independently of optional subfields', async () => {
    const data = survey();
    data.sections[0].code = 'EXTERNAL_NETWORK';
    data.sections[0].title = 'External Network';
    data.sections[0].items = [{
      ...data.sections[0].items[0], prompt: 'Counts', answerType: 'TEXT', options: [
        { key: 'residential', label: 'Residential', type: 'NUMBER', required: true },
        { key: 'commercial', label: 'Commercial', type: 'NUMBER', required: false },
      ],
    }];
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    await openStep(/External Network/);

    expect(screen.getByRole('group', { name: /^Counts\s*\*$/ })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /^Residential\s*\*$/ }).getAttribute('aria-required')).toBe('true');
    expect(screen.getByRole('textbox', { name: 'Commercial' }).getAttribute('aria-required')).not.toBe('true');
  });

  it('keeps the indicator and required semantics on sign-off date and time pickers', async () => {
    const data = survey();
    data.sections.push({
      id: 9, code: 'SIGN_OFF', title: 'Sign off', sortOrder: 3, repeatPerFloor: false, isCompleted: false,
      items: [
        { ...data.sections[0].items[0], id: 91, sectionId: 9, prompt: 'Survey date', answerType: 'TEXT', isRequired: true },
        { ...data.sections[0].items[0], id: 92, sectionId: 9, prompt: 'Survey time', answerType: 'TEXT', isRequired: false },
      ],
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    await openStep(/Sign off/);

    expect(screen.getByRole('textbox', { name: /^Survey date\s*\*$/ }).getAttribute('aria-required')).toBe('true');
    expect(screen.getByRole('textbox', { name: 'Survey time' }).getAttribute('aria-required')).toBe('false');
  });

  it('preflight Fix navigates to a required choice with the indicator', async () => {
    const data = survey();
    data.sections = [{
      ...data.sections[0], id: 2, code: 'BFD_WIZARD', title: 'BFD Selection Wizard',
      items: [{ ...data.sections[0].items[0], id: 21, sectionId: 2, prompt: 'Pathway choice', answerType: 'YES_NO' }],
    }];
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    await openStep(/Pre-flight Validation/);
    fireEvent.click(screen.getByRole('button', { name: 'Fix: Pathway choice' }));
    const choice = screen.getByRole('radiogroup', { name: 'Pathway choice' });
    const prompt = choice.previousElementSibling as HTMLElement;
    expect(prompt.textContent).toBe('Pathway choice *');
    const scroll = vi.fn();
    prompt.scrollIntoView = scroll;
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' }));
    expect(document.activeElement).toBe(within(choice).getByRole('radio', { name: 'Yes' }));
  });

  it('shows required and optional internal unit and floor questions in headers and controls', async () => {
    const data = survey();
    const makeItem = (id: number, prompt: string, required: boolean): SurveyItem => ({
      ...data.sections[1].items[0], id, code: `ITEM_${id}`, prompt, isRequired: required, sortOrder: id,
    });
    data.sections[1].unitItems = [makeItem(41, 'Unit required', true), makeItem(42, 'Unit optional', false)];
    data.sections[1].floorItems = [makeItem(43, 'Floor required', true), makeItem(44, 'Floor optional', false)];
    data.sections[1].items = [];
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    await openStep(/Internal Network/);
    configureFloor('B1');

    for (const scope of ['Unit', 'Floor']) {
      for (const required of [true, false]) {
        const prompt = `${scope} ${required ? 'required' : 'optional'}`;
        const question = screen.getByRole('region', { name: prompt });
        const label = required ? new RegExp(`^${prompt}\\s*\\*$`) : prompt;
        expect(within(question).getByRole('heading', { name: label })).toBeTruthy();
        const input = within(question).getByRole('textbox', { name: prompt });
        expect(input.getAttribute('aria-required') === 'true').toBe(required);
        const toggle = within(question).getByRole('button', { name: `Collapse ${prompt}` });
        fireEvent.click(toggle);
        expect(within(question).getByRole('heading', { name: label })).toBeTruthy();
        expect(within(question).queryByRole('textbox', { name: prompt })).toBeNull();
        fireEvent.click(within(question).getByRole('button', { name: `Expand ${prompt}` }));
        expect(within(question).getByRole('textbox', { name: prompt })).toBeTruthy();
      }
    }
  });

  it('renders shared unit questions per unit before Add Unit and per-floor questions', async () => {
    const data = survey();
    data.sections[1].items = [];
    const question = (id: number, repeatScope: 'UNIT' | 'FLOOR', code: string, prompt: string, sortOrder: number) => ({
      id, sectionId: 4, repeatScope, code, prompt, answerType: 'TEXT', options: null,
      isRequired: true, minPhotos: 0, flagOn: null, sortOrder,
    });
    const questionnaire = {
      sections: data.sections.map(({ items, ...section }) => section.id === 4
        ? {
          ...section,
          questions: [],
          floorQuestions: [question(42, 'FLOOR', 'FLOOR_QUESTION', 'Floor question', 12)],
          unitQuestions: [question(32, 'UNIT', 'UNIT_QUESTION', 'Unit question', 2)],
        }
        : { ...section, questions: items }),
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/survey-start')) return Response.json({
        jobId: data.jobId, sessionId: data.sessionId, status: data.status,
      });
      if (url.endsWith('/questionnaire')) return Response.json(questionnaire);
      if (url.endsWith('/responses')) return Response.json({ responses: [] });
      return Response.json(data);
    }));

    renderPage(makeStore());
    await openStep(/Internal Network/);
    fireEvent.click(screen.getByRole('switch', { name: 'Network' }));
    configureFloor('B1');

    const firstUnit = screen.getByRole('region', { name: 'Unit B1-01' });
    expect(within(firstUnit).getByRole('heading', { name: 'Unit B1-01' })).toBeTruthy();
    const unitQuestion = within(firstUnit).getByRole('textbox', { name: /^Unit question/ });
    const addUnit = screen.getByRole('button', { name: '+ Add Unit' });
    const floorQuestion = screen.getByRole('textbox', { name: /^Floor question/ });
    expect(unitQuestion.compareDocumentPosition(addUnit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(addUnit.compareDocumentPosition(floorQuestion) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.change(unitQuestion, { target: { value: 'B1 unit answer' } });
    fireEvent.change(floorQuestion, { target: { value: 'B1 floor answer' } });
    fireEvent.click(addUnit);
    expect(within(screen.getByRole('region', { name: 'Unit B1-02' }))
      .getByRole('textbox', { name: /^Unit question/ })).toHaveProperty('value', '');
    expect(within(screen.getByRole('region', { name: 'Unit B1-02' }))
      .getByRole('heading', { name: 'Unit B1-02' })).toBeTruthy();

    configureFloor('GF');
    expect(within(screen.getByRole('region', { name: 'Unit GF-01' }))
      .getByRole('textbox', { name: /^Unit question/ })).toHaveProperty('value', '');
    expect(screen.getByRole('textbox', { name: /^Floor question/ })).toHaveProperty('value', '');

    fireEvent.click(screen.getByRole('tab', { name: /B1/ }));
    expect(within(screen.getByRole('region', { name: 'Unit B1-01' }))
      .getByRole('textbox', { name: /^Unit question/ })).toHaveProperty('value', 'B1 unit answer');
    expect(screen.getByRole('textbox', { name: /^Floor question/ })).toHaveProperty('value', 'B1 floor answer');
  });

  it('renders and saves YES_NO and DROPDOWN internal unit questions', async () => {
    const data = survey();
    data.sections[1].items = [];
    data.sections.push({
      id: 9, code: 'SIGN_OFF', title: 'Sign off', sortOrder: 3, repeatPerFloor: false, isCompleted: false, items: [],
    });
    const internalQuestions = [
      {
        id: 45, sectionId: 4, repeatScope: 'UNIT', code: 'unit.existingIcd',
        question: 'Existing ICD / NTD at entry if present', answerType: 'YES_NO',
        options: ['Yes', 'No'], isRequired: false, minPhotos: 0, flagOn: null, sortOrder: 1,
      },
      {
        id: 46, sectionId: 4, repeatScope: 'UNIT', code: 'unit.doorEntry',
        question: 'Door-entry pathway', answerType: 'DROPDOWN',
        options: ['Conduit', 'Cavity', 'Surface mount'], isRequired: true, minPhotos: 0, flagOn: null, sortOrder: 2,
      },
    ];
    data.sections[1].unitItems = internalQuestions.map((question) => ({
      id: question.id, sectionId: 4, code: question.code, prompt: question.question,
      answerType: question.answerType, isRequired: question.isRequired, options: null,
      minPhotos: question.minPhotos, flagOn: question.flagOn, sortOrder: question.sortOrder,
      responseValue: null, isAnswered: false, isFlagged: false, note: null,
    }));
    const questionnaire = {
      sections: data.sections.map(({ items, ...section }) => section.id === 4
        ? { ...section, questions: [], unitQuestions: internalQuestions }
        : { ...section, questions: items }),
    };
    const requests: SurveyCardAnswers[][] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/questionnaire')) return Response.json(questionnaire);
      if (url.endsWith('/survey-start')) return Response.json({
        jobId: data.jobId, sessionId: data.sessionId, status: data.status,
      });
      if (url.endsWith('/responses')) return Response.json({ responses: [] });
      if (init?.method === 'PUT' && url.endsWith('/answers')) {
        const cards = JSON.parse(String(init.body)) as SurveyCardAnswers[];
        requests.push(cards);
        acceptCards(data, cards.map((card) => ({
          ...card,
          answers: card.answers.map(({ floorId, ...answer }) => ({
            ...answer,
            ...(floorId ? { floorCode: floorId } : {}),
          })),
        })));
        data.sections[1].savedAnswers = data.sections[1].savedAnswers?.map((answer) =>
          answer.itemId === 45 ? { ...answer, value: 'NO' } : answer);
      }
      return Response.json(data);
    }));

    renderPage(makeStore());
    await openStep(/Internal Network/);
    configureFloor('B1');

    const unit = screen.getByRole('region', { name: 'Unit B1-01' });
    const existingIcd = within(unit).getByRole('radiogroup', { name: 'Existing ICD / NTD at entry if present' });
    fireEvent.click(within(existingIcd).getByRole('radio', { name: 'No' }));
    expect(within(existingIcd).queryByRole('radio', { name: 'N/A' })).toBeNull();
    const pathway = within(unit).getByRole('radiogroup', { name: 'Door-entry pathway' });
    fireEvent.click(within(pathway).getByRole('radio', { name: 'Cavity' }));
    expect(screen.queryByText(/unsupported answer type/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0][0].answers).toEqual([
      expect.objectContaining({ itemId: 45, value: 'false', floorId: 'B1', unitId: 'B1-01' }),
      expect.objectContaining({ itemId: 46, value: 'Cavity', floorId: 'B1', unitId: 'B1-01' }),
    ]);
  });

  it('shows each floor’s answered floor questions, including saved and removed photos', async () => {
    const data = survey();
    const section = data.sections[1];
    section.unitItems = section.items;
    section.items = [];
    section.floorItems = [
      { ...section.unitItems[0], id: 42, prompt: 'Floor condition' },
      { ...section.unitItems[0], id: 43, prompt: 'Floor photo', answerType: 'PHOTO', minPhotos: 1 },
    ];
    await backendSurveyRepo.receive('7', 'MDU-000006', data);
    await backendSurveyRepo.saveLocalUnits('7', 'MDU-000006', {
      sessionId: data.sessionId, sectionId: section.id,
      floors: [
        { code: 'GF', name: 'Ground floor', kind: 'above' },
        { code: 'B1', name: 'Basement 1', kind: 'basement' },
      ],
      units: [
        { id: 'gf-unit', label: 'GF-01', floorCode: 'GF', answers: {} },
        { id: 'b1-unit', label: 'B1-01', floorCode: 'B1', answers: {} },
      ],
      floorAnswers: { B1: { 42: { itemId: 42, value: 'Recorded', note: '', isFlagged: false } } },
    });

    await mediaRepo.addOriginal({
      id: 'floor-photo', jobRef: job.jobRef!, kind: 'photo', mimeType: 'image/jpeg',
      context: { sectionKey: 'internal', itemCode: 'session-session-1-item-43', floorCode: 'B1' },
      capturedAt: '2026-01-01T00:00:00Z', capturedBy: 'Surveyor', durationSec: null,
      originalBlob: new Blob(['photo'], { type: 'image/jpeg' }),
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(imageUtils, 'loadImage').mockResolvedValue({
      element: document.createElement('img'), width: 1200, height: 800, dispose: vi.fn(),
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    const store = makeStore();
    const page = renderPage(store);
    await openStep(/Internal Network/);
    const gf = screen.getByRole('tab', { name: /^GF/ });
    const b1 = screen.getByRole('tab', { name: /^B1/ });
    await waitFor(() => {
      expect(gf.textContent).toBe('GF0/2');
      expect(b1.textContent).toBe('B12/2');
    });

    fireEvent.change(screen.getByRole('textbox', { name: /^Floor condition/ }), { target: { value: 'Good' } });
    expect(gf.textContent).toBe('GF1/2');
    fireEvent.change(within(screen.getByRole('region', { name: 'Unit GF-01' }))
      .getByRole('textbox', { name: /^Floor entry/ }), { target: { value: 'Unit answer' } });
    expect(gf.textContent).toBe('GF1/2');
    expect(screen.getByRole('tab', { name: /^GF/, description: '1 of 2 floor questions answered' })).toBe(gf);
    fireEvent.click(screen.getByRole('button', { name: 'Add photo for Floor photo' }));
    fireEvent.change(screen.getByLabelText('Choose photo file'), {
      target: { files: [new File(['photo'], 'floor.jpg', { type: 'image/jpeg' })] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Use Photo' }));
    await findPhotoEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel markup' }));
    await waitFor(() => expect(gf.textContent).toBe('GF2/2'));

    fireEvent.click(b1);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove photo for Floor photo' }));
    await waitFor(() => expect(b1.textContent).toBe('B11/2'));
    await waitFor(async () => expect((await backendSurveyRepo.get('7', job.jobRef!))
      ?.localUnitDraft?.floorAnswers?.GF?.[42]?.value).toBe('Good'));

    page.unmount();
    store.dispatch(surveyorApi.util.resetApiState());
    renderPage(store);
    await openStep(/Internal Network/);
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /^GF/ }).textContent).toBe('GF2/2');
      expect(screen.getByRole('tab', { name: /^B1/ }).textContent).toBe('B11/2');
    });
  });

  it('uploads a floor plan from the Floor Plans card without per-question photo actions', async () => {
    const data = survey();
    const section = data.sections[1];
    section.code = 'FLOOR_PLANS';
    section.title = 'Floor Plans, Equipment Blocks & Calibration';
    section.items = [
      { ...section.items[0], id: 42, prompt: 'Floor condition' },
      { ...section.items[0], id: 43, prompt: 'Floor photo', answerType: 'PHOTO', minPhotos: 1 },
    ];
    URL.createObjectURL = vi.fn(() => 'blob:test');
    URL.revokeObjectURL = vi.fn();
    window.URL.createObjectURL = URL.createObjectURL;
    window.URL.revokeObjectURL = URL.revokeObjectURL;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(imageUtils, 'loadImage').mockResolvedValue({
      element: document.createElement('img'), width: 1200, height: 800, dispose: vi.fn(),
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));

    renderPage(makeStore());
    await openStep(/Floor Plans, Equipment Blocks & Calibration/);
    configureFloor('B1');

    expect(screen.getByRole('button', { name: /Upload or capture floor plan/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ Add plan / photo' })).toBeTruthy();
    const questions = screen.getByRole('region', { name: 'Floor B1 questions' });
    expect(within(questions).getByRole('textbox', { name: /^Floor condition/ })).toBeTruthy();
    expect(within(questions).getByRole('heading', { name: /^Floor photo/ })).toBeTruthy();
    expect(within(questions).queryByRole('button', { name: /^Add photo for/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '+ Add plan / photo' }));
    fireEvent.change(screen.getByLabelText('Choose photo file'), {
      target: { files: [new File(['plan'], 'floor-plan.jpg', { type: 'image/jpeg' })] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Use Photo' }));
    await findPhotoEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel markup' }));
    await screen.findByText('Original photo · RAW');

    await waitFor(async () => {
      const plans = await mediaRepo.forItem(job.jobRef!, {
        sectionKey: 'floorPlans',
        itemCode: 'floorPlan',
        floorCode: 'B1',
      });
      expect(plans).toHaveLength(1);
      expect(plans[0].kind).toBe('photo');
    });
  });

  it.each(['Submitted', 'Approved'])('keeps floor configuration available when the survey is %s', async (status) => {
    const data = { ...survey(), status };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    const store = makeStore();
    const page = renderPage(store);
    await openStep(/Internal Network/);
    const button = screen.getByRole('button', { name: /Configure floors/ });
    expect(button.matches(':disabled')).toBe(false);
    configureFloor('L1');
    await waitFor(async () => expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.localUnitDraft?.floors?.map((floor) => floor.code)).toEqual(['L1']));
    configureFloor('GF');
    fireEvent.click(screen.getByRole('tab', { name: /L1/ }));
    expect(screen.getByRole('tab', { name: /L1/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText(/Floor configuration can still be edited on this device/)).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Unit L1-01' })).getByRole('textbox', { name: /^Floor entry/ }).matches(':disabled')).toBe(true);
    page.unmount();
    store.dispatch(surveyorApi.util.resetApiState());
    renderPage(store);
    await openStep(/Internal Network/);
    expect(screen.getByRole('tab', { name: /L1/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Configure floors/ }).matches(':disabled')).toBe(false);
  });

  it('sends configured floor counts to site information when floors are saved', async () => {
    const data = survey();
    const floorWrites: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/site-information')) {
        if (init?.method === 'PUT') floorWrites.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return Response.json({});
      }
      return Response.json(data);
    }));
    renderPage(makeStore());
    await openStep(/Internal Network/);
    fireEvent.click(screen.getByRole('button', { name: /Configure floors/ }));
    const dialog = screen.getByRole('dialog', { name: 'Configure floors' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Increase Basements' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Increase Levels' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Increase Levels' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save floors' }));

    await waitFor(() => {
      expect(floorWrites).toContainEqual(expect.objectContaining({
        jobid: 6,
        basementLevels: 1,
        floorsAboveGround: 2,
      }));
    });
  });

  it('creates floors with counters and switches floor cards without mixing answers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(survey())));
    renderPage(makeStore());
    await openStep(/Internal Network/);
    fireEvent.click(screen.getByRole('switch', { name: 'Network' }));
    fireEvent.click(screen.getByRole('button', { name: /Configure floors/ }));
    const dialog = screen.getByRole('dialog', { name: 'Configure floors' });
    expect(within(dialog).getByRole('button', { name: 'Decrease Basements' }).matches(':disabled')).toBe(true);
    expect(within(dialog).getByLabelText('Ground floor count').textContent).toBe('1');
    expect(within(dialog).getByRole('button', { name: 'Increase Ground floor' }).matches(':disabled')).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Increase Basements' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Increase Basements' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Increase Levels' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Increase Levels' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Increase Levels' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Decrease Levels' }));
    expect(within(dialog).getByLabelText('Levels count').textContent).toBe('2');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save floors' }));
    expect(screen.getAllByRole('tab')).toHaveLength(5);
    expect(screen.getAllByRole('tab').map((tab) => tab.id)).toEqual([
      'backend-floor-tab-GF', 'backend-floor-tab-B1', 'backend-floor-tab-B2', 'backend-floor-tab-L1', 'backend-floor-tab-L2',
    ]);
    for (const code of ['GF', 'B1', 'B2', 'L1', 'L2']) {
      fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${code}`) }));
      expect(screen.getByRole('tab', { name: new RegExp(`^${code}`) }).getAttribute('aria-selected')).toBe('true');
      const unit = screen.getByRole('region', { name: `Unit ${code}-01` });
      fireEvent.change(within(unit).getByRole('textbox', { name: /^Floor entry/ }), { target: { value: `${code} answer` } });
    }
    fireEvent.click(screen.getByRole('tab', { name: /^B1/ }));
    expect(within(screen.getByRole('region', { name: 'Unit B1-01' })).getByRole('textbox', { name: /^Floor entry/ })).toHaveProperty('value', 'B1 answer');
    fireEvent.keyDown(screen.getByRole('tab', { name: /^B1/ }), { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: /^B2/ }).getAttribute('aria-selected')).toBe('true');
    expect(within(screen.getByRole('region', { name: 'Unit B2-01' })).getByRole('textbox', { name: /^Floor entry/ })).toHaveProperty('value', 'B2 answer');
  });

  it('retains existing floor names and nonstandard floors when counters change', async () => {
    const data = survey();
    await backendSurveyRepo.receive('7', 'MDU-000006', data);
    await backendSurveyRepo.saveLocalUnits('7', 'MDU-000006', {
      sessionId: data.sessionId, sectionId: 4,
      floors: [{ code: 'L3', name: 'Third floor', kind: 'above' }, { code: 'P1', name: 'Plant room', kind: 'above' }],
      units: [{ id: 'existing', label: 'L3-01', floorCode: 'L3', answers: {
        41: { itemId: 41, value: 'Existing answer', isFlagged: false, note: '' },
      } }],
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    await openStep(/Internal Network/);
    fireEvent.click(screen.getByRole('button', { name: /Configure floors/ }));
    const dialog = screen.getByRole('dialog', { name: 'Configure floors' });
    expect(within(dialog).getByLabelText('Ground floor count').textContent).toBe('0');
    expect(within(dialog).getByText(/other codes are retained/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Increase Levels' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Decrease Levels' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Increase Levels' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save floors' }));
    expect(screen.getByRole('tab', { name: /L3.*Third floor/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /P1.*Plant room/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /L3/ }));
    expect(within(screen.getByRole('region', { name: 'Unit L3-01' })).getByRole('textbox', { name: /^Floor entry/ })).toHaveProperty('value', 'Existing answer');
  });

  it('retains floor changes made while retrying a failed local save', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(survey())));
    renderPage(makeStore());
    await openStep(/Internal Network/);
    fireEvent.click(screen.getByRole('switch', { name: 'Network' }));
    configureFloor('B1');
    await waitFor(async () => expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.localUnitDraft?.floors).toHaveLength(1));
    const save = backendSurveyRepo.saveLocalUnits.bind(backendSurveyRepo);
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(backendSurveyRepo, 'saveLocalUnits')
      .mockRejectedValueOnce(new Error('Storage unavailable'))
      .mockImplementationOnce(async (...args) => { await wait; return save(...args); });
    fireEvent.change(within(screen.getByRole('region', { name: 'Unit B1-01' })).getByRole('textbox', { name: /^Floor entry/ }), {
      target: { value: 'Answer to retain' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Retry local save' }));
    expect(screen.getByRole('button', { name: /Configure floors/ }).matches(':disabled')).toBe(false);
    configureFloor('L2');
    release();
    await waitFor(async () => {
      const draft = (await backendSurveyRepo.get('7', 'MDU-000006'))?.localUnitDraft;
      expect(draft?.floors?.map((floor) => floor.code)).toEqual(['B1', 'L1', 'L2']);
      expect(draft?.units[0].answers[41]?.value).toBe('Answer to retain');
    });
  });

  it('starts without floors and configures only floors added by the surveyor', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(survey())));
    const store = makeStore();
    const page = renderPage(store);
    await openStep(/Internal Network/);
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.getByText(/No floors configured/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Configure floors/ }));
    let dialog = screen.getByRole('dialog', { name: 'Configure floors' });
    expect(within(dialog).getByLabelText('Ground floor count').textContent).toBe('1');
    expect(within(dialog).getByLabelText('Levels count').textContent).toBe('0');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /Configure floors/ }));
    dialog = screen.getByRole('dialog', { name: 'Configure floors' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Increase Levels' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save floors' }));
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(screen.getByRole('tab', { name: /L1/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /L1/ }));
    expect(screen.getByRole('region', { name: 'Unit L1-01' })).toBeTruthy();
    await waitFor(async () => expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.localUnitDraft?.floors?.map((floor) => floor.code)).toEqual(['GF', 'L1']));
    page.unmount();
    store.dispatch(surveyorApi.util.resetApiState());
    renderPage(store);
    await openStep(/Internal Network/);
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(screen.getByRole('tab', { name: /L1/ })).toBeTruthy();
  });

  it('displays previously saved floors in ground, basement, level order', async () => {
    const data = survey();
    await backendSurveyRepo.receive('7', 'MDU-000006', data);
    const floors = [
      { code: 'L2', name: 'Level 2', kind: 'above' as const },
      { code: 'B2', name: 'Basement 2', kind: 'basement' as const },
      { code: 'GF', name: 'Ground floor', kind: 'above' as const },
      { code: 'L1', name: 'Level 1', kind: 'above' as const },
      { code: 'B1', name: 'Basement 1', kind: 'basement' as const },
    ];
    await backendSurveyRepo.saveLocalUnits('7', 'MDU-000006', { sessionId: data.sessionId, sectionId: 4, floors, units: [] });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    await openStep(/Internal Network/);
    expect(screen.getAllByRole('tab').map((tab) => tab.id)).toEqual([
      'backend-floor-tab-GF', 'backend-floor-tab-B1', 'backend-floor-tab-B2', 'backend-floor-tab-L1', 'backend-floor-tab-L2',
    ]);
    expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.localUnitDraft?.floors).toEqual(floors);
  });

  it('allows configuring a new session while retaining an earlier session draft', async () => {
    const old = survey();
    await backendSurveyRepo.receive('7', 'MDU-000006', old);
    await backendSurveyRepo.saveLocalUnits('7', 'MDU-000006', {
      sessionId: old.sessionId, sectionId: 4,
      units: [{ id: 'old', label: 'B1-01', answers: { 41: { itemId: 41, value: 'Old answer', isFlagged: false, note: '' } } }],
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ...old, sessionId: 'session-2' })));
    renderPage(makeStore());
    await openStep(/Internal Network/);
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /Configure floors/ }));
    const dialog = screen.getByRole('dialog', { name: 'Configure floors' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Increase Ground floor' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save floors' }));
    await waitFor(async () => {
      const saved = await backendSurveyRepo.get('7', 'MDU-000006');
      expect(saved?.localUnitDraft?.sessionId).toBe('session-2');
      expect(saved?.archivedUnitDrafts?.[0].units[0].answers[41].value).toBe('Old answer');
    });
    const restored = await backendSurveyRepo.receive('7', 'MDU-000006', old);
    expect(restored.record.localUnitDraft?.units[0].answers[41].value).toBe('Old answer');
    expect(restored.record.archivedUnitDrafts?.some((draft) => draft.sessionId === 'session-2')).toBe(true);
  });

  it('keeps answers local while the network switch is off and syncs them when it is on', async () => {
    const data = survey();
    const requests: string[] = [];
    let connected = true;
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => connected);
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/survey-start')) return Response.json({ jobId: data.jobId, sessionId: data.sessionId, status: data.status });
      if (url.endsWith('/questionnaire')) return Response.json({
        sections: data.sections.map(({ items, ...section }) => ({ ...section, questions: items })),
      });
      if (url.endsWith('/responses')) return Response.json({ responses: [] });
      if (url.endsWith('/answers') && init?.method === 'PUT') {
        requests.push(url);
        acceptCards(data, JSON.parse(String(init.body)));
      }
      return Response.json(data);
    }));
    renderPage(makeStore());
    await openStep(/WHS Check/);
    fireEvent.click(screen.getByRole('switch', { name: 'Network' }));
    expect(screen.getByText('Online')).toBeTruthy();
    expect(screen.getByText(/Network sync is paused/)).toBeTruthy();
    connected = false;
    fireEvent(window, new Event('offline'));
    expect(screen.getByText(/Offline: answers are saved/)).toBeTruthy();
    connected = true;
    fireEvent(window, new Event('online'));
    expect(screen.getByText(/Network sync is paused/)).toBeTruthy();
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'Yes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(async () => expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.pending['1:11']?.value).toBe('true'));
    expect(requests).toHaveLength(0);
    fireEvent.click(screen.getByRole('switch', { name: 'Network' }));
    await waitFor(async () => expect(Object.keys((await backendSurveyRepo.get('7', 'MDU-000006'))!.pending)).toHaveLength(0), { timeout: 5000 });
    expect(requests).toHaveLength(1);
  });

  it.each(['online', 'offline'] as const)('continues via Site Information and retains existing progress %s', async (connection) => {
    const data = survey();
    const answer = { itemId: 11, value: 'true', isFlagged: false, note: '' };
    await backendSurveyRepo.receive('7', job.jobRef!, data);
    await backendSurveyRepo.edit('7', job.jobRef!, 1, answer);
    let online = true;
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
    const fetchMock = vi.fn(async (url: string) => {
      if (!online) throw new TypeError('Network unavailable');
      if (url === '/api/job/6') return Response.json({
        id: 6, jobRef: job.jobRef, siteName: job.siteName, siteAddress: job.address, status: 'InProgress',
      });
      if (url.endsWith('/site-information')) return Response.json({});
      if (url.endsWith('/survey-start')) {
        return Response.json({ jobId: 6, status: 'InProgress', sessionId: 'session-1', startedAt: job.updatedAt, resumed: true });
      }
      if (url.endsWith('/questionnaire')) {
        return Response.json({
          sections: data.sections.map(({ items, ...section }) => ({ ...section, questions: items })),
        });
      }
      if (url.endsWith('/responses')) return Response.json({ responses: [] });
      return Response.json({});
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <Provider store={makeStore()}>
        <MemoryRouter initialEntries={['/survey']}>
          <Routes>
            <Route path="/survey" element={<SurveyorJobTable jobs={[{
              jobRef: job.jobRef!, siteName: job.siteName, address: job.address, status: 'in_progress',
              scheduledDate: '2026-01-01', progress: null, sync: { state: 'synced', lastSyncedAt: job.updatedAt }, returned: null,
            }]} />} />
            <Route path={PATHS.SURVEYOR_JOB_OVERVIEW_ROUTE} element={<JobOverviewPage />} />
            <Route path={PATHS.SURVEYOR_JOB_RUNBOOK_ROUTE} element={<BackendRunbookPage />} />
          </Routes>
        </MemoryRouter>
      </Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Continue Survey for Test Site' }));
    expect(await screen.findByRole('heading', { name: 'Site Information' })).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/survey-start'))).toBe(false);
    const continueButton = await screen.findByRole('button', { name: 'Continue Survey' });
    if (connection === 'offline') {
      online = false;
      fireEvent(window, new Event('offline'));
    }
    fireEvent.click(continueButton);
    const section = await findStep(/WHS Check/);
    expect(section.textContent).toContain('1/2');
    fireEvent.click(section);
    expect(screen.getByText('1 of 2 answered')).toBeTruthy();
    expect(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'Yes' }).getAttribute('aria-checked')).toBe('true');
    expect(await backendSurveyRepo.get('7', job.jobRef!)).toMatchObject({
      survey: { sessionId: 'session-1' }, pending: { '1:11': answer },
    });
    if (connection === 'online') {
      expect(fetchMock).toHaveBeenCalledWith('/api/jobs/6/survey-start', expect.objectContaining({ method: 'POST', body: '6' }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Back to Site Information' }));
    expect(await screen.findByRole('heading', { name: 'Site Information' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Test Site' })).toBeTruthy();
  });

  it('starts or resumes the survey before loading the runbook', async () => {
    const requests: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      requests.push({
        url, method: init?.method ?? 'GET',
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      return Response.json(survey());
    }));
    renderPage(makeStore(), true);
    expect(await findStep(/WHS Check/)).toBeTruthy();
    expect(requests.slice(0, 2)).toEqual([
      { url: '/api/jobs/6/survey-start', method: 'POST', body: 6 },
      { url: '/api/jobs/6/survey', method: 'GET', body: undefined },
    ]);
  });

  it('shows the start error and does not load the survey if starting fails', async () => {
    const fetchMock = vi.fn(async () => Response.json({ message: 'Cannot start survey' }, { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);
    renderPage(makeStore(), true);
    expect(await screen.findByText(/Cannot start survey/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('opens the cached survey offline without starting a session', async () => {
    await backendSurveyRepo.receive('7', 'MDU-000006', survey());
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const fetchMock = vi.fn(async () => { throw new TypeError('Network unavailable'); });
    vi.stubGlobal('fetch', fetchMock);
    renderPage(makeStore(), true);
    expect(await findStep(/WHS Check/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/jobs/6/survey', expect.objectContaining({ method: 'GET' }));
  });

  it('loads and saves a survey whose backend session ID is numeric', async () => {
    const data = survey();
    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        requests.push(url);
        acceptCards(data, JSON.parse(String(init.body)));
      }
      return Response.json({ ...data, sessionId: 6 });
    }));
    renderPage(makeStore());
    await openStep(/WHS Check/);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'Yes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(async () => {
      expect(requests).toContain('/api/jobs/6/survey-sessions/6/sections/1/answers');
      const saved = await backendSurveyRepo.get('7', 'MDU-000006');
      expect(saved?.survey.sessionId).toBe('6');
      expect(Object.keys(saved!.pending)).toHaveLength(0);
    });
    expect(screen.queryByText(/could not sync/)).toBeNull();
  });

  it('retains pending answers when a save returns a different numeric session ID', async () => {
    const data = survey();
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') acceptCards(data, JSON.parse(String(init.body)));
      return Response.json({ ...data, sessionId: init?.method === 'PUT' ? 7 : 6 });
    }));
    renderPage(makeStore());
    await openStep(/WHS Check/);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'Yes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText(/invalid or different survey after saving/)).toBeTruthy();
    expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.pending['1:11']?.value).toBe('true');
  });

  it('loads by numeric job ID and sends selected answers to the real section endpoint', async () => {
    const data = survey();
    data.sections[0].items.push({
      id: 13, sectionId: 1, code: 'SITE_NAME', prompt: 'Site name', answerType: 'TEXT',
      isRequired: false, minPhotos: 0, flagOn: null, sortOrder: 3, responseValue: null,
      isAnswered: false, isFlagged: false, note: null,
    });
    const requests: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ url, method: init?.method ?? 'GET', body });
      if (init?.method === 'PUT') {
        acceptCards(data, body);
      }
      return Response.json(data);
    }));
    const store = makeStore();
    renderPage(store);
    await openStep(/WHS Check/);
    expect(screen.getAllByRole('note').some((note) =>
      note.textContent === 'Site photo *: photo upload is not available yet.')).toBe(true);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'Yes' }));
    await waitFor(() => expect(requests.some((request) => request.method === 'PUT')).toBe(true), { timeout: 5000 });
    expect(requests[0]).toMatchObject({ url: '/api/jobs/6/survey', method: 'GET' });
    expect(requests.find((request) => request.method === 'PUT')).toEqual({
      url: '/api/jobs/6/survey-sessions/session-1/sections/1/answers',
      method: 'PUT',
      body: [{ sectionId: 1, answers: [
        { itemId: 11, value: 'true', isFlagged: false, note: '' },
        { itemId: 13, value: '', isFlagged: false, note: '' },
      ] }],
    });
    await waitFor(async () => expect(Object.keys((await backendSurveyRepo.get('7', 'MDU-000006'))!.pending)).toHaveLength(0));
    fireEvent.click(screen.getByRole('button', { name: /Internal Network/ }));
    expect(screen.getByRole('textbox', { name: /^Floor entry/ }).matches(':disabled')).toBe(true);
  });

  it('retains failed answers across reload and uses cached questions offline', async () => {
    let offline = false;
    let failSave = true;
    const data = survey();
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => !offline);
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (offline || (init?.method === 'PUT' && failSave)) throw new TypeError('Network unavailable');
      if (init?.method === 'PUT') {
        acceptCards(data, JSON.parse(String(init.body)));
      }
      return Response.json(data);
    }));
    const store = makeStore();
    const page = renderPage(store);
    await openStep(/WHS Check/);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'No' }));
    await screen.findByText(/Answers remain saved locally but could not sync/, {}, { timeout: 5000 });
    page.unmount();
    offline = true;
    store.dispatch(surveyorApi.util.resetApiState());
    renderPage(store);
    await openStep(/WHS Check/);
    expect(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'No' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/Offline: answers are saved/)).toBeTruthy();
    expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.pending['1:11'].value).toBe('false');
    failSave = false;
    offline = false;
    fireEvent(window, new Event('online'));
    await waitFor(async () => expect(Object.keys((await backendSurveyRepo.get('7', 'MDU-000006'))!.pending)).toHaveLength(0), { timeout: 5000 });
  });

  it('sends only the target section when moving to the next card', async () => {
    const data = survey();
    data.sections[1].repeatPerFloor = false;
    data.sections.push({ id: 9, code: 'SIGN_OFF', title: 'Sign off', sortOrder: 3, repeatPerFloor: false, isCompleted: false, items: [] });
    const requests: { url: string; body: SurveyCardAnswers[] }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as SurveyCardAnswers[];
        requests.push({ url, body });
        acceptCards(data, body);
      }
      return Response.json(data);
    }));
    renderPage(makeStore());
    await openStep(/WHS Check/);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'Yes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(otherStep(/WHS Check/)).toBeTruthy();
    expect(currentStep(/Internal Network/)).toBeTruthy();
    await waitFor(() => expect(requests).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', false));
    fireEvent.change(screen.getByRole('textbox', { name: /^Floor entry/ }), { target: { value: 'Level 1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(otherStep(/Internal Network/)).toBeTruthy();
    expect(currentStep(/Sign off/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).toEqual({
      url: '/api/jobs/6/survey-sessions/session-1/sections/4/answers',
      body: [{ sectionId: 4, answers: [{ itemId: 41, value: 'Level 1', isFlagged: false, note: '' }] }],
    });

  });

  it('saves internal floor and unit answers without a floor configuration answer', async () => {
    const data = survey();
    data.sections[1].floorItems = [{
      id: 42, sectionId: 4, code: 'FLOOR_CHECK', prompt: 'Per-floor check', answerType: 'TEXT',
      isRequired: true, minPhotos: 0, flagOn: null, sortOrder: 2, responseValue: null,
      isAnswered: false, isFlagged: false, note: null,
    }, {
      id: 50, sectionId: 4, code: 'FLOOR_PHOTO', prompt: 'Floor photo', answerType: 'PHOTO',
      isRequired: true, minPhotos: 1, flagOn: null, sortOrder: 3, responseValue: null,
      isAnswered: false, isFlagged: false, note: null,
    }];
    data.sections.push({
      id: 9, code: 'SIGN_OFF', title: 'Sign off', sortOrder: 3, repeatPerFloor: false, isCompleted: false, items: [],
    });
    const requests: { url: string; body: SurveyCardAnswers[] }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT' && url.endsWith('/answers')) {
        requests.push({ url, body: JSON.parse(String(init.body)) as SurveyCardAnswers[] });
      }
      return Response.json(data);
    }));

    renderPage(makeStore());
    await openStep(/Internal Network/);
    configureFloor('B1');
    fireEvent.change(within(screen.getByRole('region', { name: 'Unit B1-01' }))
      .getByRole('textbox', { name: /^Floor entry/ }), { target: { value: 'Unit answer' } });
    fireEvent.click(screen.getByRole('button', { name: '+ Add Unit' }));
    fireEvent.change(within(screen.getByRole('region', { name: 'Unit B1-02' }))
      .getByRole('textbox', { name: /^Floor entry/ }), { target: { value: 'Second unit answer' } });
    fireEvent.change(screen.getByRole('textbox', { name: /^Per-floor check/ }), { target: { value: 'Floor answer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].url).toBe('/api/jobs/6/survey-sessions/session-1/sections/4/answers');
    expect(requests[0].body[0].answers).toHaveLength(4);
    expect(requests[0].body[0].answers[0]).toEqual({
      itemId: 42, value: 'Floor answer', floorId: 'B1', unitId: null, isFlagged: false, note: '',
    });
    expect(requests[0].body[0].answers[1]).toEqual({
      itemId: 50, value: null, floorId: 'B1', unitId: null, isFlagged: false, note: '',
    });
    expect(requests[0].body[0].answers[2]).toMatchObject({
      itemId: 41, value: 'Unit answer', floorId: 'B1', unitId: 'B1-01', isFlagged: false, note: '',
    });
    expect(requests[0].body[0].answers[3]).toMatchObject({
      itemId: 41, value: 'Second unit answer', floorId: 'B1', unitId: 'B1-02', isFlagged: false, note: '',
    });
  });

  it('retains the floor configuration answer for other repeat-floor sections', async () => {
    const data = survey();
    const section = data.sections[1];
    // Item 4 is only accepted by the section that lists it.
    section.items.push({ ...section.items[0], id: 4, sortOrder: 0 });
    section.code = 'FLOOR_PLANS';
    section.title = 'Floor Plans';
    await backendSurveyRepo.receive('7', job.jobRef!, data);
    await backendSurveyRepo.saveLocalUnits('7', job.jobRef!, {
      sessionId: data.sessionId, sectionId: section.id,
      floors: [{ code: 'GF', name: 'Ground floor', kind: 'above' }],
      units: [],
    });
    const requests: SurveyCardAnswers[][] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT' && url.endsWith('/answers')) {
        requests.push(JSON.parse(String(init.body)) as SurveyCardAnswers[]);
      }
      return Response.json(data);
    }));
    renderPage(makeStore());
    await waitFor(() => expect(requests.length).toBeGreaterThan(0));
    expect(requests[0][0].answers[0]).toEqual({
      itemId: 4, value: JSON.stringify([{ code: 'GF', name: 'Ground floor', kind: 'above' }]),
      isFlagged: false, note: '',
    });
  });

  it('keeps independently answered units on this device across an offline reload', async () => {
    const data = survey();
    data.sections[1].items.push({
      id: 42, sectionId: 4, code: 'ACCESS', prompt: 'Access available?', answerType: 'YES_NO_NA',
      isRequired: true, minPhotos: 0, flagOn: null, sortOrder: 2, responseValue: null,
      isAnswered: false, isFlagged: false, note: null,
    });
    const saves: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/survey-start')) return Response.json({ jobId: data.jobId, sessionId: data.sessionId, status: data.status });
      if (url.endsWith('/questionnaire')) return Response.json({ sections: data.sections.map(({ items, ...section }) => ({ ...section, questions: items })) });
      if (url.endsWith('/responses')) return Response.json({ responses: [] });
      if (url.endsWith('/answers') || url.endsWith('/submit')) saves.push(url);
      return Response.json(data);
    }));
    const store = makeStore();
    const page = renderPage(store);
    await openStep(/Internal Network/);
    fireEvent.click(screen.getByRole('switch', { name: 'Network' }));
    configureFloor('B1');
    const first = screen.getByRole('region', { name: 'Unit B1-01' });
    fireEvent.change(within(first).getByRole('textbox', { name: /^Floor entry/ }), { target: { value: 'First answer' } });
    fireEvent.change(within(within(first).getByRole('region', { name: 'Floor entry' })).getByRole('textbox', { name: 'Note (Optional)' }), { target: { value: 'First note' } });
    fireEvent.click(within(within(first).getByRole('radiogroup', { name: 'Access available?' })).getByRole('radio', { name: 'Yes' }));
    fireEvent.click(screen.getByRole('button', { name: /Add Unit/ }));
    const second = screen.getByRole('region', { name: 'Unit B1-02' });
    expect(within(second).getByRole('textbox', { name: /^Floor entry/ })).toHaveProperty('value', '');
    expect(within(within(second).getByRole('region', { name: 'Floor entry' })).getByRole('textbox', { name: 'Note (Optional)' })).toHaveProperty('value', '');
    expect(within(within(second).getByRole('radiogroup', { name: 'Access available?' })).getByRole('radio', { name: 'Yes' }).getAttribute('aria-checked')).toBe('false');
    fireEvent.change(within(second).getByRole('textbox', { name: /^Floor entry/ }), { target: { value: 'Second answer' } });
    fireEvent.click(screen.getByRole('button', { name: /Add Unit/ }));
    expect(within(screen.getByRole('region', { name: 'Unit B1-03' })).getByRole('textbox', { name: /^Floor entry/ })).toHaveProperty('value', '');
    expect(within(first).getByRole('textbox', { name: /^Floor entry/ })).toHaveProperty('value', 'First answer');
    expect(submitButton()).toHaveProperty('disabled', true);
    await waitFor(async () => expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.localUnitDraft?.units).toHaveLength(3));
    expect(saves).toHaveLength(0);

    page.unmount();
    store.dispatch(surveyorApi.util.resetApiState());
    renderPage(store);
    await openStep(/Internal Network/);
    expect(within(screen.getByRole('region', { name: 'Unit B1-01' })).getByRole('textbox', { name: /^Floor entry/ })).toHaveProperty('value', 'First answer');
    expect(within(within(screen.getByRole('region', { name: 'Unit B1-01' })).getByRole('region', { name: 'Floor entry' })).getByRole('textbox', { name: 'Note (Optional)' })).toHaveProperty('value', 'First note');
    expect(within(within(screen.getByRole('region', { name: 'Unit B1-01' })).getByRole('radiogroup', { name: 'Access available?' })).getByRole('radio', { name: 'Yes' }).getAttribute('aria-checked')).toBe('true');
    expect(within(screen.getByRole('region', { name: 'Unit B1-02' })).getByRole('textbox', { name: /^Floor entry/ })).toHaveProperty('value', 'Second answer');
    expect(within(screen.getByRole('region', { name: 'Unit B1-03' })).getByRole('textbox', { name: /^Floor entry/ })).toHaveProperty('value', '');
    expect(screen.getByText(/Unit and floor answers are saved locally/)).toBeTruthy();
    expect(submitButton()).toHaveProperty('disabled', true);
  });

  it('configures floors and restores archived unit answers and notes after reload', async () => {
    const data = survey();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    const store = makeStore();
    const page = renderPage(store);
    await openStep(/Internal Network/);
    fireEvent.click(screen.getByRole('switch', { name: 'Network' }));
    fireEvent.click(screen.getByRole('button', { name: /Configure floors/ }));
    let dialog = screen.getByRole('dialog', { name: 'Configure floors' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Decrease Ground floor' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Increase Levels' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save floors' }));
    fireEvent.click(screen.getByRole('tab', { name: /L1/ }));
    const unit = screen.getByRole('region', { name: 'Unit L1-01' });
    fireEvent.change(within(unit).getByRole('textbox', { name: /^Floor entry/ }), { target: { value: 'Fifth floor' } });
    fireEvent.change(within(unit).getByRole('textbox', { name: 'Note (Optional)' }), { target: { value: 'Optional note' } });
    expect(within(unit).getByRole('button', { name: 'Add photo for Floor entry' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Configure floors/ }));
    dialog = screen.getByRole('dialog', { name: 'Configure floors' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Decrease Levels' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save floors' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Remove floors with data?' })).getByRole('button', { name: 'Remove floors' }));
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.getByText(/No floors configured/)).toBeTruthy();
    await waitFor(async () => expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.localUnitDraft?.floors?.some((floor) => floor.code === 'L1')).toBe(false));
    page.unmount();
    store.dispatch(surveyorApi.util.resetApiState());
    renderPage(store);
    await openStep(/Internal Network/);
    fireEvent.click(screen.getByRole('button', { name: /Configure floors/ }));
    dialog = screen.getByRole('dialog', { name: 'Configure floors' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Decrease Ground floor' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Increase Levels' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save floors' }));
    fireEvent.click(screen.getByRole('tab', { name: /L1/ }));
    const restored = screen.getByRole('region', { name: 'Unit L1-01' });
    expect(within(restored).getByRole('textbox', { name: /^Floor entry/ })).toHaveProperty('value', 'Fifth floor');
    expect(within(restored).getByRole('textbox', { name: 'Note (Optional)' })).toHaveProperty('value', 'Optional note');
    expect(submitButton()).toHaveProperty('disabled', true);
  });

  it('rehydrates photos only for the local unit and question they belong to', async () => {
    const data = survey();
    await backendSurveyRepo.receive('7', 'MDU-000006', data);
    await backendSurveyRepo.saveLocalUnits('7', 'MDU-000006', {
      sessionId: data.sessionId, sectionId: 4,
      units: [
        { id: 'one', label: 'B1-01', floorCode: 'B1', answers: {} },
        { id: 'two', label: 'B1-02', floorCode: 'B1', answers: {} },
      ],
    });
    await mediaRepo.addOriginal({
      id: 'photo-one', jobRef: job.jobRef!, kind: 'photo', mimeType: 'image/jpeg',
      context: { sectionKey: 'internal', itemCode: 'session-session-1-item-41', floorCode: 'B1', unitId: 'one' },
      capturedAt: '2026-01-01T00:00:00Z', capturedBy: 'Surveyor', durationSec: null,
      originalBlob: new Blob(['photo'], { type: 'image/jpeg' }),
    });
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Network unavailable'); }));
    renderPage(makeStore());
    await openStep(/Internal Network/);
    const first = screen.getByRole('region', { name: 'Unit B1-01' });
    const second = screen.getByRole('region', { name: 'Unit B1-02' });
    expect(await within(first).findByText(/1 photo attached/)).toBeTruthy();
    expect(within(second).queryByText(/1 photo attached/)).toBeNull();
    expect(within(second).getByRole('button', { name: 'Add photo for Floor entry' })).toBeTruthy();
  });

  it('saves an optional note on a server-backed internal photo question', async () => {
    const data = survey();
    data.sections[1].repeatPerFloor = false;
    data.sections[1].items[0].answerType = 'PHOTO';
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') acceptCards(data, JSON.parse(String(init.body)));
      return Response.json(data);
    }));
    renderPage(makeStore());
    await openStep(/Internal Network/);
    fireEvent.change(screen.getByRole('textbox', { name: 'Note (Optional)' }), { target: { value: 'Photo note' } });
    await waitFor(async () => {
      const saved = await backendSurveyRepo.get('7', 'MDU-000006');
      expect(saved?.survey.sections[1].items[0].note).toBe('Photo note');
      expect(saved?.pending['4:41']).toBeUndefined();
    }, { timeout: 5000 });
  });

  it('does not copy server answers into new local units', async () => {
    const data = survey();
    data.sections[1].repeatPerFloor = false;
    Object.assign(data.sections[1].items[0], { responseValue: 'Existing answer', isAnswered: true });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    renderPage(makeStore());
    await openStep(/Internal Network/);
    fireEvent.click(screen.getByRole('switch', { name: 'Network' }));
    configureFloor('B1');
    const first = screen.getByRole('region', { name: 'Internal Network questions' });
    const second = screen.getByRole('region', { name: 'Unit B1-01' });
    expect(within(first).getByRole('textbox', { name: /^Floor entry/ })).toHaveProperty('value', 'Existing answer');
    expect(within(second).getByRole('textbox', { name: /^Floor entry/ })).toHaveProperty('value', '');
    fireEvent.change(within(second).getByRole('textbox', { name: /^Floor entry/ }), { target: { value: 'New answer' } });
    expect(within(first).getByRole('textbox', { name: /^Floor entry/ })).toHaveProperty('value', 'Existing answer');
    await waitFor(async () => expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.localUnitDraft?.units[0].answers[41]?.value).toBe('New answer'));
  });

  it('retains local unit drafts when a different survey session is received', async () => {
    const data = survey();
    await backendSurveyRepo.receive('7', 'MDU-000006', data);
    await backendSurveyRepo.saveLocalUnits('7', 'MDU-000006', {
      sessionId: data.sessionId, sectionId: 4,
      units: [{ id: 'unit-1', label: 'B1-01', answers: { 41: { itemId: 41, value: 'Draft', note: '', isFlagged: false } } }],
    });
    const next = await backendSurveyRepo.receive('7', 'MDU-000006', { ...data, sessionId: 'session-2' });
    expect(next.record.localUnitDraft?.sessionId).toBe('session-1');
    expect(next.record.localUnitDraft?.units[0].answers[41].value).toBe('Draft');
  });

  it('shows backend internal question status and preserves answers when collapsed', async () => {
    const data = survey();
    data.sections[1].repeatPerFloor = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/survey-start')) return Response.json({ jobId: data.jobId, sessionId: data.sessionId, status: data.status });
      if (url.endsWith('/questionnaire')) return Response.json({ sections: data.sections.map(({ items, ...section }) => ({ ...section, questions: items })) });
      if (url.endsWith('/responses')) return Response.json({ responses: [] });
      return Response.json(data);
    }));
    renderPage(makeStore());
    await openStep(/Internal Network/);
    fireEvent.click(screen.getByRole('switch', { name: 'Network' }));
    const question = screen.getByRole('region', { name: 'Floor entry' });
    expect(within(question).getByText('Missing')).toBeTruthy();
    fireEvent.change(within(question).getByRole('textbox', { name: /^Floor entry/ }), { target: { value: 'Level 1' } });
    expect(within(question).getByText('Captured')).toBeTruthy();
    fireEvent.click(within(question).getByRole('button', { name: 'Collapse Floor entry' }));
    expect(within(question).queryByRole('textbox')).toBeNull();
    fireEvent.click(within(question).getByRole('button', { name: 'Expand Floor entry' }));
    expect(within(question).getByRole('textbox', { name: /^Floor entry/ })).toHaveProperty('value', 'Level 1');
    await waitFor(async () => expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.pending['4:41']?.value).toBe('Level 1'));
  });

  it('moves to the next card offline and retains its answers for retry', async () => {
    let offline = false;
    const data = survey();
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => !offline);
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (offline) throw new TypeError('Network unavailable');
      if (init?.method === 'PUT') acceptCards(data, JSON.parse(String(init.body)));
      return Response.json(data);
    }));
    renderPage(makeStore());
    await openStep(/WHS Check/);
    offline = true;
    fireEvent(window, new Event('offline'));
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'No' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(currentStep(/Internal Network/)).toBeTruthy();
    await waitFor(async () => expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.pending['1:11']?.value).toBe('false'));
    offline = false;
    fireEvent(window, new Event('online'));
    await waitFor(async () => expect(Object.keys((await backendSurveyRepo.get('7', 'MDU-000006'))!.pending)).toHaveLength(0), { timeout: 5000 });
  });

  it('does not acknowledge answers if the server response does not confirm them', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(survey())));
    const store = makeStore();
    renderPage(store);
    await openStep(/WHS Check/);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'N/A' }));
    expect(await screen.findByText(/The server did not confirm the saved answers/, {}, { timeout: 5000 })).toBeTruthy();
    expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.pending['1:11'].value).toBe('N/A');
  });

  it('opens the current session and discards unsynced answers from an older session', async () => {
    const data = survey();
    await backendSurveyRepo.receive('7', 'MDU-000006', data);
    await backendSurveyRepo.edit('7', 'MDU-000006', 1, { itemId: 11, value: 'true', isFlagged: false, note: '' });
    const fetchMock = vi.fn(async () => Response.json({ ...data, sessionId: 'other' }));
    vi.stubGlobal('fetch', fetchMock);
    renderPage(makeStore(), false, true);
    await openStep(/WHS Check/);
    expect(screen.getByText(/Unsynced answers from an earlier survey session were discarded/)).toBeTruthy();
    expect(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'Yes' }).getAttribute('aria-checked')).toBe('false');
    expect(await backendSurveyRepo.get('7', 'MDU-000006')).toMatchObject({ survey: { sessionId: 'other' }, pending: {} });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retains pending answers when the server session has not changed', async () => {
    const data = survey();
    const answer = { itemId: 11, value: 'true', isFlagged: false, note: '' };
    await backendSurveyRepo.receive('7', 'MDU-000006', data);
    await backendSurveyRepo.edit('7', 'MDU-000006', 1, answer);
    await backendSurveyRepo.receive('7', 'MDU-000006', data);
    expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.pending['1:11']).toEqual(answer);
  });

  it('does not clear a newer local edit when an older save is acknowledged', async () => {
    const data = survey();
    const older = { itemId: 11, value: 'true', isFlagged: false, note: '' };
    await backendSurveyRepo.receive('7', 'MDU-000006', data);
    await backendSurveyRepo.edit('7', 'MDU-000006', 1, older);
    await backendSurveyRepo.edit('7', 'MDU-000006', 1, { ...older, value: 'false' });
    await backendSurveyRepo.acknowledge('7', 'MDU-000006', data, 1, [older]);
    expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.pending['1:11'].value).toBe('false');
  });

  it('immediately syncs each field edit after saving it locally, including edits during a request', async () => {
    const data = survey();
    let releaseSave!: () => void;
    const firstSave = new Promise<void>((resolve) => { releaseSave = resolve; });
    const requests: SurveyCardAnswers[][] = [];
    let locallySaved = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/answers') && init?.method === 'PUT') {
        const cards = JSON.parse(String(init.body)) as SurveyCardAnswers[];
        requests.push(cards);
        if (requests.length === 1) {
          locallySaved = (await backendSurveyRepo.get('7', 'MDU-000006'))?.pending['1:11']?.value === 'true';
          await firstSave;
        }
        acceptCards(data, cards);
      }
      return Response.json(data);
    }));

    renderPage(makeStore());
    await openStep(/WHS Check/);
    const choices = screen.getByRole('radiogroup', { name: 'PPE confirmed?' });
    fireEvent.click(within(choices).getByRole('radio', { name: 'Yes' }));
    await waitFor(() => expect(requests).toHaveLength(1), { timeout: 800 });
    expect(locallySaved).toBe(true);

    fireEvent.click(within(choices).getByRole('radio', { name: 'No' }));
    await waitFor(async () => expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.pending['1:11']?.value).toBe('false'));
    releaseSave();
    await waitFor(() => expect(requests).toHaveLength(2), { timeout: 800 });
    expect(requests[1][0].answers.find((answer) => answer.itemId === 11)?.value).toBe('false');
    await waitFor(async () => expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.pending['1:11']).toBeUndefined());
  });

  it('immediately syncs unit field edits without pressing Save', async () => {
    const data = survey();
    const requests: SurveyCardAnswers[][] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/answers') && init?.method === 'PUT') {
        const cards = JSON.parse(String(init.body)) as SurveyCardAnswers[];
        requests.push(cards);
        acceptCards(data, cards);
      }
      return Response.json(data);
    }));
    renderPage(makeStore());
    await openStep(/Internal Network/);
    configureFloor('B1');
    await waitFor(() => expect(requests).toHaveLength(1), { timeout: 800 });
    await waitFor(() => expect(screen.queryByText('Syncing answers')).toBeNull());
    fireEvent.change(screen.getByRole('textbox', { name: /^Floor entry/ }), { target: { value: 'Unit answer' } });
    await waitFor(() => expect(requests).toHaveLength(2), { timeout: 800 });
    expect(requests[1][0].answers).toContainEqual(expect.objectContaining({
      itemId: 41, value: 'Unit answer', floorId: 'B1', unitId: 'B1-01',
    }));
  });

  it('keeps fields editable during a slow sync and preserves edits made before it finishes', async () => {
    const data = survey();
    let releaseSave!: () => void;
    const delayedSave = new Promise<void>((resolve) => { releaseSave = resolve; });
    let saveCount = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/answers') && init?.method === 'PUT') {
        saveCount += 1;
        if (saveCount === 1) await delayedSave;
        acceptCards(data, JSON.parse(String(init.body)));
      }
      return Response.json(data);
    }));
    renderPage(makeStore());
    await openStep(/WHS Check/);
    const choices = screen.getByRole('radiogroup', { name: 'PPE confirmed?' });
    fireEvent.click(within(choices).getByRole('radio', { name: 'Yes' }));
    await screen.findByText('Syncing answers', {}, { timeout: 5000 });
    const no = within(choices).getByRole('radio', { name: 'No' });
    expect(no.matches(':disabled')).toBe(false);
    fireEvent.click(no);
    await openStep(/Internal Network/);
    configureFloor('B1');
    const unit = screen.getByRole('region', { name: 'Unit B1-01' });
    const input = within(unit).getByRole('textbox', { name: /^Floor entry/ });
    expect(input.matches(':disabled')).toBe(false);
    fireEvent.change(input, { target: { value: 'Local unit answer' } });
    releaseSave();
    await waitFor(async () => {
      const record = await backendSurveyRepo.get('7', 'MDU-000006');
      expect(record?.localUnitDraft?.units[0].answers[41]?.value).toBe('Local unit answer');
      expect(record?.survey.sections[0].items[0].responseValue).toBe('false');
      expect(record?.pending['1:11']).toBeUndefined();
    }, { timeout: 6000 });
    expect(input).toHaveProperty('value', 'Local unit answer');
    expect(screen.queryByText(/Some local answers no longer match/)).toBeNull();
  });

  it('sends device-local unit answers without the floor configuration answer', async () => {
    const data = survey();
    data.sections.push({ id: 9, code: 'SIGN_OFF', title: 'Sign off', sortOrder: 3, repeatPerFloor: false, isCompleted: false, items: [] });
    const requests: { url: string; body: SurveyCardAnswers[] }[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT' && url.endsWith('/answers')) {
        requests.push({ url, body: JSON.parse(String(init.body)) as SurveyCardAnswers[] });
      }
      return Response.json(data);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage(makeStore());
    await openStep(/Internal Network/);
    configureFloor('B1');
    fireEvent.change(within(screen.getByRole('region', { name: 'Unit B1-01' })).getByRole('textbox', { name: /^Floor entry/ }), {
      target: { value: 'Local answer' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(async () => expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.localUnitDraft?.units[0].answers[41]?.value).toBe('Local answer'));
    await waitFor(() => expect(currentStep(/Sign off/)).toBeTruthy());
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].url).toBe('/api/jobs/6/survey-sessions/session-1/sections/4/answers');
    expect(requests[0].body[0].answers).toEqual([
      expect.objectContaining({
        itemId: 41, value: 'Local answer', floorId: 'B1', isFlagged: false, note: '',
      }),
    ]);
    expect(requests[0].body[0].answers[0].unitId).toBe('B1-01');
  });

  it('syncs scoped answers before submitting the survey', async () => {
    const data = survey();
    data.sections[0].items.forEach((item) => Object.assign(item, { responseValue: 'true', isAnswered: true }));
    const requests: { url: string; body: SurveyCardAnswers[] }[] = [];
    let submitted = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT' && url.endsWith('/answers')) {
        const body = JSON.parse(String(init.body)) as SurveyCardAnswers[];
        requests.push({ url, body });
        acceptCards(data, body.map((card) => ({
          ...card,
          answers: card.answers.map(({ floorId, ...answer }) => ({
            ...answer,
            ...(floorId ? { floorCode: floorId } : {}),
          })),
        })));
      }
      if (url.endsWith('/submit')) submitted = true;
      return Response.json(data);
    }));

    renderPage(makeStore());
    await openStep(/Internal Network/);
    configureFloor('B1');
    fireEvent.change(screen.getByRole('textbox', { name: /^Floor entry/ }), { target: { value: 'Unit answer' } });
    await waitFor(() => expect(requests).toHaveLength(1));
    await waitFor(() => expect(submitButton()).toHaveProperty('disabled', false));
    fireEvent.click(submitButton());

    await waitFor(() => expect(submitted).toBe(true));
    expect(requests).toHaveLength(1);
    expect(requests[0].body[0].answers).toEqual([
      expect.objectContaining({ itemId: 41, value: 'Unit answer', floorId: 'B1', unitId: 'B1-01' }),
    ]);
  });

  it('accepts a server echo of floor photo answers with null unit IDs', async () => {
    const data = survey();
    data.sections[0].items.forEach((item) => Object.assign(item, { responseValue: 'true', isAnswered: true }));
    // Optional, so the unanswered floor photo and unit question do not hold Submit back.
    data.sections[1].items[0].isRequired = false;
    data.sections[1].floorItems = [{
      id: 50, sectionId: 4, code: 'FLOOR_PHOTO', prompt: 'Floor photo', answerType: 'PHOTO',
      isRequired: false, minPhotos: 1, flagOn: null, sortOrder: 1, responseValue: null,
      isAnswered: false, isFlagged: false, note: null,
    }];
    let submitted = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT' && url.endsWith('/answers')) {
        const cards = JSON.parse(String(init.body)) as SurveyCardAnswers[];
        return Response.json({
          ...data,
          sections: data.sections.map((section) => section.id === 4
            ? { ...section, savedAnswers: cards[0].answers }
            : section),
        });
      }
      if (url.endsWith('/submit')) submitted = true;
      return Response.json(data);
    }));

    renderPage(makeStore());
    await openStep(/Internal Network/);
    configureFloor('B1');
    await waitFor(() => expect(submitButton()).toHaveProperty('disabled', false));
    fireEvent.click(submitButton());

    await waitFor(() => expect(submitted).toBe(true));
    expect(screen.queryByText(/could not sync/)).toBeNull();
  });

  it('syncs locally saved floor and unit answers after reconnecting', async () => {
    const data = survey();
    const requests: SurveyCardAnswers[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT' && url.endsWith('/answers')) {
        const cards = JSON.parse(String(init.body)) as SurveyCardAnswers[];
        requests.push(...cards);
        acceptCards(data, cards);
      }
      return Response.json(data);
    }));

    renderPage(makeStore());
    await openStep(/Internal Network/);
    fireEvent.click(screen.getByRole('switch', { name: 'Network' }));
    configureFloor('B1');
    fireEvent.change(screen.getByRole('textbox', { name: /^Floor entry/ }), { target: { value: 'Unit answer' } });
    await waitFor(async () => expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.localUnitDraft?.units[0].answers[41]?.value).toBe('Unit answer'));
    expect(requests).toHaveLength(0);

    fireEvent.click(screen.getByRole('switch', { name: 'Network' }));
    await waitFor(() => expect(requests).toHaveLength(1), { timeout: 5000 });
    expect(requests[0].answers).toEqual([
      expect.objectContaining({ itemId: 41, value: 'Unit answer', floorId: 'B1', unitId: 'B1-01' }),
    ]);
  });

  it('submits when answer sync fails and retains the unsynced local answer', async () => {
    const data = survey();
    data.sections[0].items[1].isAnswered = true;
    let submitted = false;
    let syncFailed = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/answers') && init?.method === 'PUT') {
        syncFailed = true;
        return Response.json({ message: 'Temporary answer sync failure' }, { status: 500 });
      }
      if (url.endsWith('/submit')) submitted = true;
      return Response.json(data);
    }));

    renderPage(makeStore());
    await openStep(/WHS Check/);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'Yes' }));
    expect(await screen.findByText(/Some survey changes are still saved only on this device/)).toBeTruthy();
    await waitFor(() => expect(syncFailed).toBe(true));
    await waitFor(() => expect(submitButton()).toHaveProperty('disabled', false));
    fireEvent.click(submitButton());

    await waitFor(() => expect(submitted).toBe(true));
    expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.pending['1:11']?.value).toBe('true');
  });

  it('does not sync local answers after the server marks the survey submitted', async () => {
    const data = survey();
    await backendSurveyRepo.receive('7', 'MDU-000006', data);
    await backendSurveyRepo.edit('7', 'MDU-000006', 1, { itemId: 11, value: 'true', isFlagged: false, note: '' });
    const fetchMock = vi.fn(async () => Response.json({ ...data, status: 'Submitted' }));
    vi.stubGlobal('fetch', fetchMock);
    renderPage(makeStore());
    expect(await screen.findByText(/Pending local answers remain on this device/)).toBeTruthy();
    await openStep(/WHS Check/);
    expect(within(screen.getByRole('radiogroup', { name: 'PPE confirmed?' })).getByRole('radio', { name: 'Yes' }).matches(':disabled')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await backendSurveyRepo.get('7', 'MDU-000006'))?.pending['1:11'].value).toBe('true');
  });
});

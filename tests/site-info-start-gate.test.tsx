import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JobOverviewPage } from '@/features/survey/overview/JobOverviewPage';
import { SiteInfoPage } from '@/features/survey/siteinfo/SiteInfoPage';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  job: {
    jobRef: 'MDU-000020', siteName: 'Test Site', address: 'Test address',
    status: 'not_started', scheduledDate: '2026-01-01', surveyStarted: false,
    assignedTo: 'Surveyor', sync: { lastSyncedAt: '2026-01-01T00:00:00Z' },
    location: { latitude: 1, longitude: 2, accuracyM: 5, confirmed: false },
  },
}));

vi.mock('@/features/survey/overview/SiteMap', () => ({ SiteMap: () => <div>Map</div> }));
vi.mock('@/features/survey/overview/useGpsFix', () => ({
  useGpsFix: () => ({ fix: null, error: null, locate: vi.fn() }),
}));
vi.mock('@/api/surveyorApi', () => ({
  useGetSurveyorJobQuery: () => ({ data: mocks.job }),
  useGetSiteInfoQuery: () => ({
    data: {
      siteInfo: {
        rev: 0,
        stakeholder: { role: { value: '' }, name: { value: '' }, phone: { value: '' }, email: { value: '' } },
        access: { parking: 'No', accessWindow: '', entryInstructions: { value: '' }, accessRequirements: '' },
        building: { name: '', type: '', ground: '' },
      },
      options: { parking: ['No', 'Yes'], buildingType: [], ground: [] },
    },
  }),
  useSaveSiteInfoMutation: () => [mocks.save, { isLoading: false }],
}));

function renderFlow(jobRef = 'MDU-000020') {
  const router = createMemoryRouter([
    { path: '/survey/jobs/overview', element: <JobOverviewPage /> },
    { path: '/survey/site-info', element: <SiteInfoPage /> },
    { path: '/survey/runbook', element: <p>Runbook</p> },
  ], {
    initialEntries: [{ pathname: '/survey/jobs/overview', state: { jobRef } }],
  });
  const page = render(<RouterProvider router={router} />);
  return { router, ...page };
}

beforeEach(() => {
  localStorage.clear();
  mocks.save.mockReset();
  mocks.save.mockReturnValue({ unwrap: () => Promise.resolve({}) });
  mocks.job.status = 'not_started';
  mocks.job.surveyStarted = false;
});

describe('site information start gate', () => {
  it('reveals the reason for the disabled button on hover and focus', () => {
    renderFlow();
    const trigger = screen.getByRole('group', { name: 'Start Survey unavailable' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.mouseEnter(trigger);
    expect(screen.getByRole('tooltip').textContent).toBe('Save Contacts & Access before starting the survey.');
    fireEvent.mouseLeave(trigger);
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.focus(trigger);
    expect(screen.getByRole('tooltip')).toBeTruthy();
    fireEvent.blur(trigger);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('enables Start Survey only after valid details are saved and retains it after reload', async () => {
    const page = renderFlow();
    expect(screen.getByRole('button', { name: 'Start Survey' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: 'Edit contacts & access' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter the contact name.')).toBeTruthy();
    expect(mocks.save).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Contact name'), { target: { value: 'Alex' } });
    fireEvent.change(screen.getByLabelText('Contact phone'), { target: { value: '0123456789' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(page.router.state.location.pathname).toBe('/survey/jobs/overview'));
    expect(screen.getByRole('button', { name: 'Start Survey' })).toHaveProperty('disabled', false);

    page.unmount();
    const restored = renderFlow();
    expect(screen.getByRole('button', { name: 'Start Survey' })).toHaveProperty('disabled', false);
    fireEvent.click(screen.getByRole('button', { name: 'Start Survey' }));
    expect(restored.router.state.location.pathname).toBe('/survey/runbook');
    expect(restored.router.state.location.state).toEqual({ jobRef: 'MDU-000020', startSurvey: true });
    restored.unmount();
    renderFlow('MDU-000021');
    expect(screen.getByRole('button', { name: 'Start Survey' })).toHaveProperty('disabled', true);
  });

  it('does not unlock after a failed save', async () => {
    mocks.save.mockReturnValue({ unwrap: () => Promise.reject(new Error('Save failed')) });
    const page = renderFlow();
    fireEvent.click(screen.getByRole('button', { name: 'Edit contacts & access' }));
    fireEvent.change(await screen.findByLabelText('Contact name'), { target: { value: 'Alex' } });
    fireEvent.change(screen.getByLabelText('Contact phone'), { target: { value: '0123456789' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/changes could not be saved/)).toBeTruthy();
    page.unmount();
    renderFlow();
    expect(screen.getByRole('button', { name: 'Start Survey' })).toHaveProperty('disabled', true);
  });

  it('shows limits and validates contact fields while typing', async () => {
    renderFlow();
    fireEvent.click(screen.getByRole('button', { name: 'Edit contacts & access' }));
    const name = await screen.findByLabelText('Contact name');
    const phone = screen.getByLabelText('Contact phone');
    expect(screen.getByText('0 / 100 characters')).toBeTruthy();
    expect(screen.getByText(/0 \/ 25 characters/).textContent).toContain('8–15 digits');
    expect(phone.getAttribute('aria-describedby')).toContain('contact-phone-hint');

    fireEvent.change(name, { target: { value: 'A'.repeat(101) } });
    fireEvent.change(phone, { target: { value: '1'.repeat(26) } });
    expect(screen.getByText('101 / 100 characters')).toBeTruthy();
    expect(screen.getByText('Contact name must be 100 characters or fewer.')).toBeTruthy();
    expect(screen.getByText('Contact phone must be 25 characters or fewer.')).toBeTruthy();
    expect(phone.getAttribute('aria-describedby')).toContain('contact-phone-error');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(mocks.save).not.toHaveBeenCalled();

    fireEvent.change(name, { target: { value: 'A'.repeat(100) } });
    fireEvent.change(phone, { target: { value: '12345678abc' } });
    expect(screen.queryByText('Contact name must be 100 characters or fewer.')).toBeNull();
    expect(screen.getByText('Enter a valid phone number.')).toBeTruthy();
    expect(mocks.save).not.toHaveBeenCalled();

    fireEvent.change(phone, { target: { value: '1234567890123456' } });
    expect(screen.getByText('Enter a valid phone number.')).toBeTruthy();
    expect(mocks.save).not.toHaveBeenCalled();

    fireEvent.change(phone, { target: { value: '1234567' } });
    expect(screen.getByText('Enter a valid phone number.')).toBeTruthy();
    fireEvent.change(phone, { target: { value: '12345678' } });
    expect(screen.queryByText('Enter a valid phone number.')).toBeNull();
    fireEvent.change(phone, { target: { value: '123456789012345' } });
    expect(screen.queryByText('Enter a valid phone number.')).toBeNull();

    fireEvent.change(phone, { target: { value: '12345678' + ' '.repeat(17) } });
    expect(screen.queryByText('Contact phone must be 25 characters or fewer.')).toBeNull();
    fireEvent.change(phone, { target: { value: '+61 (412) 680-144         ' } });
    expect(screen.getByText('Contact phone must be 25 characters or fewer.')).toBeTruthy();
    fireEvent.change(phone, { target: { value: '+61 (412) 680-144' } });
    expect(screen.queryByText('Enter a valid phone number.')).toBeNull();
    expect(screen.queryByText('Contact phone must be 25 characters or fewer.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  });

  it.each([
    ['in_progress', true, 'Continue Survey'],
    ['returned', false, 'Rework'],
  ])('does not block existing %s surveys', (status, surveyStarted, label) => {
    mocks.job.status = status;
    mocks.job.surveyStarted = surveyStarted;
    renderFlow();
    expect(screen.getByRole('button', { name: label })).toHaveProperty('disabled', false);
  });
});

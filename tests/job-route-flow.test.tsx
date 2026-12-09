import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useJobRef } from '@/app/useJobRef';
import { JobOverviewPage } from '@/features/survey/overview/JobOverviewPage';
import { MapPage } from '@/features/survey/overview/MapPage';

const gps = vi.hoisted(() => ({ fix: null as { latitude: number; longitude: number; accuracyM: number } | null }));

vi.mock('@/features/survey/overview/SiteMap', () => ({ SiteMap: () => <div>Map</div> }));
vi.mock('@/features/survey/overview/useGpsFix', () => ({
  useGpsFix: () => ({ fix: gps.fix, error: null, locate: vi.fn() }),
}));
vi.mock('@/api/surveyorApi', () => ({
  useGetSurveyorJobQuery: () => ({
    data: {
      jobRef: 'MDU-000020', siteName: 'Test Site', address: 'Test address',
      status: 'not_started', scheduledDate: '2026-01-01', surveyStarted: false,
      assignedTo: 'Surveyor', sync: { lastSyncedAt: '2026-01-01T00:00:00Z' },
      location: { latitude: 1, longitude: 2, accuracyM: 5, confirmed: false },
    },
  }),
  useGetSiteInfoQuery: () => ({}),
  useConfirmSiteLocationMutation: () => [() => ({ unwrap: () => Promise.resolve() }), {}],
}));

function Destination() {
  return <p>Selected job: {useJobRef()}</p>;
}

function renderOverview() {
  const router = createMemoryRouter([
    { path: '/survey/jobs/overview', element: <JobOverviewPage /> },
    { path: '/survey/jobs/map', element: <MapPage /> },
    { path: '/survey/jobs/site-info', element: <Destination /> },
    { path: '/survey/jobs/runbook', element: <Destination /> },
  ], {
    initialEntries: [{ pathname: '/survey/jobs/overview', state: { jobRef: 'MDU-000020' } }],
  });
  render(<RouterProvider router={router} />);
  return router;
}

describe('job overview navigation', () => {
  beforeEach(() => {
    gps.fix = null;
  });

  it('displays site coordinates until a current GPS fix is available', () => {
    renderOverview();
    expect(screen.getByText('Site coordinates: 1.00000, 2.00000')).toBeTruthy();
  });

  it('displays current GPS coordinates when a fix is available', () => {
    gps.fix = { latitude: -37.78663, longitude: 145.31104, accuracyM: 5 };
    renderOverview();
    expect(screen.getByText('GPS coordinates: −37.78663, 145.31104')).toBeTruthy();
  });

  it('carries the job to the map and back after confirmation', async () => {
    const router = renderOverview();
    fireEvent.click(screen.getByRole('button', { name: 'Open Map' }));
    expect(router.state.location.pathname).toBe('/survey/jobs/map');
    expect(router.state.location.state).toEqual({ jobRef: 'MDU-000020' });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Site Location' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/survey/jobs/overview'));
    expect(router.state.location.state).toEqual({ jobRef: 'MDU-000020' });
    expect(screen.getByRole('heading', { name: 'Test Site' })).toBeTruthy();
  });

  it.each([
    ['Edit contacts & access', '/survey/jobs/site-info'],
    ['Start Survey', '/survey/jobs/runbook'],
  ])('carries the selected job when opening %s', (button, path) => {
    const router = renderOverview();
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect(router.state.location.pathname).toBe(path);
    expect(screen.getByText('Selected job: MDU-000020')).toBeTruthy();
  });
});

import { act, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createMemoryRouter, Link, Outlet, RouterProvider } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { PATHS } from '@/app/paths';
import { useJobRef } from '@/app/useJobRef';
import { authHydrated } from '@/features/auth/authSlice';
import { JobCard } from '@/features/jobs/components/JobCard';
import { SurveyorJobCard } from '@/features/survey/jobs/SurveyorJobCard';
import { store } from '@/store';
import type { Job, Role } from '@/types/domain';
import type { SurveyorJobSummary } from '@/types/surveyor';

vi.mock('@/features/manager/ManagerLayout', () => ({ ManagerLayout: () => <Outlet /> }));
vi.mock('@/features/survey/layout/SurveyorLayout', () => ({ SurveyorLayout: () => <Outlet /> }));
vi.mock('@/features/manager/ManagerDashboardPage', () => ({ ManagerDashboardPage: ManagementJobs }));
vi.mock('@/features/survey/jobs/MyJobsPage', () => ({ MyJobsPage: SurveyJobs }));
vi.mock('@/features/jobs/JobDetailsPage', () => ({ JobDetailsPage: JobScreen }));
vi.mock('@/features/createJob/CreateJobPage', () => ({ CreateJobPage: JobScreen }));
vi.mock('@/features/survey/overview/JobOverviewPage', () => ({ JobOverviewPage: JobScreen }));
vi.mock('@/features/survey/overview/MapPage', () => ({ MapPage: JobScreen }));
vi.mock('@/features/survey/siteinfo/SiteInfoPage', () => ({ SiteInfoPage: JobScreen }));
vi.mock('@/features/survey/runbook/BackendRunbookPage', () => ({ BackendRunbookPage: JobScreen }));

import { router } from '@/app/router';

function managementJob(ref: string): Job {
  return {
    id: ref, jobRef: ref, siteName: `Site ${ref}`, address: 'Address', status: 'new',
    createdBy: { userId: '1', role: 'Manager' },
    siteDetails: { notes: '', buildingType: 'Apartment', numUnits: 1 },
    assignmentHistory: [], attempt: 0, updatedAt: '2026-01-01T00:00:00Z',
    dirty: false, syncStatus: 'synced',
  };
}

function ManagementJobs() {
  return <JobCard job={managementJob('A')} detailsPath={PATHS.MANAGEMENT_JOB_DETAILS_ROUTE} editPath={PATHS.MANAGEMENT_EDIT_JOB_ROUTE} />;
}

function SurveyJobs() {
  const jobs: SurveyorJobSummary[] = ['A', 'B'].map((jobRef) => ({
    jobRef, siteName: `Site ${jobRef}`, address: 'Address', status: 'in_progress',
    scheduledDate: '2026-01-01', progress: null,
    sync: { state: 'synced', lastSyncedAt: '2026-01-01T00:00:00Z' }, returned: null,
  }));
  return <>{jobs.map((job) => <SurveyorJobCard key={job.jobRef} job={job} />)}</>;
}

function JobScreen() {
  const jobRef = useJobRef();
  return <>
    <p>Selected job: {jobRef || 'none'}</p>
    <Link to={PATHS.SURVEYOR_JOB_MAP_ROUTE} state={{ jobRef }}>Open map</Link>
  </>;
}

function renderAt(role: Role, entry: string | { pathname: string; state: unknown }) {
  store.dispatch(authHydrated({ userId: '7', name: 'User', role, accessToken: 'token' }));
  const memoryRouter = createMemoryRouter(router.routes, { initialEntries: [entry] });
  render(<Provider store={store}><RouterProvider router={memoryRouter} /></Provider>);
  return memoryRouter;
}

describe('job routes', () => {
  it.each(['Manager', 'TeamLead'] as const)('opens management details and editing without a job in the path for %s', async (role) => {
    const memoryRouter = renderAt(role, '/dashboard');
    fireEvent.click(screen.getByRole('link', { name: 'View more details for Site A' }));
    expect(memoryRouter.state.location.pathname).toBe('/dashboard/jobdetails');
    expect(screen.getByText('Selected job: A')).toBeTruthy();

    await act(() => memoryRouter.navigate(-1));
    fireEvent.click(screen.getByRole('link', { name: 'Edit Site A' }));
    expect(memoryRouter.state.location.pathname).toBe('/dashboard/editjob');
    expect(screen.getByText('Selected job: A')).toBeTruthy();
  });

  it('retains the selected survey job across navigation and browser history', async () => {
    const memoryRouter = renderAt('Surveyor', '/survey');
    fireEvent.click(screen.getByRole('button', { name: 'Continue Survey for Site A' }));
    expect(memoryRouter.state.location.pathname).toBe(PATHS.SURVEYOR_JOB_OVERVIEW_ROUTE);
    expect(screen.getByText('Selected job: A')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Open map' }));
    expect(memoryRouter.state.location.pathname).toBe(PATHS.SURVEYOR_JOB_MAP_ROUTE);
    expect(screen.getByText('Selected job: A')).toBeTruthy();

    await act(() => memoryRouter.navigate('/survey'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue Survey for Site B' }));
    expect(screen.getByText('Selected job: B')).toBeTruthy();
    await act(() => memoryRouter.navigate(-2));
    expect(screen.getByText('Selected job: A')).toBeTruthy();
  });

  it('restores a job from a reloaded history entry', () => {
    renderAt('Surveyor', { pathname: '/survey/jobs/runbook', state: { jobRef: 'A' } });
    expect(screen.getByText('Selected job: A')).toBeTruthy();
  });

  it('redirects an old job link to the identifier-free route', () => {
    const memoryRouter = renderAt('Surveyor', '/survey/jobs/MDU-000020/runbook');
    expect(memoryRouter.state.location.pathname).toBe('/survey/jobs/runbook');
    expect(screen.getByText('Selected job: MDU-000020')).toBeTruthy();
  });

  it.each([
    ['Surveyor', '/survey/jobs/runbook', '/survey'],
    ['Manager', '/dashboard/editjob', '/dashboard'],
    ['TeamLead', '/dashboard/jobdetails', '/dashboard'],
  ] as const)('returns %s to the job list when no job was selected', (role, path, fallback) => {
    const memoryRouter = renderAt(role, path);
    expect(memoryRouter.state.location.pathname).toBe(fallback);
  });

  it('does not turn create into edit mode', () => {
    renderAt('Manager', '/createJob');
    expect(screen.getByText('Selected job: none')).toBeTruthy();
  });
});

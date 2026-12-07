import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MyJobsPage } from '@/features/survey/jobs/MyJobsPage';
import type { SurveyorJobSummary } from '@/types/surveyor';

const query = vi.hoisted(() => ({ jobs: [] as SurveyorJobSummary[] }));

vi.mock('@/api/surveyorApi', () => ({
  useGetSurveyorJobsQuery: () => ({
    data: { assignedTo: { userId: '1', name: 'Surveyor' }, jobs: query.jobs },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

function makeJob(index: number, status: SurveyorJobSummary['status'] = 'not_started'): SurveyorJobSummary {
  return {
    jobRef: `MDU-${index}`,
    siteName: `Site ${index}`,
    address: `Address ${index}`,
    status,
    scheduledDate: '2026-12-26',
    progress: null,
    sync: { state: 'synced', lastSyncedAt: '2026-11-25T00:00:00Z' },
    returned: status === 'returned'
      ? { reason: `Reason ${index}`, returnedAt: '2026-11-25T00:00:00Z', dataRetained: true }
      : null,
  };
}

beforeEach(() => {
  query.jobs = Array.from({ length: 31 }, (_, index) =>
    makeJob(index + 1, index < 17 ? 'not_started' : 'returned'));
});

describe('surveyor job pagination', () => {
  it('shows 15 jobs per page and resets the page when the filter changes', () => {
    render(<MemoryRouter><MyJobsPage /></MemoryRouter>);
    expect(screen.getAllByRole('article')).toHaveLength(15);
    const list = screen.getAllByRole('article')[0].parentElement?.parentElement;
    expect(screen.getByRole('navigation', { name: 'Job pages' }).previousElementSibling).toBe(list);
    expect(screen.getByText('Showing 1 – 15 of 31')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Previous page' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Showing 16 – 30 of 31')).toBeTruthy();
    expect(screen.getByText('Site 16')).toBeTruthy();
    expect(screen.queryByText('Site 1')).toBeNull();

    fireEvent.change(screen.getByLabelText('Filter jobs'), { target: { value: 'not_started' } });
    expect(screen.getByText('Showing 1 – 15 of 17')).toBeTruthy();
    expect(screen.getByText('Site 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Showing 16 – 17 of 17')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Filter jobs'), { target: { value: 'returned' } });
    expect(screen.getByText('Showing 1 – 14 of 14')).toBeTruthy();
    expect(screen.getByText('Reason 18')).toBeTruthy();
  });

  it('clamps the current page when jobs disappear', () => {
    const view = render(<MemoryRouter><MyJobsPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Showing 31 – 31 of 31')).toBeTruthy();
    query.jobs = query.jobs.slice(0, 7);
    view.rerender(<MemoryRouter><MyJobsPage /></MemoryRouter>);
    expect(screen.getByText('Showing 1 – 7 of 7')).toBeTruthy();
    expect(screen.getAllByRole('article')).toHaveLength(7);
  });

  it('updates the returned banner to match the first job on each page', () => {
    query.jobs = Array.from({ length: 16 }, (_, index) => makeJob(index + 1, 'returned'));
    render(<MemoryRouter><MyJobsPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('Filter jobs'), { target: { value: 'returned' } });
    expect(screen.getByText('Reason 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Showing 16 – 16 of 16')).toBeTruthy();
    expect(screen.getByText('Reason 16')).toBeTruthy();
    expect(screen.queryByText('Reason 1')).toBeNull();
  });
});

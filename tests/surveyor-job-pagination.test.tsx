import { fireEvent, render, screen, within } from '@testing-library/react';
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

/** A calendar day (yyyy-mm-dd) relative to today, so the jobs never turn overdue. */
function daysFromToday(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function makeJob(index: number, status: SurveyorJobSummary['status'] = 'not_started'): SurveyorJobSummary {
  return {
    jobRef: `MDU-${index}`,
    siteName: `Site ${index}`,
    address: `Address ${index}`,
    status,
    scheduledDate: daysFromToday(4),
    progress: null,
    sync: { state: 'synced', lastSyncedAt: '2026-11-25T00:00:00Z' },
    returned: status === 'returned'
      ? { reason: `Reason ${index}`, returnedAt: '2026-11-25T00:00:00Z', dataRetained: true }
      : null,
  };
}

/** Job rows of the table (the header row left out). */
const jobRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);

function chooseFilter(label: string) {
  fireEvent.click(screen.getByRole('combobox', { name: 'Filter jobs' }));
  fireEvent.click(screen.getByRole('option', { name: label }));
}

beforeEach(() => {
  // jsdom has no scrolling; the filter menu scrolls its highlighted option into view.
  Element.prototype.scrollIntoView ??= vi.fn();
  query.jobs = Array.from({ length: 31 }, (_, index) =>
    makeJob(index + 1, index < 17 ? 'not_started' : 'returned'));
});

describe('surveyor job pagination', () => {
  it('shows 10 jobs per page under the table and resets the page when the filter changes', () => {
    render(<MemoryRouter><MyJobsPage /></MemoryRouter>);
    expect(jobRows()).toHaveLength(10);
    const pages = screen.getByRole('navigation', { name: 'Job pages' });
    // The page controls sit inside the table frame, under the rows.
    expect(screen.getByRole('table').parentElement?.contains(pages)).toBe(true);
    expect(within(pages).getByText('Page 1 of 4')).toBeTruthy();
    expect(screen.getByText('Showing 1 – 10 of 31')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Previous page' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Showing 11 – 20 of 31')).toBeTruthy();
    expect(screen.getByText('Page 2 of 4')).toBeTruthy();
    expect(screen.getByText('Site 11')).toBeTruthy();
    expect(screen.queryByText('Site 1')).toBeNull();

    chooseFilter('Not Started');
    expect(screen.getByText('Showing 1 – 10 of 17')).toBeTruthy();
    expect(screen.getByText('Site 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Showing 11 – 17 of 17')).toBeTruthy();
    expect(jobRows()).toHaveLength(7);
    expect((screen.getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(true);

    chooseFilter('Returned');
    expect(screen.getByText('Showing 1 – 10 of 14')).toBeTruthy();
    expect(screen.getByText('Reason 18')).toBeTruthy();
  });

  it('clamps the current page when jobs disappear', () => {
    const view = render(<MemoryRouter><MyJobsPage /></MemoryRouter>);
    for (let step = 0; step < 3; step += 1) fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Showing 31 – 31 of 31')).toBeTruthy();
    query.jobs = query.jobs.slice(0, 7);
    view.rerender(<MemoryRouter><MyJobsPage /></MemoryRouter>);
    expect(screen.getByText('Showing 1 – 7 of 7')).toBeTruthy();
    expect(screen.getByText('Page 1 of 1')).toBeTruthy();
    expect(jobRows()).toHaveLength(7);
  });

  it('sorts by site name or address from the headers: A–Z, then Z–A, then by scheduled date again', () => {
    query.jobs = [
      { ...makeJob(1), siteName: 'Charlie', address: '2 B Road' },
      { ...makeJob(2), siteName: 'alpha', address: '3 C Road' },
      { ...makeJob(3), siteName: 'Bravo', address: '1 A Road' },
    ];
    render(<MemoryRouter><MyJobsPage /></MemoryRouter>);
    const siteNames = () => jobRows().map((row) => row.querySelector('td span')?.textContent);
    const siteHeader = () => screen.getByRole('button', { name: 'Site Name' }).closest('th');
    expect(siteNames()).toEqual(['Charlie', 'alpha', 'Bravo']);

    fireEvent.click(screen.getByRole('button', { name: 'Site Name' }));
    expect(siteNames()).toEqual(['alpha', 'Bravo', 'Charlie']);
    expect(siteHeader()?.getAttribute('aria-sort')).toBe('ascending');

    fireEvent.click(screen.getByRole('button', { name: 'Site Name' }));
    expect(siteNames()).toEqual(['Charlie', 'Bravo', 'alpha']);
    expect(siteHeader()?.getAttribute('aria-sort')).toBe('descending');

    fireEvent.click(screen.getByRole('button', { name: 'Site Name' }));
    expect(siteNames()).toEqual(['Charlie', 'alpha', 'Bravo']);
    expect(siteHeader()?.getAttribute('aria-sort')).toBeNull();

    // One Address header sits in the mobile Site Name / Address column, the other heads the Address column.
    const [mobileAddress, addressColumn] = screen.getAllByRole('button', { name: 'Address' });
    fireEvent.click(addressColumn);
    expect(siteNames()).toEqual(['Bravo', 'Charlie', 'alpha']);
    expect(addressColumn.closest('th')?.getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(mobileAddress);
    expect(siteNames()).toEqual(['alpha', 'Charlie', 'Bravo']);
  });

  it('lists the nearest scheduled date first and sorts by scheduled date or status from the headers', () => {
    query.jobs = [
      { ...makeJob(1, 'in_progress'), siteName: 'Charlie', scheduledDate: daysFromToday(6) },
      { ...makeJob(2), siteName: 'alpha', scheduledDate: daysFromToday(4) },
      { ...makeJob(3, 'returned'), siteName: 'Bravo', scheduledDate: daysFromToday(5) },
    ];
    render(<MemoryRouter><MyJobsPage /></MemoryRouter>);
    const siteNames = () => jobRows().map((row) => row.querySelector('td span')?.textContent);
    const scheduledDate = () => screen.getByRole('button', { name: 'Scheduled Date' });
    expect(siteNames()).toEqual(['alpha', 'Bravo', 'Charlie']);
    expect(scheduledDate().closest('th')?.getAttribute('aria-sort')).toBe('ascending');

    fireEvent.click(scheduledDate());
    expect(siteNames()).toEqual(['Charlie', 'Bravo', 'alpha']);
    expect(scheduledDate().closest('th')?.getAttribute('aria-sort')).toBe('descending');
    fireEvent.click(scheduledDate());
    expect(siteNames()).toEqual(['alpha', 'Bravo', 'Charlie']);
    expect(scheduledDate().closest('th')?.getAttribute('aria-sort')).toBe('ascending');

    // In Progress, Not Started, Returned.
    fireEvent.click(screen.getByRole('button', { name: 'Status' }));
    expect(siteNames()).toEqual(['Charlie', 'alpha', 'Bravo']);
    expect(screen.getByRole('button', { name: 'Status' }).closest('th')?.getAttribute('aria-sort')).toBe('ascending');
    expect(scheduledDate().closest('th')?.getAttribute('aria-sort')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Status' }));
    expect(siteNames()).toEqual(['Bravo', 'alpha', 'Charlie']);
    fireEvent.click(screen.getByRole('button', { name: 'Status' }));
    expect(siteNames()).toEqual(['alpha', 'Bravo', 'Charlie']);
  });

  it('updates the returned banner to match the first job on each page', () => {
    query.jobs = Array.from({ length: 16 }, (_, index) => makeJob(index + 1, 'returned'));
    render(<MemoryRouter><MyJobsPage /></MemoryRouter>);
    chooseFilter('Returned');
    expect(screen.getByText('Reason 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Showing 11 – 16 of 16')).toBeTruthy();
    expect(screen.getByText('Reason 11')).toBeTruthy();
    expect(screen.queryByText('Reason 1')).toBeNull();
  });
});

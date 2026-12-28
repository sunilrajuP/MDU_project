import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { PATHS } from '@/app/paths';
import { SurveyorJobTable } from '@/features/survey/jobs/SurveyorJobTable';
import type { SurveyorJobSummary } from '@/types/surveyor';
import { formatDate } from '@/utils/date';

function daysFromToday(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function makeJob(overrides: Partial<SurveyorJobSummary> & Pick<SurveyorJobSummary, 'jobRef' | 'siteName'>): SurveyorJobSummary {
  return {
    address: `${overrides.siteName} address`,
    status: 'not_started',
    scheduledDate: daysFromToday(3),
    progress: null,
    sync: { state: 'synced', lastSyncedAt: '2026-11-25T00:00:00Z' },
    returned: null,
    ...overrides,
  };
}

const upcoming = makeJob({ jobRef: 'MDU-1', siteName: 'Town hall', address: 'Aparna Sarovar' });
const overdue = makeJob({ jobRef: 'MDU-2', siteName: 'Russel tower', address: 'Cyber gateway', scheduledDate: daysFromToday(-2) });
const started = makeJob({ jobRef: 'MDU-3', siteName: 'Lakeview', status: 'in_progress' });
const submitted = makeJob({ jobRef: 'MDU-4', siteName: 'Myhomes', status: 'submitted' });
const returned = makeJob({ jobRef: 'MDU-5', siteName: 'Northbank', status: 'returned' });

function Opened() {
  const location = useLocation();
  return <p>Opened {location.pathname} {JSON.stringify(location.state)}</p>;
}

function renderTable(jobs: SurveyorJobSummary[]) {
  return render(
    <MemoryRouter initialEntries={[PATHS.SURVEYOR_ROOT]}>
      <Routes>
        <Route path={PATHS.SURVEYOR_ROOT} element={<SurveyorJobTable jobs={jobs} footer={<p>Page 1 of 1</p>} />} />
        <Route path="*" element={<Opened />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('surveyor job table', () => {
  it('lists each job with its site, address, scheduled date and action, footer under the rows', () => {
    renderTable([upcoming, overdue]);
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      'Site Name / Address', 'Address', 'Status', 'Assigned Date', 'Scheduled Date', 'Action',
    ]);
    const [, firstRow] = within(table).getAllByRole('row');
    const [siteCell, addressCell] = within(firstRow).getAllByRole('cell');
    expect(within(siteCell).getByText('Town hall')).toBeTruthy();
    // Under the site name on mobile, in its own Site Address column on wider tables (CSS picks one).
    expect(within(siteCell).getByText('Aparna Sarovar')).toBeTruthy();
    expect(addressCell.textContent).toBe('Aparna Sarovar');
    expect(within(firstRow).getByText(formatDate(upcoming.scheduledDate))).toBeTruthy();
    expect(within(firstRow).getByRole('button', { name: 'Start Survey for Town hall' })).toBeTruthy();
    expect(table.parentElement?.contains(screen.getByText('Page 1 of 1'))).toBe(true);
  });

  it('opens both start and continue actions on Site Information', () => {
    const view = renderTable([upcoming, started]);
    fireEvent.click(screen.getByRole('button', { name: 'Start Survey for Town hall' }));
    expect(screen.getByText(`Opened ${PATHS.SURVEYOR_JOB_OVERVIEW_ROUTE} {"jobRef":"MDU-1","startSurvey":false}`)).toBeTruthy();
    view.unmount();

    renderTable([upcoming, started]);
    fireEvent.click(screen.getByRole('button', { name: 'Continue Survey for Lakeview' }));
    expect(screen.getByText(`Opened ${PATHS.SURVEYOR_JOB_OVERVIEW_ROUTE} {"jobRef":"MDU-3","startSurvey":true}`)).toBeTruthy();
  });

  it('opens the job when its row is clicked', () => {
    renderTable([upcoming]);
    fireEvent.click(screen.getAllByText('Aparna Sarovar')[0]);
    expect(screen.getByText(`Opened ${PATHS.SURVEYOR_JOB_OVERVIEW_ROUTE} {"jobRef":"MDU-1","startSurvey":false}`)).toBeTruthy();
  });

  it('still opens returned jobs directly for rework', () => {
    renderTable([returned]);
    fireEvent.click(screen.getByRole('button', { name: 'Rework for Northbank' }));
    expect(screen.getByText(`Opened ${PATHS.SURVEYOR_JOB_RUNBOOK_ROUTE} {"jobRef":"MDU-5","startSurvey":true}`)).toBeTruthy();
  });

  it('asks the surveyor to contact their team lead instead of opening an overdue job', () => {
    renderTable([upcoming, overdue]);
    fireEvent.click(screen.getByRole('button', { name: 'Start Survey for Russel tower' }));
    const notice = screen.getByRole('dialog', { name: 'Job is overdue' });
    expect(notice.textContent).toContain('Russel tower Scheduled date has passed.');
    expect(screen.queryByText(/^Opened/)).toBeNull();

    fireEvent.click(within(notice).getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('table')).toBeTruthy();
  });

  it('gives a submitted job no action', () => {
    renderTable([submitted]);
    const [, row] = within(screen.getByRole('table')).getAllByRole('row');
    expect(within(row).queryByRole('button')).toBeNull();
    fireEvent.click(row);
    expect(screen.queryByText(/^Opened/)).toBeNull();
  });
});

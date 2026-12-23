import { configureStore } from '@reduxjs/toolkit';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { baseApi } from '@/api/baseApi';
import authReducer, { authHydrated } from '@/features/auth/authSlice';
import jobsReducer, { jobsHydrated, jobUpserted } from '@/features/jobs/jobsSlice';
import { ManagerJobListPage } from '@/features/manager/ManagerJobListPage';
import teamReducer, { usersHydrated } from '@/features/teamlead/teamSlice';
import { NotificationProvider } from '@/components/ui/NotificationProvider';
import tableStyles from '@/features/jobs/components/JobTable.module.scss';
import type { Job, User } from '@/types/domain';

const editJobMock = vi.hoisted(() => vi.fn());
const assignJobMock = vi.hoisted(() => vi.fn());

vi.mock('@/api/baseApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/baseApi')>();
  const { useSelector } = await import('react-redux');
  return {
    ...actual,
    useGetJobsQuery: () => {
      const state = useSelector((root: { jobs: { entities: Record<string, Job> } }) => root.jobs);
      return { data: { jobs: Object.values(state.entities) }, isFetching: false, isError: false };
    },
    useGetJobQuery: () => ({}),
    useGetUsersQuery: () => ({ isLoading: false, isError: false }),
  };
});

vi.mock('@/api/surveyorApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/surveyorApi')>();
  return { ...actual, useGetSiteInfoQuery: () => ({ data: undefined }) };
});

vi.mock('@/features/jobs/jobsThunks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/jobs/jobsThunks')>();
  return { ...actual, editJob: editJobMock, assignJobsLocalFirst: assignJobMock };
});

// Far enough ahead that no fixture is ever overdue.
const FUTURE = '2099-12-20';

function makeJob(index: number, overrides: Partial<Job> = {}): Job {
  return {
    id: String(index),
    jobRef: `MDU-${index}`,
    siteName: `Site ${index}`,
    address: `Address ${index}`,
    status: 'new',
    createdDate: '2026-11-01',
    scheduledDate: FUTURE,
    createdBy: { userId: '1', role: 'Manager' },
    siteDetails: {},
    assignmentHistory: [],
    attempt: 0,
    updatedAt: '2026-11-01T00:00:00Z',
    dirty: false,
    syncStatus: 'synced',
    ...overrides,
  };
}

const TEAM: User[] = [
  { id: '21', name: 'Yashwanth', role: 'TeamLead' },
  { id: '22', name: 'Priya', role: 'TeamLead' },
  { id: '31', name: 'Sowmya', role: 'Surveyor' },
];

function renderList(
  jobs: Job[],
  { role = 'TeamLead', search = '', users = [], filter = 'total' }: {
    role?: 'Manager' | 'TeamLead'; search?: string; users?: User[]; filter?: string;
  } = {},
) {
  const store = configureStore({
    reducer: { auth: authReducer, jobs: jobsReducer, team: teamReducer, api: baseApi.reducer },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(baseApi.middleware),
  });
  store.dispatch(authHydrated({ userId: '1', name: 'User', role, accessToken: 'test-token' }));
  store.dispatch(jobsHydrated(jobs));
  store.dispatch(usersHydrated(users));
  render(
    <Provider store={store}>
      <NotificationProvider>
        <MemoryRouter initialEntries={[`/dashboard/jobs/${filter}${search}`]}>
          <Routes>
            <Route path="/dashboard/jobs/:filter" element={<ManagerJobListPage />} />
          </Routes>
        </MemoryRouter>
      </NotificationProvider>
    </Provider>,
  );
  return store;
}

function checkbox(name: string) {
  return screen.getByRole('checkbox', { name }) as HTMLInputElement;
}

function rowNames() {
  // The site cell also contains the mobile address. Read the job's named
  // details action so ordering assertions still compare complete site names.
  return bodyRows().map((row) => within(row).getByRole('button', { name: /^View more details for / })
    .getAttribute('aria-label')!.replace('View more details for ', ''));
}

function bodyRows() {
  return within(screen.getByRole('table')).getAllByRole('row').slice(1);
}

function openPanel(name: string) {
  const button = screen.getByRole('button', { name });
  button.focus();
  fireEvent.click(button);
  return button;
}

beforeEach(() => {
  editJobMock.mockReset();
  assignJobMock.mockReset();
  // jsdom has no layout; the rows-per-page menu scrolls its active option into view.
  Element.prototype.scrollIntoView ??= vi.fn();
});

describe('management job table', () => {
  it('shows each job as a table row with the design columns', () => {
    renderList([
      makeJob(2, {
        siteName: 'Orchid Terrace 212',
        address: 'Shoreditch Street, Amber Wollert VIC 3750',
        status: 'new',
        scheduledDate: '2099-12-20',
        assigneeName: 'Yashwanth',
        createdByName: 'Yashwanth',
      }),
      makeJob(1, {
        siteName: 'CN Tower Towers 092',
        status: 'in_progress',
        scheduledDate: '2099-12-18',
        assigneeName: 'Yashwanth',
        latestSurveyorName: 'Sowmya',
      }),
    ]);

    const headers = screen.getAllByRole('columnheader');
    expect(headers).toHaveLength(9);
    // jsdom does not apply Sass: both responsive label variants are present.
    for (const name of ['Job Title', 'Site Name', 'Address']) {
      expect(within(headers[1]).getByRole('button', { name })).toBeTruthy();
    }
    expect([2, 3, 4, 6, 7].map((index) => headers[index].textContent)).toEqual([
      'Location', 'Lead', 'Surveyor', 'Status', 'Created By',
    ]);
    expect(within(headers[5]).getByText('Scheduled Date')).toBeTruthy();
    expect(within(headers[5]).getByText('Date', { exact: true })).toBeTruthy();
    expect(within(headers[8]).getByText('Actions')).toBeTruthy();
    expect(within(headers[8]).getByText('Action')).toBeTruthy();

    const [first, second] = bodyRows();
    const firstCells = within(first).getAllByRole('cell');
    expect(within(firstCells[1]).getByText('Orchid Terrace 212')).toBeTruthy();
    expect(within(firstCells[1]).getByText('Shoreditch Street, Amber Wollert VIC 3750')).toBeTruthy();
    expect(firstCells.slice(2, 8).map((cell) => cell.textContent)).toEqual([
      'Shoreditch Street, Amber Wollert VIC 3750',
      'Yashwanth',
      'Unassigned',
      'Yet to Assign: 20/12/2099',
      'Yet to Assign',
      'Yashwanth',
    ]);
    expect(within(second).getByText('Sowmya')).toBeTruthy();
    expect(within(second).getByText('In Progress')).toBeTruthy();
    expect(within(second).getByText('Not available')).toBeTruthy();
  });

  it.each(['Manager', 'TeamLead'] as const)('keeps the full address with the site and reveals it on focus for %s', (role) => {
    const address = '123 Very Long Shoreditch Street, Amber Wollert VIC 3750, Rear Entrance';
    renderList([makeJob(1, { siteName: 'Orchid Terrace', address })], { role });
    const siteCell = within(bodyRows()[0]).getAllByRole('cell')[1];
    expect(within(siteCell).getByText('Orchid Terrace').getAttribute('title')).toBe('Orchid Terrace');
    const addressText = within(siteCell).getByText(address);
    const addressControl = addressText.parentElement!;
    expect(addressControl.tabIndex).toBe(0);
    expect(within(siteCell).queryByRole('tooltip', { hidden: true })).toBeNull();

    fireEvent.focus(addressControl);
    expect(within(siteCell).getByRole('tooltip', { hidden: true }).textContent).toBe(address);
    fireEvent.keyDown(addressControl, { key: 'Escape' });
    expect(within(siteCell).queryByRole('tooltip', { hidden: true })).toBeNull();
    fireEvent.blur(addressControl);
    fireEvent.mouseEnter(addressControl);
    expect(within(siteCell).getByRole('tooltip', { hidden: true }).textContent).toBe(address);
    fireEvent.mouseLeave(addressControl);
    expect(within(siteCell).queryByRole('tooltip', { hidden: true })).toBeNull();
  });

  it('associates the scheduled date with the display status for mobile users', () => {
    renderList([
      makeJob(1, { siteName: 'Open Site', status: 'new' }),
      makeJob(2, { siteName: 'Progress Site', status: 'in_progress' }),
    ]);

    const open = screen.getByText('Open Site').closest('tr')!;
    const progress = screen.getByText('Progress Site').closest('tr')!;
    const openDate = within(open).getByText('Yet to Assign:').parentElement!;
    const progressDate = within(progress).getByText('In Progress:').parentElement!;
    expect(openDate.getAttribute('data-status')).toBe('new');
    expect(progressDate.getAttribute('data-status')).toBe('in_progress');
    expect(openDate.textContent).toContain('20/12/2099');
  });

  it.each([
    ['Manager', 'Surveyor', tableStyles.colSurveyor],
    ['TeamLead', 'Lead', tableStyles.colLead],
  ] as const)('marks the %s tablet column and keeps row actions available', (role, label, columnClass) => {
    renderList([makeJob(1, { siteName: 'Open Site' })], { role });
    const table = screen.getByRole('table');
    const row = bodyRows()[0];
    expect(table.parentElement?.getAttribute('data-management-role')).toBe(role);
    expect(within(table).getByRole('columnheader', { name: label }).classList.contains(columnClass)).toBe(true);
    expect(row.querySelectorAll(`.${columnClass}`)).toHaveLength(1);
    expect(within(row).getByRole('button', { name: 'View more details for Open Site' })).toBeTruthy();
    expect(within(row).getByRole('button', { name: 'Edit Open Site' })).toBeTruthy();
  });

  it('opens Job Details in a side panel from View More and returns focus when closed', () => {
    renderList([makeJob(1, { siteName: 'Open Site', assigneeName: 'Yashwanth', latestSurveyorName: 'Sowmya' })]);

    const viewMore = openPanel('View more details for Open Site');
    const panel = screen.getByRole('dialog', { name: 'Job Details' });
    expect(panel.getAttribute('aria-modal')).toBe('true');
    expect(within(panel).getByRole('heading', { name: 'Open Site' })).toBeTruthy();
    expect(within(panel).getByText('Yet to Assign')).toBeTruthy();
    expect(within(panel).getByRole('heading', { name: 'Site Information' })).toBeTruthy();
    expect(within(panel).getByText('Address 1')).toBeTruthy();
    expect(within(panel).getByRole('heading', { name: 'Surveyor' })).toBeTruthy();
    expect(within(panel).getByText('Sowmya')).toBeTruthy();
    expect(within(panel).getByRole('progressbar', { name: 'Survey progress' }).getAttribute('aria-valuenow')).toBe('0');
    expect(within(panel).queryByRole('button', { name: 'Update' })).toBeNull();

    fireEvent.click(within(panel).getByRole('button', { name: 'Close panel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(viewMore);
  });

  it('closes the panel on Escape and on a backdrop click', () => {
    renderList([makeJob(1, { siteName: 'Open Site' })]);

    openPanel('View more details for Open Site');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    openPanel('View more details for Open Site');
    const backdrop = screen.getByRole('dialog').previousElementSibling as HTMLElement;
    fireEvent.click(backdrop);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['Manager', 'new'],
    ['TeamLead', 'new'],
    ['TeamLead', 'in_progress'],
  ] as const)('lets %s edit a %s job from details using the existing form', (role, status) => {
    renderList([makeJob(1, { siteName: 'Editable Site', status })], { role });
    expect(checkbox('Select Editable Site').disabled).toBe(false);
    expect(screen.getByRole('button', { name: 'Edit Editable Site' })).toBeTruthy();
    openPanel('View more details for Editable Site');
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Job Details' })).getByRole('button', { name: 'Edit Job' }));
    const form = screen.getByRole('dialog', { name: 'Edit Job' });
    expect((within(form).getByLabelText(/Site\/Job Name/) as HTMLInputElement).value).toBe('Editable Site');
    expect(within(form).getByRole('button', { name: 'Update' })).toBeTruthy();
    fireEvent.click(within(form).getByRole('button', { name: 'Back to job table' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('table')).toBeTruthy();
    expect(editJobMock).not.toHaveBeenCalled();
  });

  it.each([
    ['Manager', 'in_progress'],
    ['Manager', 'submitted'],
    ['Manager', 'pending_qc'],
    ['TeamLead', 'submitted'],
    ['TeamLead', 'pending_qc'],
  ] as const)('does not offer details or row editing for %s on a %s job', (role, status) => {
    renderList([makeJob(1, { siteName: 'Read Only Site', status })], { role });
    expect(checkbox('Select Read Only Site').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Edit Read Only Site' })).toBeNull();
    openPanel('View more details for Read Only Site');
    const panel = screen.getByRole('dialog', { name: 'Job Details' });
    expect(within(panel).getByRole('heading', { name: 'Read Only Site' })).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: 'Edit Job' })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Update' })).toBeNull();
    expect(editJobMock).not.toHaveBeenCalled();
  });

  it('opens Edit Job from the row; Back returns to the table and Cancel closes the panel', () => {
    renderList([makeJob(1, { siteName: 'Open Site', siteDetails: { notes: 'Gate code 42' } })]);

    const editButton = openPanel('Edit Open Site');
    const panel = screen.getByRole('dialog', { name: 'Edit Job' });
    expect((within(panel).getByLabelText(/Site\/Job Name/) as HTMLInputElement).value).toBe('Open Site');
    expect((within(panel).getByLabelText('Comments') as HTMLTextAreaElement).value).toBe('Gate code 42');
    expect(within(panel).getByRole('button', { name: 'Update' })).toBeTruthy();

    fireEvent.click(within(panel).getByRole('button', { name: 'Back to job table' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('table')).toBeTruthy();
    expect(document.activeElement).toBe(editButton);

    openPanel('Edit Open Site');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(editJobMock).not.toHaveBeenCalled();
  });

  it('saves with Update, then shows the updated Job Details and table row', async () => {
    const store = renderList([makeJob(1, { siteName: 'Open Site' })]);
    editJobMock.mockImplementation((input: { id: string; siteName: string }) => (dispatch: typeof store.dispatch) => {
      const saved = { ...store.getState().jobs.entities[input.id], siteName: input.siteName };
      dispatch(jobUpserted(saved));
      return { unwrap: () => Promise.resolve(saved) };
    });

    openPanel('Edit Open Site');
    const panel = screen.getByRole('dialog', { name: 'Edit Job' });
    fireEvent.change(within(panel).getByLabelText(/Site\/Job Name/), { target: { value: 'Renamed Site' } });
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Update' }));
    });

    expect(editJobMock).toHaveBeenCalledWith(expect.objectContaining({
      id: '1',
      siteName: 'Renamed Site',
      siteAddress: 'Address 1',
      scheduledDate: FUTURE,
    }));
    const details = await screen.findByRole('dialog', { name: 'Job Details' });
    expect(within(details).getByRole('heading', { name: 'Renamed Site' })).toBeTruthy();
    expect(within(bodyRows()[0]).getByText('Renamed Site')).toBeTruthy();
  });

  it('keeps the edit form open and shows the error when saving fails', async () => {
    renderList([makeJob(1, { siteName: 'Open Site' })]);
    editJobMock.mockImplementation(() => () => ({ unwrap: () => Promise.reject('Connect to the internet to edit a job.') }));

    openPanel('Edit Open Site');
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Update' }));
    });

    const panel = screen.getByRole('dialog', { name: 'Edit Job' });
    await waitFor(() => expect(within(panel).getByText('Connect to the internet to edit a job.')).toBeTruthy());
  });

  it('offers Edit Job only for editable jobs, while View More stays available', () => {
    renderList([
      makeJob(2, { siteName: 'Open Site', status: 'new' }),
      makeJob(1, { siteName: 'QC Site', status: 'pending_qc' }),
    ]);

    expect(screen.getByRole('button', { name: 'Edit Open Site' }).getAttribute('aria-haspopup')).toBe('dialog');
    expect(screen.queryByRole('button', { name: 'Edit QC Site' })).toBeNull();

    openPanel('View more details for QC Site');
    expect(within(screen.getByRole('dialog', { name: 'Job Details' })).getByText('Pending QC')).toBeTruthy();
  });

  it('pages 10 rows at a time and changes the rows per page from the table footer', () => {
    renderList(Array.from({ length: 31 }, (_, index) => makeJob(index + 1)));

    expect(bodyRows()).toHaveLength(10);
    expect(screen.getByText('Showing 1 – 10 of 31')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Page 1 of 4' }).getAttribute('aria-current')).toBe('page');
    expect((screen.getByRole('button', { name: 'Previous page' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Showing 11 – 20 of 31')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Page 2 of 4' }).getAttribute('aria-current')).toBe('page');

    fireEvent.click(screen.getByRole('combobox', { name: 'Rows per page' }));
    fireEvent.click(screen.getByRole('option', { name: '25' }));
    expect(bodyRows()).toHaveLength(25);
    expect(screen.getByText('Showing 1 – 25 of 31')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Page 2 of 2' }));
    expect(bodyRows()).toHaveLength(6);
    expect((screen.getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('marks the Scheduled Date column when sorted by schedule', () => {
    renderList([makeJob(1)], { search: '?sort=schedule' });
    const header = screen.getAllByRole('columnheader').find((cell) => cell.textContent?.startsWith('Scheduled Date'));
    expect(header?.getAttribute('aria-sort')).toBe('ascending');
  });

  describe('sorting by Job Title, Location, Scheduled Date or Status', () => {
    const JOBS = [
      makeJob(3, { siteName: 'Charlie', address: '2 B Road', scheduledDate: '2099-12-21', status: 'in_progress' }),
      makeJob(2, { siteName: 'alpha', address: '3 C Road', scheduledDate: '2099-12-19', status: 'new' }),
      makeJob(1, { siteName: 'Bravo', address: '1 A Road', scheduledDate: '2099-12-20', status: 'returned' }),
    ];
    const header = (name: string) => screen.getByRole('button', { name }).closest('th');

    it.each(['Manager', 'TeamLead'] as const)('sorts by the mobile Address control for %s without changing to site order', (role) => {
      renderList(JOBS, { role });
      fireEvent.click(screen.getByRole('button', { name: 'Address', exact: true }));
      expect(rowNames()).toEqual(['Bravo', 'Charlie', 'alpha']);
      expect(header('Location')?.getAttribute('aria-sort')).toBe('ascending');
      expect(screen.getByRole('combobox', { name: 'Sort jobs' }).textContent).toContain('Location');
      fireEvent.click(screen.getByRole('button', { name: 'Address', exact: true }));
      expect(rowNames()).toEqual(['alpha', 'Charlie', 'Bravo']);
      expect(header('Location')?.getAttribute('aria-sort')).toBe('descending');
      fireEvent.click(screen.getByRole('button', { name: 'Address', exact: true }));
      expect(rowNames()).toEqual(['Charlie', 'alpha', 'Bravo']);
      expect(header('Location')?.getAttribute('aria-sort')).toBeNull();
    });

    it('sorts A–Z, then Z–A, then returns to the default order when a header is clicked', () => {
      renderList(JOBS);
      expect(rowNames()).toEqual(['Charlie', 'alpha', 'Bravo']);

      fireEvent.click(screen.getByRole('button', { name: 'Job Title' }));
      expect(rowNames()).toEqual(['alpha', 'Bravo', 'Charlie']);
      expect(header('Job Title')?.getAttribute('aria-sort')).toBe('ascending');

      fireEvent.click(screen.getByRole('button', { name: 'Job Title' }));
      expect(rowNames()).toEqual(['Charlie', 'Bravo', 'alpha']);
      expect(header('Job Title')?.getAttribute('aria-sort')).toBe('descending');

      fireEvent.click(screen.getByRole('button', { name: 'Job Title' }));
      expect(rowNames()).toEqual(['Charlie', 'alpha', 'Bravo']);
      expect(header('Job Title')?.getAttribute('aria-sort')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Location' }));
      expect(rowNames()).toEqual(['Bravo', 'Charlie', 'alpha']);
      expect(header('Location')?.getAttribute('aria-sort')).toBe('ascending');
      expect(header('Job Title')?.getAttribute('aria-sort')).toBeNull();
      expect(screen.getByRole('combobox', { name: 'Sort jobs' }).textContent).toContain('Location');
    });

    it('sorts by scheduled date, earliest then latest first, and by status label', () => {
      renderList(JOBS);
      const scheduledDate = () => screen.getByRole('button', { name: /^Scheduled Date/ });

      fireEvent.click(scheduledDate());
      expect(rowNames()).toEqual(['alpha', 'Bravo', 'Charlie']);
      expect(scheduledDate().closest('th')?.getAttribute('aria-sort')).toBe('ascending');
      fireEvent.click(scheduledDate());
      expect(rowNames()).toEqual(['Charlie', 'Bravo', 'alpha']);
      expect(scheduledDate().closest('th')?.getAttribute('aria-sort')).toBe('descending');
      fireEvent.click(scheduledDate());
      expect(rowNames()).toEqual(['Charlie', 'alpha', 'Bravo']);

      // In Progress, Returned, Yet to Assign.
      fireEvent.click(screen.getByRole('button', { name: 'Status' }));
      expect(rowNames()).toEqual(['Charlie', 'Bravo', 'alpha']);
      expect(header('Status')?.getAttribute('aria-sort')).toBe('ascending');
      fireEvent.click(screen.getByRole('button', { name: 'Status' }));
      expect(rowNames()).toEqual(['alpha', 'Bravo', 'Charlie']);
      expect(screen.getByRole('combobox', { name: 'Sort jobs' }).textContent).toContain('Status');
    });

    it('sorts from the Sort jobs menu', () => {
      renderList(JOBS);
      fireEvent.click(screen.getByRole('combobox', { name: 'Sort jobs' }));
      fireEvent.click(screen.getByRole('option', { name: 'Job title' }));
      expect(rowNames()).toEqual(['alpha', 'Bravo', 'Charlie']);
    });

    it('restores a Z–A sort from the link', () => {
      renderList(JOBS, { search: '?sort=address&dir=desc' });
      expect(rowNames()).toEqual(['alpha', 'Charlie', 'Bravo']);
      expect(header('Location')?.getAttribute('aria-sort')).toBe('descending');
    });
  });

  it('shows no table or pagination when search matches nothing', () => {
    renderList([makeJob(1)]);
    fireEvent.change(screen.getByPlaceholderText('Search sites or address'), { target: { value: 'no matches' } });
    expect(screen.getByText('No jobs match this filter.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Job pages' })).toBeNull();
  });
});

describe('selecting and assigning jobs', () => {
  function mockAssignSucceeds() {
    assignJobMock.mockImplementation(({ jobs, assignedTo }: { jobs: Job[]; assignedTo: { userId: string; role: 'TeamLead' } }) =>
      (dispatch: (action: unknown) => void) => {
        const outcomes = jobs.map((job) => {
          const saved: Job = {
            ...job,
            assignedTo,
            assigneeName: TEAM.find((user) => user.id === assignedTo.userId)?.name,
            status: 'assigned_teamlead',
            syncStatus: 'synced',
          };
          dispatch(jobUpserted(saved));
          return { job, saved };
        });
        return { unwrap: () => Promise.resolve(outcomes) };
      });
  }

  it('ticks assignable rows, and the header box selects or clears the page', () => {
    renderList([
      makeJob(3, { siteName: 'Alpha' }),
      makeJob(2, { siteName: 'Beta' }),
      makeJob(1, { siteName: 'QC Site', status: 'pending_qc' }),
    ], { role: 'Manager', users: TEAM });

    const all = checkbox('Select all jobs on this page');
    expect(checkbox('Select QC Site').disabled).toBe(true);

    fireEvent.click(checkbox('Select Alpha'));
    expect(checkbox('Select Alpha').checked).toBe(true);
    expect(all.checked).toBe(false);
    expect(all.indeterminate).toBe(true);
    expect(screen.getByRole('button', { name: 'Assign, 1 selected' })).toBeTruthy();

    fireEvent.click(all);
    expect(checkbox('Select Beta').checked).toBe(true);
    expect(checkbox('Select QC Site').checked).toBe(false);
    expect(all.checked).toBe(true);
    expect(all.indeterminate).toBe(false);
    expect(screen.getByRole('button', { name: 'Assign, 2 selected' })).toBeTruthy();

    fireEvent.click(all);
    expect(checkbox('Select Alpha').checked).toBe(false);
    expect(checkbox('Select Beta').checked).toBe(false);
    expect(screen.getByRole('button', { name: 'Assign' })).toBeTruthy();
  });

  it('asks for a selection before opening the Assign dialog', () => {
    renderList([makeJob(1, { siteName: 'Alpha' })], { role: 'Manager', users: TEAM });

    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('Tick the jobs you want to assign first.');
  });

  it('assigns the ticked jobs to the one team lead picked in the Assign dialog', async () => {
    renderList([
      makeJob(2, { siteName: 'Alpha' }),
      makeJob(1, { siteName: 'Beta' }),
    ], { role: 'Manager', users: TEAM });
    mockAssignSucceeds();

    fireEvent.click(checkbox('Select Alpha'));
    fireEvent.click(checkbox('Select Beta'));
    fireEvent.click(screen.getByRole('button', { name: 'Assign, 2 selected' }));

    const dialog = screen.getByRole('dialog', { name: 'Assign to Team Lead' });
    expect(within(dialog).getByText('2 jobs selected')).toBeTruthy();
    expect(within(dialog).getAllByRole('radio')).toHaveLength(2);
    expect(within(dialog).queryByRole('radio', { name: 'Sowmya' })).toBeNull();
    const assign = within(dialog).getByRole('button', { name: 'Assign' }) as HTMLButtonElement;
    expect(assign.disabled).toBe(true);

    fireEvent.click(within(dialog).getByRole('radio', { name: 'Priya' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Yashwanth' }));
    expect((within(dialog).getByRole('radio', { name: 'Priya' }) as HTMLInputElement).checked).toBe(false);
    await act(async () => {
      fireEvent.click(assign);
    });

    // Both jobs go in one assignment, which the sync sends as one reassign request.
    expect(assignJobMock).toHaveBeenCalledTimes(1);
    expect(assignJobMock).toHaveBeenCalledWith(expect.objectContaining({
      jobs: [expect.objectContaining({ id: '2' }), expect.objectContaining({ id: '1' })],
      assignedTo: { userId: '21', role: 'TeamLead' },
      actor: expect.objectContaining({ userId: '1', role: 'Manager' }),
    }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Assigned 2 jobs to Yashwanth.');
    expect(bodyRows().map((row) => within(row).getAllByRole('cell')[3].textContent)).toEqual(['Yashwanth', 'Yashwanth']);
    expect(checkbox('Select Alpha').checked).toBe(false);
    expect(screen.getByRole('button', { name: 'Assign' })).toBeTruthy();
  });

  it('keeps the Assign dialog open with the reason when nothing could be assigned', async () => {
    renderList([makeJob(1, { siteName: 'Alpha' })], { role: 'Manager', users: TEAM });
    assignJobMock.mockImplementation(() => () => ({
      unwrap: () => Promise.reject('You are not permitted to assign this job.'),
    }));

    fireEvent.click(checkbox('Select Alpha'));
    fireEvent.click(screen.getByRole('button', { name: 'Assign, 1 selected' }));
    const dialog = screen.getByRole('dialog', { name: 'Assign to Team Lead' });
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Priya' }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Assign' }));
    });

    expect(within(dialog).getByRole('alert').textContent).toBe('You are not permitted to assign this job.');
    expect(screen.getByRole('dialog', { name: 'Assign to Team Lead' })).toBe(dialog);
    expect(checkbox('Select Alpha').checked).toBe(true);
  });

  it('offers surveyors when a Team Lead assigns', () => {
    renderList([makeJob(1, { siteName: 'Alpha', status: 'assigned_teamlead' })], { role: 'TeamLead', users: TEAM });

    fireEvent.click(checkbox('Select Alpha'));
    fireEvent.click(screen.getByRole('button', { name: 'Assign, 1 selected' }));
    const dialog = screen.getByRole('dialog', { name: 'Assign to Surveyor' });
    expect(within(dialog).getAllByRole('radio')).toHaveLength(1);
    expect(within(dialog).getByRole('radio', { name: 'Sowmya' })).toBeTruthy();
  });
});

describe('filtering by team lead or surveyor', () => {
  const JOBS = [
    makeJob(4, { siteName: 'Alpha', assigneeName: 'Yashwanth' }),
    makeJob(3, { siteName: 'Beta', assigneeName: 'Priya' }),
    makeJob(2, { siteName: 'Gamma' }),
    makeJob(1, { siteName: 'Delta', assigneeName: 'yashwanth ' }),
  ];
  const USERS: User[] = [...TEAM, { id: '23', name: 'Kiran', role: 'TeamLead' }];

  function openFilter(name = 'Filters') {
    fireEvent.click(screen.getByRole('button', { name }));
    return screen.getByRole('dialog', { name: 'Filter' });
  }

  function listedPeople(dialog: HTMLElement) {
    return within(dialog).queryAllByRole('checkbox').map((box) => box.closest('label')?.textContent);
  }

  it.each(['Manager', 'TeamLead'] as const)(
    'shows the union of two %s assignees across pages and resets a later page on apply',
    (role) => {
      const people = ['Alana', 'Bilal', 'Cora'];
      const jobs = Array.from({ length: 36 }, (_, index) => {
        const name = people[index % people.length];
        return makeJob(index + 1, {
          siteName: `Site ${String(index + 1).padStart(2, '0')}`,
          ...(role === 'Manager' ? { assigneeName: name } : { latestSurveyorName: name }),
        });
      });
      const users: User[] = people.map((name, index) => ({
        id: String(index + 100), name, role: role === 'Manager' ? 'TeamLead' : 'Surveyor',
      }));
      renderList(jobs, { role, users, search: '?page=3&sort=site' });
      expect(screen.getByText('Showing 21 – 30 of 36')).toBeTruthy();
      fireEvent.click(checkbox('Select Site 21'));

      let dialog = openFilter();
      fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Alana' }));
      const search = within(dialog).getByRole('textbox', {
        name: role === 'Manager' ? 'Search team leads' : 'Search surveyors',
      });
      fireEvent.change(search, { target: { value: 'Bilal' } });
      fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Bilal' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

      const expected = jobs.filter((_, index) => index % 3 !== 2).map((job) => job.siteName);
      expect(screen.getByText('Showing 1 – 10 of 24')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Page 1 of 3' }).getAttribute('aria-current')).toBe('page');
      expect(rowNames()).toEqual(expected.slice(0, 10));
      expect(screen.getByRole('button', { name: 'Assign' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
      expect(screen.getByText('Showing 11 – 20 of 24')).toBeTruthy();
      expect(rowNames()).toEqual(expected.slice(10, 20));
      fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
      expect(screen.getByText('Showing 21 – 24 of 24')).toBeTruthy();
      expect(rowNames()).toEqual(expected.slice(20));

      dialog = openFilter('Filters, 2 active');
      fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Alana' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
      expect(screen.getByText('Showing 1 – 10 of 12')).toBeTruthy();
      expect(rowNames()).toEqual(jobs.filter((_, index) => index % 3 === 1).slice(0, 10).map((job) => job.siteName));
      fireEvent.change(screen.getByPlaceholderText('Search sites or address'), { target: { value: 'Site 3' } });
      expect(rowNames()).toEqual(['Site 32', 'Site 35']);
      expect(screen.getByText('Showing 1 – 2 of 2')).toBeTruthy();
    },
  );

  it.each(['Manager', 'TeamLead'] as const)(
    'combines %s multi-select with the status scope, search and descending sort',
    (role) => {
      const jobs = Array.from({ length: 24 }, (_, index) => makeJob(index + 1, {
        siteName: `Building ${String(index + 1).padStart(2, '0')}`,
        status: index < 18 ? 'new' : 'returned',
        ...(role === 'Manager'
          ? { assigneeName: index % 2 ? 'Bilal' : 'Alana' }
          : { latestSurveyorName: index % 2 ? 'Bilal' : 'Alana' }),
      }));
      renderList(jobs, { role, filter: 'new', search: '?q=Building&sort=site&dir=desc&page=2' });
      expect(screen.getByText('Showing 11 – 18 of 18')).toBeTruthy();
      const dialog = openFilter();
      fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Alana' }));
      fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Bilal' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
      expect(screen.getByText('Showing 1 – 10 of 18')).toBeTruthy();
      expect(rowNames()).toEqual(jobs.slice(0, 18).reverse().slice(0, 10).map((job) => job.siteName));
      fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
      expect(rowNames()).toEqual(jobs.slice(0, 18).reverse().slice(10).map((job) => job.siteName));
    },
  );

  it('shows only the jobs of the ticked team leads, and Reset All removes the filter', () => {
    renderList(JOBS, { role: 'Manager', users: USERS });

    let dialog = openFilter();
    // Team leads A–Z (including one with no jobs yet), then jobs with no lead; names match case-insensitively.
    expect(listedPeople(dialog)).toEqual(['Kiran', 'Priya', 'Yashwanth', 'Unassigned']);

    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Yashwanth' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Unassigned' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(rowNames()).toEqual(['Alpha', 'Gamma', 'Delta']);

    dialog = openFilter('Filters, 2 active');
    expect((within(dialog).getByRole('checkbox', { name: 'Yashwanth' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset All' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

    expect(rowNames()).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta']);
    expect(screen.getByRole('button', { name: 'Filters' })).toBeTruthy();
  });

  it('narrows the team lead list to the search text, keeping ticks that are out of view', () => {
    renderList(JOBS, { role: 'Manager', users: USERS });

    const dialog = openFilter();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Priya' }));
    const search = within(dialog).getByRole('textbox', { name: 'Search team leads' });

    fireEvent.change(search, { target: { value: ' YASH' } });
    expect(listedPeople(dialog)).toEqual(['Yashwanth']);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Yashwanth' }));

    fireEvent.change(search, { target: { value: 'zz' } });
    expect(listedPeople(dialog)).toEqual([]);
    expect(within(dialog).getByText('No team leads match “zz”.')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(rowNames()).toEqual(['Alpha', 'Beta', 'Delta']);
  });

  it('unticks the Team Lead section with Clear, without applying until Apply', () => {
    renderList(JOBS, { role: 'Manager', users: USERS });

    let dialog = openFilter();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Priya' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(rowNames()).toEqual(['Beta']);

    dialog = openFilter('Filters, 1 active');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }));
    expect(within(dialog).getAllByRole('checkbox').some((box) => (box as HTMLInputElement).checked)).toBe(false);
    expect(rowNames()).toEqual(['Beta']);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(rowNames()).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta']);
  });

  it('collapses and expands the Team Lead section', () => {
    renderList(JOBS, { role: 'Manager', users: USERS });

    const dialog = openFilter();
    const section = within(dialog).getByRole('button', { name: 'Team Lead' });
    expect(section.getAttribute('aria-expanded')).toBe('true');
    expect(within(dialog).getByRole('group', { name: 'Team Lead' })).toBeTruthy();

    fireEvent.click(section);
    expect(section.getAttribute('aria-expanded')).toBe('false');
    expect(listedPeople(dialog)).toEqual([]);

    fireEvent.click(section);
    expect(listedPeople(dialog)).toHaveLength(4);
  });

  it('lets a Team Lead filter by surveyor instead of team lead', () => {
    const jobs = [
      makeJob(4, { siteName: 'Alpha', assigneeName: 'Yashwanth', latestSurveyorName: 'Sowmya' }),
      makeJob(3, { siteName: 'Beta', assigneeName: 'Priya', latestSurveyorName: 'Ravi' }),
      makeJob(2, { siteName: 'Gamma', assigneeName: 'Yashwanth' }),
      makeJob(1, { siteName: 'Delta', assigneeName: 'Yashwanth', latestSurveyorName: 'sowmya ' }),
    ];
    renderList(jobs, { role: 'TeamLead', users: [...USERS, { id: '32', name: 'Meena', role: 'Surveyor' }] });

    const dialog = openFilter();
    expect(within(dialog).getByRole('button', { name: 'Surveyor' }).getAttribute('aria-expanded')).toBe('true');
    expect(within(dialog).queryByRole('button', { name: 'Team Lead' })).toBeNull();
    expect(within(dialog).getByRole('textbox', { name: 'Search surveyors' })).toBeTruthy();
    // Surveyors on the roster (Meena has no jobs yet) and on the jobs, A–Z, then jobs with no surveyor; no team leads.
    expect(listedPeople(dialog)).toEqual(['Meena', 'Ravi', 'Sowmya', 'Unassigned']);

    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Sowmya' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(rowNames()).toEqual(['Alpha', 'Delta']);
    expect(screen.getByRole('button', { name: 'Filters, 1 active' })).toBeTruthy();
  });

  it('keeps the current filter when the dialog is closed without applying', () => {
    renderList(JOBS, { role: 'Manager', users: USERS });

    const dialog = openFilter();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Priya' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close dialog' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(rowNames()).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta']);
  });

  it('clears the selection when the filter changes', () => {
    renderList(JOBS, { role: 'Manager', users: USERS });

    fireEvent.click(checkbox('Select Alpha'));
    const dialog = openFilter();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Yashwanth' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

    expect(checkbox('Select Alpha').checked).toBe(false);
    expect(screen.getByRole('button', { name: 'Assign' })).toBeTruthy();
  });
});

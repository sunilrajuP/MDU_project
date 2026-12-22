import { useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronLeft, Filter, Search, X } from 'lucide-react';
import { baseApi, useGetJobsQuery, useGetUsersQuery } from '@/api/baseApi';
import { latestPinnedAddress } from '@/api/pinnedAddress';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectCurrentActor } from '@/features/auth/authSlice';
import { selectAllUsers } from '@/features/teamlead/teamSlice';
import { getJobTileKey, isJobOverdue, scopeJobsToActor } from '@/features/jobs/jobStatus';
import { JobTable, JobTableRow, type JobTableSortColumn } from '@/features/jobs/components/JobTable';
import { nextColumnSort, sortByText, type SortDirection } from '@/features/jobs/sorting';
import { JobPanel, type JobPanelMode } from '@/features/jobs/components/JobPanel';
import { AssignJobsDialog, type AssignOutcome } from '@/features/jobs/components/AssignJobsDialog';
import { AssigneeFilterDialog, type AssigneeFilterOption, type AssigneeRole } from '@/features/jobs/components/AssigneeFilterDialog';
import { Select } from '@/components/ui/Select';
import { useNotification, type Notification } from '@/components/ui/notificationContext';
import { JobPagination } from '@/features/jobs/components/JobPagination';
import { TABLE_PAGE_SIZE, TABLE_PAGE_SIZES } from '@/features/jobs/tablePageSizes';
import { FILTERS, type StatusFilterKey } from '@/features/jobs/components/StatusFilterBar';
import { PATHS } from '@/app/paths';
import { canEditJob, isJobLocked } from '@/config/rules/assignment';
import type { Job, JobStatus, User } from '@/types/domain';
import styles from './ManagerJobListPage.module.scss';

const FILTER_TO_STATUS: Partial<Record<StatusFilterKey, JobStatus[]>> = {
  new: ['new'],
  assigned: ['assigned_teamlead', 'assigned_surveyor'],
  inProgress: ['in_progress'],
  submitted: ['submitted', 'pending_qc'],
  returned: ['returned'],
};

// Filter keys for jobs without a named assignee; named people use `person:<name>`.
const UNASSIGNED = 'unassigned';
const UNKNOWN = 'unknown';

/** The Team Lead name the Lead column shows for a job, when it has one. */
function leadNameOf(job: Job, users: User[]): string | undefined {
  return job.assigneeName ?? (job.assignedTo?.role === 'TeamLead'
    ? users.find((user) => user.id === job.assignedTo?.userId)?.name : undefined);
}

/** The name the filtered column shows for a job: the Lead column for Team Leads, the Surveyor column for Surveyors. */
function assigneeNameOf(job: Job, users: User[], by: AssigneeRole): string | undefined {
  return by === 'Surveyor' ? job.latestSurveyorName : leadNameOf(job, users);
}

const personKey = (name: string) => `person:${name.trim().toLocaleLowerCase()}`;

function assigneeKeyOf(job: Job, users: User[], by: AssigneeRole): string {
  const name = assigneeNameOf(job, users, by)?.trim();
  if (name) return personKey(name);
  // Only the lead can be unknown: the server hasn't said whether the job has one.
  return by === 'TeamLead' && job.leadAssignmentKnown === false ? UNKNOWN : UNASSIGNED;
}

type ListSort = 'created' | 'schedule' | JobTableSortColumn;

// The "Sort jobs" menu; the Job Title and Location headers also sort, and switch between A–Z and Z–A.
const SORT_OPTIONS: { value: ListSort; label: string }[] = [
  { value: 'created', label: 'Default' },
  { value: 'schedule', label: 'Schedule date' },
  { value: 'site', label: 'Job title' },
  { value: 'address', label: 'Location' },
];

/** Newest created first (the default order). The API can return date-only creation values; job IDs break same-day ties. */
function compareCreated(a: Job, b: Job): number {
  const aDate = a.createdDate?.slice(0, 10) ?? '';
  const bDate = b.createdDate?.slice(0, 10) ?? '';
  const dateOrder = bDate.localeCompare(aDate);
  if (dateOrder || !aDate) return dateOrder;
  return b.id.localeCompare(a.id, undefined, { numeric: true });
}

/** Earliest scheduled date first; jobs without a date go last. */
function compareSchedule(a: Job, b: Job): number {
  const aDate = a.scheduledDate?.slice(0, 10) ?? '';
  const bDate = b.scheduledDate?.slice(0, 10) ?? '';
  if (!aDate || !bDate) return Number(!aDate) - Number(!bDate);
  return aDate.localeCompare(bDate);
}

// The text each sortable column sorts by. Location is the job's address, or the address of its latest map pin
// saved on this device: the rows' address from the server's site information is only fetched for the page on screen.
const SORT_TEXT: Record<JobTableSortColumn, (job: Job) => string> = {
  site: (job) => job.siteName,
  address: (job) => latestPinnedAddress(job.jobRef || job.id, job.address),
};

const jobCount = (count: number) => `${count} ${count === 1 ? 'job' : 'jobs'}`;

function assignmentNotification(assigneeName: string, outcomes: AssignOutcome[]): Notification {
  const synced = outcomes.filter((outcome) => outcome.saved?.syncStatus === 'synced').length;
  const queued = outcomes.filter((outcome) => outcome.saved && outcome.saved.syncStatus !== 'synced').length;
  const failed = outcomes.filter((outcome) => outcome.error);
  const parts: string[] = [];
  if (synced) parts.push(`Assigned ${jobCount(synced)} to ${assigneeName}.`);
  if (queued) parts.push(`${jobCount(queued)} saved on this device; the assignment to ${assigneeName} will sync when you're online.`);
  if (failed.length) parts.push(`${jobCount(failed.length)} could not be assigned: ${failed[0].error}`);
  return { kind: failed.length ? 'error' : 'success', message: parts.join(' ') };
}

export function ManagerJobListPage() {
  const { filter: filterParam } = useParams();
  const filter = FILTERS.find((f) => f.key === filterParam)?.key;
  if (!filter) return <Navigate to={PATHS.MANAGEMENT_DASHBOARD} replace />;
  return <JobList filter={filter} />;
}

function JobList({ filter }: { filter: StatusFilterKey }) {
  const actor = useAppSelector(selectCurrentActor);
  const users = useAppSelector(selectAllUsers);
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const notify = useNotification();
  // "View More" and "Edit Job" open the job in a side panel over the table (Figma "Job panel").
  const [panel, setPanel] = useState<{ jobRef: string; mode: JobPanelMode } | null>(null);
  const [dialog, setDialog] = useState<'assign' | 'filter' | null>(null);
  // Ticked rows (by job id) and the assignee filter. Both are kept out of the URL: they hold people's names and
  // working state that a shared link shouldn't carry.
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [assigneeFilter, setAssigneeFilter] = useState<ReadonlySet<string>>(() => new Set());
  // Each role filters by the people it assigns to: a Manager by Team Lead, a Team Lead by Surveyor.
  const filterBy: AssigneeRole = actor?.role === 'TeamLead' ? 'Surveyor' : 'TeamLead';
  const assigns = actor?.role === 'Manager' || actor?.role === 'TeamLead';

  // Search, sort, page and page size live in the URL so a reload or shared link restores the same view.
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const sort = SORT_OPTIONS.find((option) => option.value === params.get('sort'))?.value ?? 'created';
  // Only Job Title and Location sort Z–A; the schedule is always earliest first.
  const direction: SortDirection = (sort === 'site' || sort === 'address') && params.get('dir') === 'desc'
    ? 'descending' : 'ascending';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const rowsParam = Number(params.get('rows'));
  const pageSize = TABLE_PAGE_SIZES.find((size) => size === rowsParam) ?? TABLE_PAGE_SIZE;
  // One update per change (router updates aren't queued); changing search/sort resets to page 1.
  const update = (changes: Record<string, string>) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value); else next.delete(key);
      }
      return next;
    }, { replace: true });
  const setSearch = (value: string) => {
    // A new search hides rows, so a selection made before it would include jobs no longer on screen.
    setSelectedIds(new Set());
    update({ q: value, page: '' });
  };
  const setSort = (value: ListSort, dir: SortDirection = 'ascending') =>
    update({ sort: value === 'created' ? '' : value, dir: dir === 'descending' ? 'desc' : '', page: '' });
  // A header click sorts A–Z, then Z–A, then returns to the default order.
  const sortByColumn = (column: JobTableSortColumn) => {
    const next = nextColumnSort<ListSort>({ key: sort, direction }, column);
    setSort(next?.key ?? 'created', next?.direction);
  };
  const setPage = (value: number) => update({ page: value > 1 ? String(value) : '' });
  const setPageSize = (value: number) => update({ rows: value === TABLE_PAGE_SIZE ? '' : String(value), page: '' });

  const { data, isFetching, isError } = useGetJobsQuery(undefined, {
    refetchOnMountOrArgChange: true,
  });
  // The filter lists every Team Lead (or Surveyor) on the roster, including ones with no jobs in this list yet.
  useGetUsersQuery({ role: filterBy === 'Surveyor' ? 'surveyor' : 'teamlead' }, { skip: !assigns });
  const apiJobs = !isFetching && !isError ? data?.jobs ?? [] : [];

  const scopedJobs = scopeJobsToActor(apiJobs, actor);

  // The dashboard tile's jobs, before the search and Lead filter.
  const tileJobs = useMemo(() => {
    let list = scopedJobs.filter((j) => j.status !== 'approved');
    if (filter === 'overdue') {
      list = list.filter(isJobOverdue);
    } else {
      const statuses = FILTER_TO_STATUS[filter];
      if (statuses) list = list.filter((j) => statuses.includes(j.status));
      if (filter === 'new' || filter === 'assigned') list = list.filter((j) => !isJobOverdue(j));
    }
    return list;
  }, [scopedJobs, filter]);

  const assigneeOptions = useMemo<AssigneeFilterOption[]>(() => {
    const options = new Map<string, AssigneeFilterOption>();
    if (assigns) {
      for (const user of users) {
        const name = user.name.trim();
        if (user.role === filterBy && name) options.set(personKey(name), { key: personKey(name), label: name });
      }
    }
    for (const job of tileJobs) {
      const key = assigneeKeyOf(job, users, filterBy);
      if (options.has(key)) continue;
      let label = assigneeNameOf(job, users, filterBy)?.trim() ?? '';
      if (key === UNASSIGNED) label = 'Unassigned';
      if (key === UNKNOWN) label = 'Not available';
      options.set(key, { key, label });
    }
    // Named people A–Z, then Unassigned, then Not available.
    const rank = (key: string) => (key === UNASSIGNED ? 1 : key === UNKNOWN ? 2 : 0);
    return [...options.values()].sort((a, b) => rank(a.key) - rank(b.key) || a.label.localeCompare(b.label));
  }, [assigns, filterBy, users, tileJobs]);

  // A ticked person who is no longer listed (e.g. after switching tiles) stops filtering.
  const activeAssigneeKeys = useMemo(
    () => new Set(assigneeOptions.filter((option) => assigneeFilter.has(option.key)).map((option) => option.key)),
    [assigneeOptions, assigneeFilter],
  );

  const visibleJobs = useMemo(() => {
    let list = tileJobs;
    if (activeAssigneeKeys.size) list = list.filter((j) => activeAssigneeKeys.has(assigneeKeyOf(j, users, filterBy)));
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((j) => j.siteName.toLowerCase().includes(q) || j.address.toLowerCase().includes(q));
    }
    if (sort === 'schedule') return [...list].sort(compareSchedule);
    const byCreated = [...list].sort(compareCreated);
    // Jobs with the same title or location stay in the default order.
    if (sort === 'site' || sort === 'address') return sortByText(byCreated, SORT_TEXT[sort], direction);
    return byCreated;
  }, [tileJobs, activeAssigneeKeys, users, filterBy, search, sort, direction]);

  const totalPages = Math.max(1, Math.ceil(visibleJobs.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const firstIndex = (currentPage - 1) * pageSize;
  const pageJobs = visibleJobs.slice(firstIndex, firstIndex + pageSize);
  const mayEdit = (job: Job) => {
    if (actor?.role === 'Manager') return job.status !== 'in_progress';
    if (actor?.role === 'TeamLead') return canEditJob(actor, job);
    return false;
  };
  // A job can be ticked for assignment exactly when its row offers Edit Job.
  const isSelectable = (job: Job) => mayEdit(job) && !isJobLocked(job);
  const selectedJobs = visibleJobs.filter((job) => selectedIds.has(job.id) && isSelectable(job));
  const pageSelectable = pageJobs.filter(isSelectable);
  const pageSelected = pageSelectable.filter((job) => selectedIds.has(job.id)).length;
  let pageSelection: 'none' | 'some' | 'all' = 'some';
  if (pageSelected === 0) pageSelection = 'none';
  else if (pageSelected === pageSelectable.length) pageSelection = 'all';

  const openPanel = (job: Job, mode: JobPanelMode) => setPanel({ jobRef: job.jobRef || job.id, mode });

  function toggleJob(job: Job, checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(job.id); else next.delete(job.id);
      return next;
    });
  }

  function togglePage() {
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const job of pageSelectable) {
        if (pageSelection === 'all') next.delete(job.id); else next.add(job.id);
      }
      return next;
    });
  }

  function openAssign() {
    if (selectedJobs.length === 0) {
      notify?.showNotification({ kind: 'error', message: 'Tick the jobs you want to assign first.' });
      return;
    }
    setDialog('assign');
  }

  function applyAssigneeFilter(keys: Set<string>) {
    setAssigneeFilter(keys);
    setSelectedIds(new Set());
    setDialog(null);
    update({ page: '' });
  }

  // The table shows the job list as last fetched; put saved jobs in it so their rows update in place.
  function replaceInJobList(saved: Job[]) {
    if (saved.length === 0) return;
    dispatch(baseApi.util.updateQueryData('getJobs', undefined, (draft) => {
      for (const job of saved) {
        const index = draft.jobs.findIndex((entry) => entry.id === job.id);
        if (index >= 0) draft.jobs[index] = job;
      }
    }));
  }

  function handleSaved(saved: Job) {
    replaceInJobList([saved]);
    // If the edit moved the job to another tile (e.g. Overdue -> Yet to Assign), show that tile's list instead,
    // so the job stays in view; the panel stays open on its details.
    const tile = getJobTileKey(saved);
    if (filter !== 'total' && tile && tile !== filter) {
      navigate(`${PATHS.MANAGEMENT_JOBS_ROUTE}/${tile}`, { replace: true });
    }
  }

  function handleAssigned({ assigneeName, outcomes }: { assigneeName: string; outcomes: AssignOutcome[] }) {
    replaceInJobList(outcomes.flatMap((outcome) => (outcome.saved ? [outcome.saved] : [])));
    // Jobs that failed stay ticked so they can be tried again.
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const outcome of outcomes) if (outcome.saved) next.delete(outcome.job.id);
      return next;
    });
    setDialog(null);
    notify?.showNotification(assignmentNotification(assigneeName, outcomes));
  }

  return (
    <div className={styles.page} data-layout="dashboard">
      <div className={styles.controls}>
        <Link to={PATHS.MANAGEMENT_DASHBOARD} className={styles.backLink}>
          <ChevronLeft size={14} aria-hidden="true" />
          Back
        </Link>

        <div className={styles.toolbar}>
          <div className={styles.searchGroup}>
            <div className={styles.searchBox}>
              <Search className={styles.searchIcon} size={19} aria-hidden="true" />
              <input
                className={styles.searchInput}
                placeholder="Search sites or address"
                aria-label="Search sites or address"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                }}
              />
              {search && (
                <button
                  type="button"
                  className={styles.clearSearchButton}
                  aria-label="Clear search"
                  onClick={() => {
                    setSearch('');
                  }}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              )}
            </div>
            <button
              type="button"
              className={`${styles.toolbarButton} ${styles.assignButton}`}
              aria-haspopup="dialog"
              aria-label={selectedJobs.length ? `Assign, ${selectedJobs.length} selected` : undefined}
              onClick={openAssign}
            >
              Assign
              {selectedJobs.length > 0 && <span className={styles.count}>{selectedJobs.length}</span>}
            </button>
          </div>

          <div className={styles.tableControls}>
            <button
              type="button"
              className={`${styles.toolbarButton} ${styles.filterButton} ${activeAssigneeKeys.size ? styles.filterActive : ''}`}
              aria-haspopup="dialog"
              aria-label={activeAssigneeKeys.size ? `Filters, ${activeAssigneeKeys.size} active` : undefined}
              onClick={() => setDialog('filter')}
            >
              <Filter size={18} aria-hidden="true" />
              Filters
              {activeAssigneeKeys.size > 0 && <span className={styles.count}>{activeAssigneeKeys.size}</span>}
            </button>
            <Select
              variant="filter"
              label="Sort jobs"
              className={styles.sortSelect}
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as ListSort);
              }}
              options={SORT_OPTIONS}
            />
          </div>
        </div>
      </div>

      {isFetching && <p className={styles.empty}>Loading jobs…</p>}
      {isError && <p className={styles.empty} role="alert">Could not load jobs from the server.</p>}
      {!isFetching && !isError && visibleJobs.length === 0 && <p className={styles.empty}>No jobs match this filter.</p>}

      {pageJobs.length > 0 && (
        <JobTable
          sort={sort === 'created' ? undefined : { key: sort, direction }}
          onSort={sortByColumn}
          selection={{ state: pageSelection, disabled: pageSelectable.length === 0, onToggleAll: togglePage }}
          footer={(
            <JobPagination
              variant="table"
              total={visibleJobs.length}
              page={currentPage}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          )}
        >
          {pageJobs.map((job) => (
            <JobTableRow
              key={job.id}
              job={job}
              onView={() => openPanel(job, 'view')}
              onEdit={mayEdit(job) ? () => openPanel(job, 'edit') : undefined}
              selection={{
                checked: selectedIds.has(job.id) && isSelectable(job),
                disabled: !isSelectable(job),
                onChange: (checked) => toggleJob(job, checked),
              }}
              assigneeTeamLead={leadNameOf(job, users)}
              latestSurveyorName={job.latestSurveyorName}
              createdByName={job.createdByName ?? users.find((u) => u.id === job.createdBy?.userId)?.name}
            />
          ))}
        </JobTable>
      )}

      {panel && (
        <JobPanel
          jobRef={panel.jobRef}
          mode={panel.mode}
          onModeChange={(mode) => setPanel((current) => (current ? { ...current, mode } : current))}
          onClose={() => setPanel(null)}
          onSaved={handleSaved}
        />
      )}

      {dialog === 'assign' && actor && (
        <AssignJobsDialog
          actor={actor}
          jobs={selectedJobs}
          onClose={() => setDialog(null)}
          onAssigned={handleAssigned}
        />
      )}

      {dialog === 'filter' && (
        <AssigneeFilterDialog
          role={filterBy}
          options={assigneeOptions}
          selected={activeAssigneeKeys}
          onApply={applyAssigneeFilter}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

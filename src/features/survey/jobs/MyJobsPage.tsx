import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { Select } from '@/components/ui/Select';
import { statusLabel } from '@/components/ui/statusLabel';
import { latestPinnedAddress } from '@/api/pinnedAddress';
import { NO_LOCAL_JOBS_MESSAGE, useGetSurveyorJobsQuery } from '@/api/surveyorApi';
import { JobPagination } from '@/features/jobs/components/JobPagination';
import { nextColumnSort, sortByValue, type ColumnSort, type SortValue } from '@/features/jobs/sorting';
import { TABLE_PAGE_SIZE } from '@/features/jobs/tablePageSizes';
import type { SurveyorJobSummary } from '@/types/surveyor';
import { ReturnedBanner } from './ReturnedView';
import { SurveyorJobTable, type SurveyorJobSortColumn } from './SurveyorJobTable';
import { isSurveyorJobOverdue, surveyorDisplayStatus } from './jobPresentation';
import { markJobListRendered } from '../sync/jobListSignal';
import styles from './MyJobsPage.module.scss';

type FilterKey = 'all' | 'not_started' | 'overdue' | 'in_progress' | 'returned';

const FILTERS: { value: FilterKey; label: string }[] = [
  { value: 'all', label: 'All Jobs' },
  { value: 'not_started', label: 'Not Started' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'returned', label: 'Returned' },
];

export const TOOLBAR_SLOT_ID = 'surveyor-toolbar-slot';

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

// What each sortable column sorts by: the address the table shows, the label of the status badge, and the
// scheduled time (unscheduled jobs go last either way).
const SORT_VALUE: Record<SurveyorJobSortColumn, (job: SurveyorJobSummary) => SortValue> = {
  site: (job) => job.siteName,
  address: (job) => latestPinnedAddress(job.jobRef, job.address),
  status: (job) => statusLabel(surveyorDisplayStatus(job)),
  schedule: (job) => (job.scheduledDate ? Date.parse(job.scheduledDate) : undefined),
};

/** The default order: nearest scheduled date first. */
const DEFAULT_SORT: ColumnSort<SurveyorJobSortColumn> = { key: 'schedule', direction: 'ascending' };

export function MyJobsPage() {
  const [filter, setFilter] = useState<FilterKey>('all');
  const [page, setPage] = useState(1);
  // A header click sorts ascending (A–Z, earliest first), then descending, then back to the default order.
  const [sort, setSort] = useState(DEFAULT_SORT);
  const { data, isLoading, isError, error, refetch } = useGetSurveyorJobsQuery(undefined, { refetchOnMountOrArgChange: true });

  // Status 0: the server could not be reached and nothing is saved on this device to show instead.
  const isOffline = isError && (error as { status?: number } | undefined)?.status === 0;

  // The background download for offline use starts once the list is on screen.
  const listLoaded = !!data;
  useEffect(() => { if (listLoaded) markJobListRendered(); }, [listLoaded]);

  const surveyorName = data?.assignedTo.name ?? '';
  const [search, setSearch] = useState('');
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // The slot lives in the layout, which only exists in the DOM after this first render.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setSlot(document.getElementById(TOOLBAR_SLOT_ID)), []);

  const query = search.trim().toLowerCase();
  const filtered = (data?.jobs ?? [])
    .filter((job) => {
      if (filter === 'all') return true;
      if (filter === 'overdue') return isSurveyorJobOverdue(job);
      // Overdue jobs are listed under Overdue only, never as Not Started.
      if (filter === 'not_started') return job.status === 'not_started' && !isSurveyorJobOverdue(job);
      return job.status === filter;
    })
    .filter((job) => !query || job.siteName.toLowerCase().includes(query) || job.address.toLowerCase().includes(query));
  // Jobs with the same value in the sorted column stay in scheduled order.
  const bySchedule = sortByValue(filtered, SORT_VALUE.schedule, 'ascending');
  const jobs = sort === DEFAULT_SORT ? bySchedule : sortByValue(bySchedule, SORT_VALUE[sort.key], sort.direction);
  const isReturnedView = filter === 'returned';
  const totalPages = Math.max(1, Math.ceil(jobs.length / TABLE_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  if (page !== currentPage) setPage(currentPage);
  const firstIndex = (currentPage - 1) * TABLE_PAGE_SIZE;
  const pageJobs = jobs.slice(firstIndex, firstIndex + TABLE_PAGE_SIZE);

  const summary = isReturnedView
    ? `${surveyorName} · ${plural(jobs.length, 'returned job')}`
    : `Total jobs - ${jobs.length}`;

  return (
    <div className={styles.page}>
      <div className={styles.toolbar}>
        {data && slot && createPortal(<p className={styles.summary}>{summary}</p>, slot)}
        <div className={styles.searchBox}>
          <Search size={19} aria-hidden="true" />
          <input
            className={styles.searchInput}
            type="text"
            aria-label="Search sites or address"
            placeholder="Search sites or address"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
          {search && (
            <button
              type="button"
              className={styles.clearSearchButton}
              aria-label="Clear search"
              onClick={() => { setSearch(''); setPage(1); }}
            >
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>
        <div className={styles.filter}>
          <Select
            variant="filter"
            label="Filter jobs"
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value as FilterKey);
              setPage(1);
            }}
            options={FILTERS}
          />
        </div>
      </div>

      {isLoading && <p role="status">Loading jobs…</p>}

      {isError && (
        <Callout tone={isOffline ? 'warning' : 'danger'}>
          {isOffline ? NO_LOCAL_JOBS_MESSAGE : 'Jobs could not be loaded.'}{' '}
          <Button type="button" variant="ghost" onClick={() => void refetch()}>
            Retry
          </Button>
        </Callout>
      )}

      {data && (
        <>
          {isReturnedView && pageJobs[0] && <ReturnedBanner job={pageJobs[0]} />}

          {jobs.length === 0 ? (
            <p className={styles.empty}>No jobs match this filter.</p>
          ) : (
            <SurveyorJobTable
              jobs={pageJobs}
              sort={sort}
              onSort={(column) => {
                setSort((current) => nextColumnSort(current, column) ?? DEFAULT_SORT);
                setPage(1);
              }}
              footer={(
                <JobPagination
                  variant="compact"
                  total={jobs.length}
                  page={currentPage}
                  pageSize={TABLE_PAGE_SIZE}
                  onPageChange={setPage}
                />
              )}
            />
          )}
        </>
      )}
    </div>
  );
}

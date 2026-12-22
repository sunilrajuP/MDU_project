import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { Select } from '@/components/ui/Select';
import { latestPinnedAddress } from '@/api/pinnedAddress';
import { useGetSurveyorJobsQuery } from '@/api/surveyorApi';
import { JobPagination } from '@/features/jobs/components/JobPagination';
import { nextColumnSort, sortByText, type ColumnSort } from '@/features/jobs/sorting';
import { TABLE_PAGE_SIZE } from '@/features/jobs/tablePageSizes';
import type { SurveyorJobSummary } from '@/types/surveyor';
import { ReturnedBanner } from './ReturnedView';
import { SurveyorJobTable, type SurveyorJobSortColumn } from './SurveyorJobTable';
import { isSurveyorJobOverdue } from './jobPresentation';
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

// The text each sortable column sorts by: the address is the one the table shows.
const SORT_TEXT: Record<SurveyorJobSortColumn, (job: SurveyorJobSummary) => string> = {
  site: (job) => job.siteName,
  address: (job) => latestPinnedAddress(job.jobRef, job.address),
};

/** Nearest scheduled date first; unscheduled jobs last. */
function compareSchedule(a: SurveyorJobSummary, b: SurveyorJobSummary): number {
  const at = a.scheduledDate ? Date.parse(a.scheduledDate) : Number.NaN;
  const bt = b.scheduledDate ? Date.parse(b.scheduledDate) : Number.NaN;
  if (Number.isNaN(at) && Number.isNaN(bt)) return 0;
  if (Number.isNaN(at)) return 1;
  if (Number.isNaN(bt)) return -1;
  return at - bt;
}

export function MyJobsPage() {
  const [filter, setFilter] = useState<FilterKey>('all');
  const [page, setPage] = useState(1);
  // Null keeps the default order (by scheduled date); a header click sorts A–Z, then Z–A, then back to null.
  const [sort, setSort] = useState<ColumnSort<SurveyorJobSortColumn> | null>(null);
  const { data, isLoading, isError, refetch } = useGetSurveyorJobsQuery(undefined, { refetchOnMountOrArgChange: true });

  const surveyorName = data?.assignedTo.name ?? '';
  const [search, setSearch] = useState('');
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById(TOOLBAR_SLOT_ID)), []);

  const query = search.trim().toLowerCase();
  const bySchedule = (data?.jobs ?? [])
    .filter((job) => {
      if (filter === 'all') return true;
      if (filter === 'overdue') return isSurveyorJobOverdue(job);
      // Overdue jobs are listed under Overdue only, never as Not Started.
      if (filter === 'not_started') return job.status === 'not_started' && !isSurveyorJobOverdue(job);
      return job.status === filter;
    })
    .filter((job) => !query || job.siteName.toLowerCase().includes(query) || job.address.toLowerCase().includes(query))
    .sort(compareSchedule);
  // Jobs with the same site name or address stay in scheduled order.
  const jobs = sort ? sortByText(bySchedule, SORT_TEXT[sort.key], sort.direction) : bySchedule;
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
        <Callout tone="danger">
          Jobs could not be loaded.{' '}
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
                setSort((current) => nextColumnSort(current, column));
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

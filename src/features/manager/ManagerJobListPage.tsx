import { useMemo } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ChevronLeft, Search, X } from 'lucide-react';
import { useGetJobsQuery } from '@/api/baseApi';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentActor } from '@/features/auth/authSlice';
import { selectAllUsers } from '@/features/teamlead/teamSlice';
import { isJobOverdue, scopeJobsToActor } from '@/features/jobs/jobStatus';
import { JobCard } from '@/features/jobs/components/JobCard';
import { Select } from '@/components/ui/Select';
import { JOB_PAGE_SIZE, JobPagination } from '@/features/jobs/components/JobPagination';
import { FILTERS, type StatusFilterKey } from '@/features/jobs/components/StatusFilterBar';
import { PATHS } from '@/app/paths';
import { canEditJob } from '@/config/rules/assignment';
import type { Job, JobStatus } from '@/types/domain';
import styles from './ManagerDashboardPage.module.scss';

const FILTER_TO_STATUS: Partial<Record<StatusFilterKey, JobStatus[]>> = {
  new: ['new'],
  assigned: ['assigned_teamlead', 'assigned_surveyor'],
  inProgress: ['in_progress'],
  submitted: ['submitted', 'pending_qc'],
  returned: ['returned'],
};

export function ManagerJobListPage() {
  const { filter: filterParam } = useParams();
  const filter = FILTERS.find((f) => f.key === filterParam)?.key;
  if (!filter) return <Navigate to={PATHS.MANAGEMENT_DASHBOARD} replace />;
  return <JobList filter={filter} />;
}

function JobList({ filter }: { filter: StatusFilterKey }) {
  const actor = useAppSelector(selectCurrentActor);
  const detailsPath = PATHS.MANAGEMENT_JOB_DETAILS_ROUTE;
  const editPath = PATHS.MANAGEMENT_EDIT_JOB_ROUTE;
  const users = useAppSelector(selectAllUsers);

  // Search, sort and page live in the URL so returning from Edit/Details restores the same view.
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const sort = params.get('sort') === 'schedule' ? 'schedule' : 'created';
  const page = Math.max(1, Number(params.get('page')) || 1);
  // One update per change (router updates aren't queued); changing search/sort resets to page 1.
  const update = (changes: Record<string, string>) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value); else next.delete(key);
      }
      return next;
    }, { replace: true });
  const setSearch = (value: string) => update({ q: value, page: '' });
  const setSort = (value: 'created' | 'schedule') => update({ sort: value === 'schedule' ? value : '', page: '' });
  const setPage = (value: number) => update({ page: value > 1 ? String(value) : '' });

  const { data, isFetching, isError } = useGetJobsQuery(undefined, {
    refetchOnMountOrArgChange: true,
  });
  const apiJobs = !isFetching && !isError ? data?.jobs ?? [] : [];

  const scopedJobs = scopeJobsToActor(apiJobs, actor);

  const visibleJobs = useMemo(() => {
    let list = scopedJobs.filter((j) => j.status !== 'approved');
    if (filter === 'overdue') {
      list = list.filter(isJobOverdue);
    } else {
      const statuses = FILTER_TO_STATUS[filter];
      if (statuses) list = list.filter((j) => statuses.includes(j.status));
      if (filter === 'new' || filter === 'assigned') list = list.filter((j) => !isJobOverdue(j));
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((j) => j.siteName.toLowerCase().includes(q) || j.address.toLowerCase().includes(q));
    }
    if (sort === 'schedule') {
      // Earliest scheduled date first; jobs without a date go last.
      return list.sort((a, b) => {
        const aDate = a.scheduledDate?.slice(0, 10) ?? '';
        const bDate = b.scheduledDate?.slice(0, 10) ?? '';
        if (!aDate || !bDate) return Number(!aDate) - Number(!bDate);
        return aDate.localeCompare(bDate);
      });
    }
    return list.sort((a, b) => {
      const aDate = a.createdDate?.slice(0, 10) ?? '';
      const bDate = b.createdDate?.slice(0, 10) ?? '';
      const dateOrder = bDate.localeCompare(aDate);
      if (dateOrder || !aDate) return dateOrder;
      // The API can return date-only creation values; server job IDs break same-day ties.
      return b.id.localeCompare(a.id, undefined, { numeric: true });
    });
  }, [scopedJobs, filter, search, sort]);

  const totalPages = Math.max(1, Math.ceil(visibleJobs.length / JOB_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const firstIndex = (currentPage - 1) * JOB_PAGE_SIZE;
  const pageJobs = visibleJobs.slice(firstIndex, firstIndex + JOB_PAGE_SIZE);
  const getEditPath = (job: Job) => {
    if (!actor) return undefined;
    if (actor.role === 'Manager') return job.status !== 'in_progress' ? editPath : undefined;
    if (actor.role === 'TeamLead') return canEditJob(actor, job) ? editPath : undefined;
    return undefined;
  };


  return (
    <div className={styles.page} data-layout="dashboard">
      <div className={styles.topRow}>
        <Link to={PATHS.MANAGEMENT_DASHBOARD} className={styles.backLink}>
          <ChevronLeft size={14} aria-hidden="true" />
          Back
        </Link>
      </div>

      <div className={styles.searchRow}>
        <div className={styles.searchBox}>
          <Search size={18} />
          <input
            className={styles.searchInput}
            placeholder="Search sites or address"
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
        <Select
          variant="filter"
          label="Sort jobs"
          value={sort}
          onChange={(e) => {
            setSort(e.target.value as 'created' | 'schedule');
          }}
          options={[
            { value: 'created', label: 'Default' },
            { value: 'schedule', label: 'Schedule date' },
          ]}
        />
      </div>

      {isFetching && <p className={styles.empty}>Loading jobs…</p>}
      {isError && <p className={styles.empty} role="alert">Could not load jobs from the server.</p>}
      {!isFetching && !isError && visibleJobs.length === 0 && <p className={styles.empty}>No jobs match this filter.</p>}

      <div className={styles.list}>
        {pageJobs.map((job) => (
          <JobCard
            key={job.id}
            job={job}
            detailsPath={detailsPath}
            editPath={getEditPath(job)}
            fromPath={`${location.pathname}${location.search}`}
            assigneeTeamLead={job.assigneeName ?? (job.assignedTo?.role === 'TeamLead'
              ? users.find((u) => u.id === job.assignedTo?.userId)?.name : undefined)}
            latestSurveyorName={job.latestSurveyorName}
            createdByName={job.createdByName ?? users.find((u) => u.id === job.createdBy?.userId)?.name}
          />
        ))}
      </div>
      <JobPagination total={visibleJobs.length} page={currentPage} onPageChange={setPage} />
    </div>
  );
}

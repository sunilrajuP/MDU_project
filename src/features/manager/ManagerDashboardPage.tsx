import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { useGetJobsQuery } from '@/api/baseApi';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentActor } from '@/features/auth/authSlice';
import { selectAllUsers } from '@/features/teamlead/teamSlice';
import { selectAllJobs } from '@/features/jobs/jobsSlice';
import { computeJobCounts, isJobOverdue, scopeJobsToActor } from '@/features/jobs/jobStatus';
import { JobCard } from '@/features/jobs/components/JobCard';
import { JOB_PAGE_SIZE, JobPagination } from '@/features/jobs/components/JobPagination';
import { StatusFilterBar, type StatusFilterKey } from '@/features/jobs/components/StatusFilterBar';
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

export function ManagerDashboardPage() {
  const actor = useAppSelector(selectCurrentActor);
  const detailsPath = PATHS.MANAGEMENT_JOB_DETAILS_ROUTE;
  const editPath = PATHS.MANAGEMENT_EDIT_JOB_ROUTE;
  const users = useAppSelector(selectAllUsers);
  const allJobs = useAppSelector(selectAllJobs);
  const jobsFromApi = allJobs.filter((job) => job.jobsApiListed);

  const [filter, setFilter] = useState<StatusFilterKey>('total');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // Keep the dashboard limited to jobs previously returned by the jobs API, including offline.
  const { isFetching } = useGetJobsQuery();

  const scopedJobs = scopeJobsToActor(jobsFromApi, actor);
  const counts = computeJobCounts(scopedJobs);
  const overdueCount = scopedJobs.filter(isJobOverdue).length;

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
    return list.sort((a, b) => {
      const aDate = a.createdDate?.slice(0, 10) ?? '';
      const bDate = b.createdDate?.slice(0, 10) ?? '';
      const dateOrder = bDate.localeCompare(aDate);
      if (dateOrder || !aDate) return dateOrder;
      // The API can return date-only creation values; server job IDs break same-day ties.
      return b.id.localeCompare(a.id, undefined, { numeric: true });
    });
  }, [scopedJobs, filter, search]);

  const totalPages = Math.max(1, Math.ceil(visibleJobs.length / JOB_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  if (page !== currentPage) setPage(currentPage);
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
      <StatusFilterBar
        counts={counts}
        overdueCount={overdueCount}
        active={filter}
        onChange={(nextFilter) => {
          setFilter(nextFilter);
          setPage(1);
        }}
      />

      <div className={styles.searchRow}>
        <div className={styles.searchBox}>
          <Search size={18} />
          <input
            className={styles.searchInput}
            placeholder="Search sites or address"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          {search && (
            <button
              type="button"
              className={styles.clearSearchButton}
              aria-label="Clear search"
              onClick={() => {
                setSearch('');
                setPage(1);
              }}
            >
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {isFetching && jobsFromApi.length === 0 && <p className={styles.empty}>Loading jobs…</p>}
      {!isFetching && visibleJobs.length === 0 && <p className={styles.empty}>No jobs match this filter.</p>}

      <div className={styles.list}>
        {pageJobs.map((job) => (
          <JobCard
            key={job.id}
            job={job}
            detailsPath={detailsPath}
            editPath={getEditPath(job)}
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

import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, MapPin } from 'lucide-react';
import { SortButton } from '@/components/ui/SortButton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { latestPinnedAddress } from '@/api/pinnedAddress';
import type { ColumnSort } from '@/features/jobs/sorting';
import type { SurveyorJobSummary } from '@/types/surveyor';
import { formatDate } from '@/utils/date';
import { isSurveyorJobOverdue, jobAction, jobActionState, surveyorDisplayStatus } from './jobPresentation';
import { OverdueNotice } from './OverdueNotice';
import { SyncBadge } from './SyncBadge';
import styles from './SurveyorJobTable.module.scss';

/** The columns whose headers sort the table when clicked. */
export type SurveyorJobSortColumn = 'site' | 'address' | 'status' | 'schedule';

interface SurveyorJobTableProps {
  /** The rows of the current page. */
  jobs: SurveyorJobSummary[];
  /** The column the rows are sorted by, marked in its header. */
  sort?: ColumnSort<SurveyorJobSortColumn>;
  /** Called when a sortable header is clicked; without it the headers are plain text. */
  onSort?: (column: SurveyorJobSortColumn) => void;
  /** Pagination, shown under the rows inside the table frame. */
  footer?: ReactNode;
}

/**
 * The Surveyor's job list as a table (Figma "My Jobs · Mobile · Table"): site name and address, scheduled date
 * (red once overdue) and an action button. Tablet-width tables add Status; wider ones split the site name and
 * address into two columns, then add Assigned Date, and name the action.
 */
export function SurveyorJobTable({ jobs, sort, onSort, footer }: Readonly<SurveyorJobTableProps>) {
  const navigate = useNavigate();
  const [overdueJob, setOverdueJob] = useState<SurveyorJobSummary | null>(null);
  const sortedBy = (column: SurveyorJobSortColumn) => (sort?.key === column ? sort.direction : undefined);
  const sortable = (column: SurveyorJobSortColumn, label: string) => (onSort
    ? (
      <SortButton direction={sortedBy(column)} order={column === 'schedule' ? 'date' : 'alphabetical'} onClick={() => onSort(column)}>
        {label}
      </SortButton>
    )
    : label);

  function openJob(job: SurveyorJobSummary) {
    const action = jobAction(job);
    if (!action) return;
    // The backend refuses to start an overdue job; ask the surveyor to contact their team lead instead.
    if (isSurveyorJobOverdue(job)) {
      setOverdueJob(job);
      return;
    }
    navigate(action.to, { state: jobActionState(job) });
  }

  return (
    <div className={styles.frame}>
      <table className={styles.table}>
        <thead>
          <tr>
            {/* On mobile this one column holds both, so its header sorts by either. */}
            <th scope="col" className={styles.colSite} aria-sort={sortedBy('site')}>
              {sortable('site', 'Site Name')}
              <span className={styles.untilMedium}> / {sortable('address', 'Address')}</span>
            </th>
            <th scope="col" className={`${styles.colAddress} ${styles.fromMedium}`} aria-sort={sortedBy('address')}>
              {sortable('address', 'Address')}
            </th>
            <th scope="col" className={`${styles.colStatus} ${styles.fromCompact}`} aria-sort={sortedBy('status')}>
              {sortable('status', 'Status')}
            </th>
            <th scope="col" className={`${styles.colDate} ${styles.fromWide}`}>Assigned Date</th>
            <th scope="col" className={styles.colDate} aria-sort={sortedBy('schedule')}>
              {sortable('schedule', 'Scheduled Date')}
            </th>
            <th scope="col" className={styles.colAction}>Action</th>
          </tr>
        </thead>
        <tbody>
          {jobs.map((job) => <JobRow key={job.jobRef} job={job} onOpen={openJob} />)}
        </tbody>
      </table>
      {footer && <div className={styles.footer}>{footer}</div>}
      {overdueJob && <OverdueNotice siteName={overdueJob.siteName} onClose={() => setOverdueJob(null)} />}
    </div>
  );
}

function JobRow({ job, onOpen }: Readonly<{ job: SurveyorJobSummary; onOpen: (job: SurveyorJobSummary) => void }>) {
  const action = jobAction(job);
  const overdue = isSurveyorJobOverdue(job);
  const address = latestPinnedAddress(job.jobRef, job.address);
  let scheduleClass = styles.upcoming;
  if (!job.scheduledDate) scheduleClass = styles.unscheduled;
  else if (overdue) scheduleClass = styles.overdue;

  return (
    // The whole row opens the job for pointer users; the Action button is the keyboard and screen reader control.
    <tr className={action ? styles.openable : undefined} onClick={action ? () => onOpen(job) : undefined}>
      <td className={styles.site}>
        <span className={styles.siteName} title={job.siteName}>{job.siteName}</span>
        {/* Mobile stacks the address under the site name; wider tables give it its own column. */}
        <SiteAddress address={address} className={`${styles.address} ${styles.untilMedium}`} />
      </td>
      <td className={`${styles.site} ${styles.fromMedium}`}>
        <SiteAddress address={address} className={`${styles.address} ${styles.addressColumn}`} />
      </td>
      <td className={styles.fromCompact}>
        <StatusBadge status={surveyorDisplayStatus(job)} />
      </td>
      <td className={`${styles.date} ${styles.fromWide}`}>
        {job.latestSurveyorAssignedAt ? formatDate(job.latestSurveyorAssignedAt) : '-'}
      </td>
      <td className={styles.date}>
        <span className={scheduleClass}>{job.scheduledDate ? formatDate(job.scheduledDate) : 'Unscheduled'}</span>
        <SyncBadge state={job.sync.state} lastSyncedAt={job.sync.lastSyncedAt} dataRetained={job.returned?.dataRetained} />
      </td>
      <td className={styles.action}>
        {action && (
          <button
            type="button"
            className={styles.actionButton}
            aria-label={`${action.label} for ${job.siteName}`}
            onClick={(event) => {
              event.stopPropagation();
              onOpen(job);
            }}
          >
            <span className={styles.actionLabel} aria-hidden="true">{action.label}</span>
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        )}
      </td>
    </tr>
  );
}

function SiteAddress({ address, className }: Readonly<{ address: string; className: string }>) {
  return (
    <span className={className} title={address}>
      <MapPin className={styles.pin} size={16} aria-hidden="true" />
      <span className={styles.addressText}>{address}</span>
    </span>
  );
}

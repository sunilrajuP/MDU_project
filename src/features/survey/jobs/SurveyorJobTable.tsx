import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, MapPin } from 'lucide-react';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { latestPinnedAddress } from '@/api/pinnedAddress';
import type { SurveyorJobSummary } from '@/types/surveyor';
import { formatDate } from '@/utils/date';
import { isSurveyorJobOverdue, jobAction, jobActionState, surveyorDisplayStatus } from './jobPresentation';
import { OverdueNotice } from './OverdueNotice';
import { SyncBadge } from './SyncBadge';
import styles from './SurveyorJobTable.module.scss';

interface SurveyorJobTableProps {
  /** The rows of the current page. */
  jobs: SurveyorJobSummary[];
  /** Pagination, shown under the rows inside the table frame. */
  footer?: ReactNode;
}

/**
 * The Surveyor's job list as a table (Figma "My Jobs · Mobile · Table"): site name and address, scheduled date
 * (red once overdue) and an action button. Wider screens split the site name and address into two columns, add
 * Status, then Assigned Date, and name the action.
 */
export function SurveyorJobTable({ jobs, footer }: Readonly<SurveyorJobTableProps>) {
  const navigate = useNavigate();
  const [overdueJob, setOverdueJob] = useState<SurveyorJobSummary | null>(null);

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
            <th scope="col" className={styles.colSite}>
              Site Name<span className={styles.untilMedium}> / Address</span>
            </th>
            <th scope="col" className={`${styles.colAddress} ${styles.fromMedium}`}>Site Address</th>
            <th scope="col" className={`${styles.colStatus} ${styles.fromMedium}`}>Status</th>
            <th scope="col" className={`${styles.colDate} ${styles.fromWide}`}>Assigned Date</th>
            <th scope="col" className={styles.colDate}>Scheduled Date</th>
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
      <td className={styles.fromMedium}>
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

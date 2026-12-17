import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Pencil, ChevronRight, MapPin } from 'lucide-react';
import type { Job } from '@/types/domain';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { getDisplayJobStatus, isJobOverdue } from '@/features/jobs/jobStatus';
import { isJobLocked } from '@/config/rules/assignment';
import { formatDate } from '@/utils/date';
import { latestPinnedAddress } from '@/api/pinnedAddress';
import { useGetSiteInfoQuery } from '@/api/surveyorApi';
import styles from './JobCard.module.scss';

interface JobCardProps {
  job: Job;
  detailsPath: string;
  editPath?: string;
  /** List page the card is shown on; Edit uses it to return to the right list after saving. */
  fromPath?: string;
  assigneeTeamLead?: string;
  createdByName?: string;
  latestSurveyorName?: string;
}

function getDaysOverdue(scheduledDate?: string): number {
  const date = scheduledDate && /^(\d{4})-(\d{2})-(\d{2})/.exec(scheduledDate);
  if (!date) return 0;

  const today = new Date();
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const scheduledUtc = Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3]));
  return Math.max(0, Math.floor((todayUtc - scheduledUtc) / 86_400_000));
}

export function JobCard({
  job,
  detailsPath,
  editPath,
  fromPath,
  assigneeTeamLead,
  createdByName,
  latestSurveyorName,
}: JobCardProps) {
  const [addressHovered, setAddressHovered] = useState(false);
  const [addressFocused, setAddressFocused] = useState(false);
  const [tooltipDismissed, setTooltipDismissed] = useState(false);
  // The address of the surveyor's latest map pin is stored with the site information on the server, so it is
  // visible from any device; the copy kept on this device covers the moment before that request returns.
  const { data: siteInfoData } = useGetSiteInfoQuery(job.jobRef || job.id);
  const displayAddress = siteInfoData?.siteInfo.siteAddress ?? latestPinnedAddress(job.jobRef || job.id, job.address);
  const creatorName = createdByName?.trim() || job.createdByName?.trim();
  const leadName = assigneeTeamLead ?? job.assigneeName
    ?? (job.leadAssignmentKnown === false ? 'Not available' : 'Unassigned');
  const overdue = isJobOverdue(job);
  const daysOverdue = overdue ? getDaysOverdue(job.scheduledDate) : 0;
  const locked = isJobLocked(job);

  return (
    <div className={styles.card}>
      <div className={styles.header}>
        <div className={styles.identity}>
          <span className={styles.siteName} title={job.siteName}>{job.siteName}</span>
          <span
            className={styles.addressContainer}
            tabIndex={0}
            onMouseEnter={() => { setAddressHovered(true); setTooltipDismissed(false); }}
            onMouseLeave={() => setAddressHovered(false)}
            onFocus={() => { setAddressFocused(true); setTooltipDismissed(false); }}
            onBlur={() => setAddressFocused(false)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setTooltipDismissed(true);
            }}
          >
            <MapPin className={styles.addressIcon} size={14} aria-hidden="true" />
            <span className={styles.address}>{displayAddress}</span>
            {(addressHovered || addressFocused) && !tooltipDismissed && (
              <span className={styles.addressTooltip} role="tooltip" aria-hidden="true">{displayAddress}</span>
            )}
          </span>
        </div>
        <StatusBadge status={getDisplayJobStatus(job)} />
      </div>

      <div className={styles.meta}>
        <div className={styles.metaItem} title={`Lead: ${leadName}`}>
          <span className={styles.metaLabel}>Lead</span>
          <span className={`${styles.metaValue} ${leadName === 'Unassigned' ? styles.unassigned : ''}`}>{leadName}</span>
        </div>
        <div className={styles.metaItem} title={`Surveyor: ${latestSurveyorName ?? 'Unassigned'}`}>
          <span className={styles.metaLabel}>Surveyor</span>
          <span className={`${styles.metaValue} ${!latestSurveyorName ? styles.unassigned : ''}`}>
            {latestSurveyorName ?? 'Unassigned'}
          </span>
        </div>
        <div className={styles.metaItem}>
          <span className={styles.metaLabel}>Scheduled</span>
          <span className={`${styles.metaValue} ${overdue ? styles.overdueValue : ''}`}>
            {job.scheduledDate ? formatDate(job.scheduledDate) : 'Unscheduled'}
          </span>
        </div>
      </div>

      <div className={styles.footer}>
        <span className={styles.creator}>
          <strong>Created by:</strong> <span>{creatorName ?? 'Not available'}</span>
        </span>
        <div className={styles.actions}>
          <Link
            to={detailsPath}
            state={{ jobRef: job.jobRef || job.id }}
            className={styles.viewMore}
            aria-label={`View more details for ${job.siteName}`}
          >
            View More
            <ChevronRight size={14} aria-hidden="true" />
          </Link>
          {editPath && !locked && (
            <Link
              to={editPath}
              state={{ jobRef: job.jobRef || job.id, from: fromPath }}
              className={styles.viewMore}
              aria-label={`Edit ${job.siteName}`}
            >
              <Pencil size={12} aria-hidden="true" />
              Edit Job
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
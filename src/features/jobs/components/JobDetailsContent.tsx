import { useId, type ReactNode } from 'react';
import { useGetJobQuery } from '@/api/baseApi';
import { useGetSiteInfoQuery } from '@/api/surveyorApi';
import { latestPinnedAddress } from '@/api/pinnedAddress';
import { useAppSelector } from '@/store/hooks';
import { selectAllUsers } from '@/features/teamlead/teamSlice';
import { getDisplayJobStatus } from '@/features/jobs/jobStatus';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { formatDate } from '@/utils/date';
import type { Job } from '@/types/domain';
import styles from './JobDetailsContent.module.scss';

const EMPTY = '—';

/**
 * Read-only job details (Figma "Job panel" view mode 212:1454): job summary, site information and surveyor cards.
 * Refreshes the job and its site information from the server while shown.
 */
export function JobDetailsContent({ job }: Readonly<{ job: Job }>) {
  const users = useAppSelector(selectAllUsers);
  const headingId = useId();
  const jobKey = job.jobRef || job.id;
  useGetJobQuery(job.id, { refetchOnMountOrArgChange: true });
  // Site information (GET /api/jobs/{jobId}/site-information), which also carries the survey progress (%).
  const siteInfoQuery = useGetSiteInfoQuery(jobKey);
  const siteInfo = siteInfoQuery.data?.siteInfo;
  const percent = siteInfo?.surveyProgress ?? 0;

  const leadName =
    job.assigneeName ?? (job.assignedTo?.role === 'TeamLead'
      ? users.find((u) => u.id === job.assignedTo?.userId)?.name : undefined) ?? 'Unassigned';
  const address = latestPinnedAddress(jobKey, siteInfo?.siteAddress ?? job.siteInformation?.siteAddress ?? job.address);

  return (
    <>
      <section className={styles.card} aria-label="Job summary">
        <div className={styles.identityRow}>
          <div className={styles.identity}>
            <span className={styles.label}>Site/Job Name</span>
            <h3 className={styles.siteName}>{job.siteName}</h3>
          </div>
          <span className={styles.status}>
            <StatusBadge status={getDisplayJobStatus(job)} />
          </span>
        </div>
        <FieldRow>
          <Field label="Created by" value={job.createdByName ?? 'Not available'} />
          <Field label="Lead" value={leadName} />
        </FieldRow>
        <FieldRow>
          <Field label="Created Date" value={formatDate(job.createdDate)} />
          <Field label="Updated date" value={formatDate(job.updatedDate)} />
        </FieldRow>
        <FieldRow>
          <Field label="Scheduled date" value={job.scheduledDate ? formatDate(job.scheduledDate) : 'Unscheduled'} />
          {leadName !== job.createdByName && (
            <Field label="Lead assigned date" value={job.teamLeadAssignedAt ? formatDate(job.teamLeadAssignedAt) : undefined} />
          )}
        </FieldRow>
        <Field label="Comments" value={job.siteDetails.notes} multiline />
      </section>

      <section className={styles.card} aria-labelledby={`${headingId}-site`}>
        <h3 id={`${headingId}-site`} className={styles.cardTitle}>Site Information</h3>
        {siteInfoQuery.isLoading && <p className={styles.note} role="status">Loading site information…</p>}
        {siteInfoQuery.isError && (
          <div className={styles.alert} role="alert">
            <p className={styles.note}>
              Could not load site information.{job.siteInformation ? ' Showing previously saved information.' : ''}
            </p>
            <Button type="button" variant="secondary" className={styles.retry} onClick={() => { void siteInfoQuery.refetch(); }}>
              Retry
            </Button>
          </div>
        )}
        <p className={styles.address}>{address}</p>
        <hr className={styles.divider} />
        <FieldRow>
          <Field label="Building / Complex" value={siteInfo?.building.name || job.buildingName} />
          <Field label="Building type" value={siteInfo?.building.type} />
        </FieldRow>
        <FieldRow>
          <Field label="Ground" value={siteInfo?.building.ground} />
        </FieldRow>
        <FieldRow>
          <Field label="Contact name" value={siteInfo?.stakeholder.name.value} />
          <Field label="Contact phone" value={siteInfo?.stakeholder.phone.value} />
        </FieldRow>
      </section>

      <section className={styles.card} aria-labelledby={`${headingId}-surveyor`}>
        <h3 id={`${headingId}-surveyor`} className={styles.cardTitle}>Surveyor</h3>
        <FieldRow>
          <Field label="Assigned to" value={job.latestSurveyorName ?? 'Unassigned'} />
          <Field label="Assigned Date" value={job.surveyorAssignedAt ? formatDate(job.surveyorAssignedAt) : undefined} />
        </FieldRow>
        <div className={styles.progress}>
          <div className={styles.progressLabels}>
            <span>Survey progress</span>
            <span className={styles.progressValue}>{percent}%</span>
          </div>
          <div
            className={styles.progressTrack}
            role="progressbar"
            aria-label="Survey progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <div className={styles.progressFill} style={{ width: `${percent}%` }} />
          </div>
        </div>
      </section>
    </>
  );
}

/** Up to two fields side by side ("Field group" in the design). */
function FieldRow({ children }: Readonly<{ children: ReactNode }>) {
  return <div className={styles.fieldRow}>{children}</div>;
}

function Field({ label, value, multiline = false }: Readonly<{ label: string; value?: string | null; multiline?: boolean }>) {
  const text = value?.trim();
  return (
    <div className={styles.field}>
      <span className={styles.label}>{label}</span>
      <p className={[styles.value, text ? '' : styles.valueEmpty, multiline ? styles.multiline : ''].filter(Boolean).join(' ')}>
        {text || EMPTY}
      </p>
    </div>
  );
}

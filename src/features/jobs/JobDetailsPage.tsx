import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useJobRef } from '@/app/useJobRef';
import { ChevronLeft } from 'lucide-react';
import { useGetJobQuery, useGetJobsQuery } from '@/api/baseApi';
import { useGetSiteInfoQuery } from '@/api/surveyorApi';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectAllUsers } from '@/features/teamlead/teamSlice';
import { selectJobByJobRefOrId } from '@/features/jobs/jobsSlice';
import { getDisplayJobStatus } from '@/features/jobs/jobStatus';
import { transitionJobLocalFirst } from '@/features/review/reviewThunks';
import { ApproveReturnDialog } from '@/features/review/ApproveReturnDialog';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { formatDate } from '@/utils/date';
import type { TransitionAction } from '@/types/domain';
import styles from './JobDetailsPage.module.scss';





interface JobDetailsPageProps {
  backPath: string;
}

export function JobDetailsPage({ backPath }: JobDetailsPageProps) {
  const jobRef = useJobRef();
  const users = useAppSelector(selectAllUsers);
  const job = useAppSelector((state) => selectJobByJobRefOrId(state, jobRef));
  const dispatch = useAppDispatch();
  const navigate = useNavigate();

  useGetJobsQuery();
  useGetJobQuery(job?.id ?? '', { skip: !job, refetchOnMountOrArgChange: true });
  // Site information (GET /api/jobs/{jobId}/site-information), which also carries the survey progress (%).
  const siteInfoQuery = useGetSiteInfoQuery(job?.jobRef ?? job?.id ?? '', { skip: !job });
  const siteInfo = siteInfoQuery.data?.siteInfo;
  const percent = siteInfo?.surveyProgress ?? 0;


  const [transitionAction, setTransitionAction] = useState<TransitionAction | null>(null);
  const [transitionError, setTransitionError] = useState<string>();
  const [transitioning, setTransitioning] = useState(false);

  if (!job) return <p className={styles.empty}>Loading job…</p>;

  const site = job.siteInformation;
  const siteFields: [string, string | number | null][] = site ? [
    ['Site name', site.siteName],
    ['Building name', site.buildingName],
    ['Building type', site.buildingType],
    ['Ground', site.ground],
    ['Basement levels', site.basementLevels],
    ['Floors', site.basementLevels === null || site.floorsAboveGround === null
      ? null : formatFloors(site.basementLevels, site.floorsAboveGround)],
    ['EUP', site.eupCount],
    ['Latitude', site.latitude],
    ['Longitude', site.longitude],
    ['Parking available', site.parkingAvailable === null ? null : site.parkingAvailable ? 'Yes' : 'No'],
    ['Access window', site.accessWindow],
    ['Entry access instructions', site.entryAccessInstructions],
    ['Access requirements', site.accessRequirements],
    ['Contact name', site.contactName],
    ['Contact email', site.contactEmail],
    ['Contact phone', site.contactPhone],
    ['Contact role', site.contactRole],
  ] : [
    ['Building name', job.buildingName ?? null],
    ['Basement levels', job.basementLevels ?? null],
    ['Floors', formatFloors(job.basementLevels, job.floorsAboveGround)],
    ['EUP', job.eupCount ?? null],
  ];

  const leadName =
    job.assigneeName ?? (job.assignedTo?.role === 'TeamLead'
      ? users.find((u) => u.id === job.assignedTo?.userId)?.name : undefined) ?? 'Unassigned';
  const surveyorName = job.latestSurveyorName ?? 'Unassigned';


  async function handleTransition(reason: string, comments: string) {
    if (!job || !transitionAction) return;
    setTransitioning(true);
    setTransitionError(undefined);
    try {
      await dispatch(transitionJobLocalFirst({ job, action: transitionAction, reason, comments })).unwrap();
      setTransitionAction(null);
    } catch (err) {
      setTransitionError(typeof err === 'string' ? err : 'Could not record the decision.');
    } finally {
      setTransitioning(false);
    }
  }

  return (
    <div className={styles.page}>
      {/* Job summary */}
      <div className={styles.footerInner}>
        <Link
          to={backPath}
          className={styles.backLink}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            void navigate(-1);
          }}
        >
          <ChevronLeft size={14} aria-hidden="true" />
          Back
        </Link>
      </div>
      <Card className={styles.card}>
        <div className={styles.identityRow}>
          <div>
            <span className={styles.code}>Site/Job Name</span>
            <h2 className={styles.siteName}>{job.siteName}</h2>
          </div>
          <div>
            <StatusBadge status={getDisplayJobStatus(job)} />
          </div>
        </div>

        <div className={styles.infoGrid}>
          <div>
            <span className={styles.label}>Created by</span>
            <p className={styles.value}>{job.createdByName ?? 'Not available'}</p>
          </div>
          <div>
            <span className={styles.label}>Lead</span>
            <p className={styles.value}>{leadName}</p>
          </div>
          {leadName !== job.createdByName && (
            <div>
              <span className={styles.label}>Assigned Date</span>
              <p className={styles.value}>
                {job.teamLeadAssignedAt ? formatDate(job.teamLeadAssignedAt) : '-'}
              </p>
            </div>
          )}
          <div>
            <span className={styles.label}>Created Date</span>
            <p className={styles.value}>{formatDate(job.createdDate) ?? "-"}</p>
          </div>
          <div>
            <span className={styles.label}>Updated date</span>
            <p className={styles.value}>{formatDate(job.updatedDate) ?? "-"}</p>
          </div>
          <div>
            <span className={styles.label}>Scheduled date</span>
            <p className={styles.value}>
              {job.scheduledDate ? formatDate(job.scheduledDate) : 'Unscheduled'}
            </p>
          </div>
        </div>
        <div>
          <span className={styles.label}>Comments</span>
          <p className={styles.value}>
            {job.siteDetails.notes || '—'}
          </p>
        </div>
      </Card>

      {/* Site information */}
      <Card className={styles.card}>
        <h3 className={styles.cardTitle}>Site information</h3>

        {loadingSiteInformation && <p role="status">Loading site information...</p>}
        {siteInformationFailed && (
          <div role="alert">
            <p>Could not load site information.{site ? ' Showing previously saved information.' : ''}</p>
            <Button type="button" variant="secondary" onClick={() => { void refetchSiteInformation(); }}>Retry</Button>
          </div>
        )}
        <p className={styles.address}>{site?.siteAddress ?? job.address}</p>

        <hr className={styles.divider} />

        <div className={styles.infoGrid}>
          <div>
            <span className={styles.label}>Building / Complex</span>
            <p className={styles.value}>{siteInfo?.building.name || job.buildingName || '—'}</p>
          </div>
          <div>
            <span className={styles.label}>Building type</span>
            <p className={styles.value}>{siteInfo?.building.type || '—'}</p>
          </div>
          <div>
            <span className={styles.label}>Ground</span>
            <p className={styles.value}>{siteInfo?.building.ground || '—'}</p>
          </div>
          <div>
            <span className={styles.label}>Contact name</span>
            <p className={styles.value}>{siteInfo?.stakeholder.name.value || '—'}</p>
          </div>
          <div>
            <span className={styles.label}>Contact phone</span>
            <p className={styles.value}>{siteInfo?.stakeholder.phone.value || '—'}</p>
          </div>
        </div>
      </Card>

      {/* Surveyor */}
      <Card className={styles.card}>
        <h3 className={styles.cardTitle}>Surveyor</h3>
        <div className={styles.infoGrid}>
          <div>
            <span className={styles.label}>Assigned to</span>
            <p className={styles.value}>{surveyorName}</p>
          </div>
          <div>
            <span className={styles.label}>Assigned Date</span>
            <p className={styles.value}>{job.surveyorAssignedAt ? formatDate(job.surveyorAssignedAt) : '-'}</p>
          </div>
        </div>
        {(
          <div>
            <div className={styles.progressHeader}>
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
        )}
      </Card>

      {transitionAction && (
        <ApproveReturnDialog
          action={transitionAction}
          submitting={transitioning}
          errorMessage={transitionError}
          onConfirm={handleTransition}
          onClose={() => setTransitionAction(null)}
        />
      )}
    </div>
  );
}
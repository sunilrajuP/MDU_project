import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useJobRef } from '@/app/useJobRef';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { Card } from '@/components/ui/Card';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { StatusChip } from '@/components/ui/StatusChip';
import { useGetSiteInfoQuery, useGetSurveyorJobQuery } from '@/api/surveyorApi';
import { PATHS } from '@/app/paths';
import { formatCoordinates, formatShortDateUpper } from '../format';
import { surveyorDisplayStatus } from '../jobs/jobPresentation';
import { hasSavedSiteInfo, toValues, validate } from '../siteinfo/siteInfoForm';
import { SiteMap, type Basemap } from './SiteMap';
import { useGpsFix } from './useGpsFix';
import styles from './JobOverviewPage.module.scss';

export function JobOverviewPage() {
  const jobRef = useJobRef();
  const navigate = useNavigate();
  const { data: job, isLoading, isError } = useGetSurveyorJobQuery(jobRef);
  const { data: siteInfoData } = useGetSiteInfoQuery(jobRef);
  const [basemap, setBasemap] = useState<Basemap>('terrain');
  const [startHovered, setStartHovered] = useState(false);
  const [startFocused, setStartFocused] = useState(false);
  const gps = useGpsFix();
  // Read on every render so a save made on the Contacts & Access page is picked up immediately.
  let localSaved = false;
  let storageError = false;
  try {
    localSaved = hasSavedSiteInfo(jobRef);
  } catch {
    storageError = true;
  }
  // Details already on the server (e.g. pre-filled by the manager or saved on another device) also count.
  const serverComplete = siteInfoData ? Object.keys(validate(toValues(siteInfoData.siteInfo))).length === 0 : false;
  const siteInfoConfirmation = { saved: localSaved || serverComplete, error: storageError && !serverComplete };

  if (isLoading) return <p role="status">Loading job…</p>;
  if (isError || !job) {
    return (
      <Callout tone="danger">
        This job could not be found. <Link to={PATHS.SURVEYOR_ROOT}>Back to My Jobs</Link>
      </Callout>
    );
  }

  const point = gps.fix ?? job.location;
  const contact = siteInfoData?.siteInfo.stakeholder;
  const actionLabel = job.status === 'returned' ? 'Rework' : job.surveyStarted ? 'Continue Survey' : 'Start Survey';
  const startBlocked = actionLabel === 'Start Survey' && !siteInfoConfirmation.saved;

  function handleStart() {
    if (startBlocked) return;
    navigate(PATHS.SURVEYOR_JOB_RUNBOOK_ROUTE, { state: { jobRef, startSurvey: true } });
  }

  return (
    <div className={styles.page}>
      <Card className={styles.header}>
        <div className={styles.headerTop}>
          <h2 className={styles.heading}>Site Information</h2>
          
          <StatusBadge status={surveyorDisplayStatus(job)} />
          
        </div>
        
        <h2 className={styles.address}>{job.siteName}</h2>
        <p className={styles.address}>{job.address}</p>
                <span className={styles.meta}>
          {job.jobRef} · SCHEDULED {formatShortDateUpper(job.scheduledDate)}
        </span>
        {job.comments?.trim() && <p className={styles.comments}>{job.comments}</p>}

        {/* <p className={styles.address}>
          Assigned to {job.assignedTo} ·{' '}
          <span className={styles.sync}>
            <Check size={12} aria-hidden="true" /> Synced {formatClock(job.sync.lastSyncedAt)}
          </span>
        </p> */}
      </Card>

      <div className={styles.columns}>
        <Card className={styles.panel}>
          <div className={styles.panelHeading}>
            <h3 className={styles.panelTitle}>Site location</h3>
            {job.location.confirmed && <StatusChip tone="success">Confirmed</StatusChip>}
          </div>
          <SiteMap
            jobRef={job.jobRef}
            variant="preview"
            basemap={basemap}
            onBasemapChange={setBasemap}
            location={job.location.latitude || job.location.longitude ? job.location : undefined}
          />
          <div className={styles.legend}>
  {/* <span className={styles.legendItem}>
    <span className={styles.legendDot} aria-hidden="true" /> Current GPS
  </span> */}
</div>
          <p className={styles.coordinates}>
            {gps.fix ? 'GPS coordinates' : 'Site coordinates'}: {formatCoordinates(point.latitude, point.longitude)}
          </p>
          {gps.error && (
            <p className={styles.error} role="alert">
              {gps.error}
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            className={styles.wide}
            onClick={() => navigate(PATHS.SURVEYOR_JOB_MAP_ROUTE, { state: { jobRef } })}
          >
            Open Map
          </Button>
        </Card>

        <Card className={styles.panel}>
          <h3 className={styles.panelTitle}>Contacts &amp; access</h3>
          {contact ? (
            <p className={styles.summary}>
              {contact.name.value}
              <br />
              {contact.role.value}
              <br />
              {contact.phone.value}
            </p>
          ) : (
            <p className={styles.summary}>Site contact and access details.</p>
          )}
          <Button
            type="button"
            variant="outline"
            className={styles.wide}
            onClick={() => navigate(PATHS.SURVEYOR_JOB_SITE_INFO_ROUTE, { state: { jobRef } })}
          >
            Edit contacts &amp; access
          </Button>
        </Card>
      </div>

      <div className={styles.actionBar}>
        {startBlocked && siteInfoConfirmation.error && (
          <Callout tone="danger">
            Could not read the Contacts &amp; Access confirmation. Check browser storage and reload.
          </Callout>
        )}
        <div
          className={styles.startAction}
          role={startBlocked ? 'group' : undefined}
          aria-label={startBlocked ? 'Start Survey unavailable' : undefined}
          aria-describedby={startBlocked && (startHovered || startFocused) ? 'start-survey-hint' : undefined}
          tabIndex={startBlocked ? 0 : undefined}
          onMouseEnter={() => setStartHovered(true)}
          onMouseLeave={() => setStartHovered(false)}
          onFocus={() => setStartFocused(true)}
          onBlur={() => setStartFocused(false)}
          onClick={(event) => { if (startBlocked) event.currentTarget.focus(); }}
        >
          {startBlocked && (startHovered || startFocused) && (
            <span id="start-survey-hint" className={styles.startHint} role="tooltip">
              Save Contacts &amp; Access before starting the survey.
            </span>
          )}
          <Button type="button" className={styles.wide} onClick={handleStart} disabled={startBlocked}>
            {actionLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

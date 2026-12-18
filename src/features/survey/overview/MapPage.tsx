import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useJobRef } from '@/app/useJobRef';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { useConfirmSiteLocationMutation, useGetSurveyorJobQuery, useSaveSiteLocationMutation } from '@/api/surveyorApi';
import { PATHS } from '@/app/paths';
import { formatCoordinates } from '../format';
import { SiteMap, type Basemap } from './SiteMap';
import styles from './MapPage.module.scss';

export function MapPage() {
  const jobRef = useJobRef();
  const navigate = useNavigate();
  const { data: job, isLoading, isError } = useGetSurveyorJobQuery(jobRef);
  const [confirmLocation, { isLoading: confirming, isError: confirmFailed }] = useConfirmSiteLocationMutation();
  const [saveLocation, { isLoading: saving, isError: pinSaveFailed }] = useSaveSiteLocationMutation();
  const [basemap, setBasemap] = useState<Basemap>('terrain');
  // Position the surveyor dragged the pin to (until the saved job refetches); confirming uses it.
  const [pinned, setPinned] = useState<{ latitude: number; longitude: number }>();

  if (isLoading) return <p role="status">Loading map…</p>;
  if (isError || !job) {
    return (
      <Callout tone="danger">
        This job could not be found. <Link to={PATHS.SURVEYOR_ROOT}>Back to My Jobs</Link>
      </Callout>
    );
  }

  async function handleConfirm() {
    if (!job) return;
    try {
      await confirmLocation({
        jobRef,
        clientRequestId: crypto.randomUUID(),
        latitude: pinned?.latitude ?? job.location.latitude,
        longitude: pinned?.longitude ?? job.location.longitude,
        accuracyM: job.location.accuracyM,
        capturedAt: new Date().toISOString(),
      }).unwrap();
    } catch {
      return;
    }
    navigate(PATHS.SURVEYOR_JOB_OVERVIEW_ROUTE, { state: { jobRef } });
  }

  return (
    <div className={styles.page}>
      <SiteMap
        jobRef={job.jobRef}
        variant="full"
        basemap={basemap}
        onBasemapChange={setBasemap}
        location={job.location.latitude || job.location.longitude ? job.location : undefined}
        onLocationChange={(next) => {
          setPinned(next);
          void saveLocation({ jobRef, ...next });
        }}
      />
      <p role="status">
        Site coordinates: {formatCoordinates(pinned?.latitude ?? job.location.latitude, pinned?.longitude ?? job.location.longitude)}
        {saving ? ' · Saving…' : pinned && !pinSaveFailed ? ' · Saved' : ''}
      </p>
      {job.address && <p>Site address: {job.address}</p>}
      {pinSaveFailed &&<Callout tone="danger">The new pin location could not be saved. Drag the pin again to retry.</Callout>}
      {confirmFailed && <Callout tone="danger">The site location could not be confirmed. Please try again.</Callout>}
      <div className={styles.actionBar}>
        <Button type="button" className={styles.wide} onClick={() => void handleConfirm()} disabled={confirming}>
          {confirming ? 'Confirming…' : 'Confirm Site Location'}
        </Button>
      </div>
    </div>
  );
}

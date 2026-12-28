import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import type { OutboxRecord } from '@/data/db/schema';
import { outboxRepo } from '@/data/repos/outboxRepo';
import { formatClock } from '../format';
import { describeRecord, describeStatus } from './describe';
import { resumeSync } from './uploadPause';
import { kickSync } from './outboxClient';
import { prefetchOfflineData } from './offlineData';
import { describeStorage, readStorageHealth, type StorageHealth } from './storage';
import type { SyncStatus } from './useSyncStatus';
import styles from './SyncSheet.module.scss';

/** Pending and failed items, with retry and (confirmed) discard. */
export function SyncSheet({ status, onClose }: Readonly<{ status: SyncStatus; onClose: () => void }>) {
  const [discarding, setDiscarding] = useState<OutboxRecord>();
  const [storage, setStorage] = useState<StorageHealth>();
  useEffect(() => {
    let live = true;
    void readStorageHealth().then((health) => { if (live) setStorage(health); });
    return () => { live = false; };
  }, []);

  const retry = async (record: OutboxRecord) => {
    await outboxRepo.retry({ id: record.id });
    kickSync(record.jobRef);
  };
  const retryAll = async () => {
    const userId = status.records[0]?.userId;
    if (userId) await outboxRepo.retry({ userId });
    kickSync();
  };
  const confirmDiscard = async () => {
    if (discarding) await outboxRepo.discard(discarding.id);
    setDiscarding(undefined);
  };

  const notDownloaded = status.readinessInfo?.incomplete.length ?? 0;
  const retryDownload = () => { void prefetchOfflineData({ retryFailed: true, listWaitMs: 0 }); };

  const readyText = status.readiness === 'running' ? 'Downloading your jobs for offline use…'
    : status.readinessInfo
      ? `${status.readinessInfo.incomplete.length ? 'Partly ready' : 'Ready for offline'} · ${status.readinessInfo.jobs} job${status.readinessInfo.jobs === 1 ? '' : 's'} · downloaded ${formatClock(new Date(status.readinessInfo.at).toISOString())}`
      : 'Not downloaded for offline use yet';

  return (
    <>
      <Modal
        title="Sync details"
        subtitle={status.online ? 'Online' : 'Offline: changes are saved on this device'}
        onClose={onClose}
        closeLabel="Close sync details"
        footer={
          <div className={styles.footer}>
            {notDownloaded > 0 && (
              <Button type="button" variant="outline" disabled={!status.online || status.readiness === 'running'} onClick={retryDownload}>
                Retry download
              </Button>
            )}
            {status.failed > 0 && <Button type="button" variant="outline" onClick={() => void retryAll()}>Retry all failed</Button>}
            <Button type="button" disabled={!status.online || status.pending === 0} onClick={() => kickSync()}>Sync now</Button>
          </div>
        }
      >
        <div className={styles.summary}>
          <span>{readyText}</span>
          <span>{status.lastSyncedAt ? `Last synced ${formatClock(new Date(status.lastSyncedAt).toISOString())}` : 'Nothing synced yet on this device'}</span>
          {status.paused === 'auth' && (
            <span className={styles.warn}>Your session expired. Sign in again to finish syncing; nothing is lost.
              {' '}<button type="button" onClick={() => resumeSync('auth')}>Try again</button></span>
          )}
          {storage?.persisted === false && <span className={styles.warn}>This browser may clear offline data when space runs low. Install the app or allow storage to keep it safe.</span>}
          {storage?.low && <span className={styles.warn}>Device storage is almost full. New photos may not save.</span>}
          {storage && <span>{describeStorage(storage)}</span>}
        </div>

        {status.records.length === 0 ? (
          <p>Everything is synced.</p>
        ) : (
          <ul className={styles.list} aria-label="Items waiting to sync">
            {status.records.map((record) => (
              <li key={record.id} className={styles.item}>
                <div className={styles.row}>
                  <span className={styles.name}>{describeRecord(record)}</span>
                  <span className={styles.meta}>{describeStatus(record)}</span>
                </div>
                <span className={styles.meta}>Job {record.jobRef}</span>
                {record.lastError && <span className={styles.error}>{record.lastError}</span>}
                <div className={styles.actions}>
                  {record.status === 'failed' && <Button type="button" variant="outline" onClick={() => void retry(record)}>Retry</Button>}
                  {record.status !== 'syncing' && <Button type="button" variant="ghost" onClick={() => setDiscarding(record)}>Discard</Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Modal>
      {discarding && (
        <ConfirmDialog
          title="Discard this change?"
          message={`"${describeRecord(discarding)}" for job ${discarding.jobRef} will not be sent to the server. Your data stays on this device, but this change will not sync.`}
          confirmLabel="Discard"
          destructive
          onConfirm={() => void confirmDiscard()}
          onCancel={() => setDiscarding(undefined)}
        />
      )}
    </>
  );
}

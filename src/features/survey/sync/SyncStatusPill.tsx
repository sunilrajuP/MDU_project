import { useState } from 'react';
import { SyncSheet } from './SyncSheet';
import { statusLabel, useSyncStatus } from './useSyncStatus';
import styles from './SyncStatusPill.module.scss';

/**
 * Surveyor connection status: Online / Offline / Syncing (n left) / Sync failed (n). Tapping opens the sync details
 * sheet. The visible label is mirrored in a polite live region so status changes are announced.
 */
export function SyncStatusPill() {
  const status = useSyncStatus();
  const [open, setOpen] = useState(false);
  const label = statusLabel(status);

  return (
    <>
      <button
        type="button"
        data-status={status.state}
        className={[styles.pill, status.state !== 'online' ? styles[status.state] : ''].join(' ')}
        aria-haspopup="dialog"
        aria-label={`${label}. Open sync details`}
        onClick={() => setOpen(true)}
      >
        <span className={styles.dot} aria-hidden="true" />
        {label}
      </button>
      <span className={styles.visuallyHidden} role="status" aria-live="polite" aria-atomic="true">Connection status: {label}</span>
      {open && <SyncSheet status={status} onClose={() => setOpen(false)} />}
    </>
  );
}

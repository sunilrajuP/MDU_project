import { useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/Button';
import { applyUpdate, dismissUpdate, getSwState, subscribeSwState } from './updateStore';
import styles from './UpdatePrompt.module.scss';

/** Non-blocking "new version" banner. Nothing reloads until the user taps Update. */
export function UpdatePrompt() {
  const { needRefresh } = useSyncExternalStore(subscribeSwState, getSwState, getSwState);
  if (!needRefresh) return null;

  return (
    <div className={styles.banner} role="status" aria-live="polite">
      <p className={styles.text}>
        A new version is available. Updating reloads the app; everything saved on this device is kept.
      </p>
      <div className={styles.actions}>
        <Button type="button" variant="ghost" onClick={dismissUpdate}>Later</Button>
        <Button type="button" onClick={applyUpdate}>Update now</Button>
      </div>
    </div>
  );
}

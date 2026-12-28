import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import styles from './OverdueNotice.module.scss';

/** Shown instead of opening an overdue job: the backend refuses to start it, so the Team Lead must reschedule. */
export function OverdueNotice({ siteName, onClose }: Readonly<{ siteName: string; onClose: () => void }>) {
  return (
    <Modal
      size="sm"
      title="Job is overdue"
      closeLabel="Close"
      onClose={onClose}
      footer={(
        <Button type="button" variant="primary" className={styles.action} onClick={onClose}>
          OK
        </Button>
      )}
    >
      <p className={styles.message}>
        <strong>{siteName}</strong> Scheduled date has passed. Please contact your Team Lead to reschedule this job.
      </p>
    </Modal>
  );
}

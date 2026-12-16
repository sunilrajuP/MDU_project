import { useRef, useState, type ReactNode } from 'react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { authRepo } from '@/data/repos/authRepo';
import { outboxRepo } from '@/data/repos/outboxRepo';
import { useSignOut } from '@/features/auth/useSignOut';
import { requestSync } from './syncRunner';

/**
 * Sign-out for the surveyor: tries to sync first, and if changes would be left on the device, asks before signing out.
 * Nothing is deleted either way — unsynced work stays in Dexie — but it cannot sync until the same user signs in again.
 */
export function useSurveyorSignOut() {
  const [unsynced, setUnsynced] = useState(0);
  const forced = useRef(false);

  const guard = async (): Promise<boolean> => {
    if (forced.current) return true;
    const session = await authRepo.get();
    if (!session) return true;
    if ((await outboxRepo.unsyncedCount(session.userId)) > 0) {
      await requestSync().catch(() => undefined); // try to send it first
    }
    const count = await outboxRepo.unsyncedCount(session.userId);
    if (count === 0) return true;
    setUnsynced(count);
    return false;
  };

  const base = useSignOut({ clearCaches: true, guard });

  const guardDialog: ReactNode = unsynced > 0 ? (
    <ConfirmDialog
      title="Unsynced changes"
      message={`${unsynced} change${unsynced === 1 ? ' has' : 's have'} not synced yet. If you sign out now they stay saved on this device, but they will only sync after you sign in again as the same user.`}
      confirmLabel="Sign out anyway"
      cancelLabel="Stay signed in"
      destructive
      onConfirm={() => {
        forced.current = true;
        setUnsynced(0);
        void base.signOut().finally(() => { forced.current = false; });
      }}
      onCancel={() => setUnsynced(0)}
    />
  ) : null;

  return { ...base, guardDialog };
}

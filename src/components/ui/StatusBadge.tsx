import type { JobDisplayStatus } from '@/types/domain';
import { statusLabel } from './statusLabel';
import styles from './StatusBadge.module.scss';

export function StatusBadge({ status }: Readonly<{ status: JobDisplayStatus }>) {
  const statusClass = status === 'YetToAssign' ? 'new' : status;
  return <span className={[styles.badge, styles[statusClass]].join(' ')}>{statusLabel(status)}</span>;
}

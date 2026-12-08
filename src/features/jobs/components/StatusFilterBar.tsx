import { Building2, CirclePlay, ClipboardCheck, RotateCcw, RefreshCw, TriangleAlert, UserPlus } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { JobCounts } from '@/types/domain';
import styles from './StatusFilterBar.module.scss';

export type StatusFilterKey = 'total' | 'new' | 'assigned' | 'inProgress' | 'overdue' | 'submitted' | 'returned';

const STATUS_ICONS: Record<StatusFilterKey, LucideIcon> = {
  total: Building2,
  new: UserPlus,
  assigned: CirclePlay,
  inProgress: RefreshCw,
  overdue: TriangleAlert,
  submitted: ClipboardCheck,
  returned: RotateCcw,
};

// eslint-disable-next-line react-refresh/only-export-components
export const FILTERS: { key: StatusFilterKey; label: string }[] = [
  { key: 'total', label: 'Total Sites' },
  { key: 'new', label: 'Yet to Assign' },
  { key: 'assigned', label: 'Not Started' },
  { key: 'inProgress', label: 'In Progress' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'submitted', label: 'Pending QC' },
  { key: 'returned', label: 'Returned' },
];

interface StatusFilterBarProps {
  counts: JobCounts;
  overdueCount: number;
  active?: StatusFilterKey;
  onChange: (key: StatusFilterKey) => void;
  large?: boolean;
}

export function StatusFilterBar({ counts, overdueCount, active, onChange, large }: StatusFilterBarProps) {
  const valueFor = (key: StatusFilterKey) => (key === 'overdue' ? overdueCount : counts[key]);

  const renderButton = (filter: { key: StatusFilterKey; label: string }) => {
    const Icon = STATUS_ICONS[filter.key];
    return (
      <button
        key={filter.key}
        type="button"
        className={[styles.filter, styles[filter.key], active === filter.key ? styles.active : ''].join(' ')}
        onClick={() => onChange(filter.key)}
      >
        <span className={styles.iconBox}>
          <Icon size={16} aria-hidden="true" />
        </span>
        <span className={styles.content}>
          <span className={styles.label}>{filter.label}</span>
          <span className={styles.count}>{valueFor(filter.key)}</span>
        </span>
      </button>
    );
  };

  return (
    <div className={[styles.bar, large ? styles.large : ''].join(' ')} aria-label="Job summary">
      {FILTERS.map(renderButton)}
    </div>
  );
}


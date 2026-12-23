import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import styles from './SortButton.module.scss';

/** The same values as the `aria-sort` attribute. */
type SortDirection = 'ascending' | 'descending';

interface SortButtonProps {
  /** The column's label. */
  children: ReactNode;
  /** How the table is sorted by this column; omit when it is sorted by another column or not at all. */
  direction?: SortDirection;
  /** What the column holds, for the hover hint: text sorts A to Z, dates earliest first. */
  order?: 'alphabetical' | 'date';
  onClick: () => void;
}

const HINT: Record<'alphabetical' | 'date', Record<SortDirection | 'none', string>> = {
  alphabetical: { none: 'Sort A to Z', ascending: 'Sort Z to A', descending: 'Clear sort' },
  date: { none: 'Sort earliest first', ascending: 'Sort latest first', descending: 'Clear sort' },
};

/**
 * A sortable column header's label. Put it in the <th> and set `aria-sort` on the <th> to the same direction.
 * The arrow points down for ascending (A–Z, earliest first) and stays beside a wrapping label.
 */
export function SortButton({ children, direction, order = 'alphabetical', onClick }: Readonly<SortButtonProps>) {
  let Icon = ArrowUpDown;
  if (direction === 'ascending') Icon = ArrowDown;
  else if (direction === 'descending') Icon = ArrowUp;

  return (
    <button
      type="button"
      className={`${styles.button} ${direction ? styles.active : ''}`}
      title={HINT[order][direction ?? 'none']}
      onClick={onClick}
    >
      <span className={styles.label}>{children}</span>
      <Icon className={styles.icon} size={13} aria-hidden="true" />
    </button>
  );
}

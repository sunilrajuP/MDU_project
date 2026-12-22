import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Select } from '@/components/ui/Select';
import { TABLE_PAGE_SIZES } from '@/features/jobs/tablePageSizes';
import styles from './JobPagination.module.scss';

export const JOB_PAGE_SIZE = 15;

/** Page buttons shown at once in the table footer. */
const PAGE_WINDOW = 5;

const PAGE_SIZE_OPTIONS = TABLE_PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }));

interface JobPaginationProps {
  total: number;
  page: number;
  onPageChange: (page: number) => void;
  /**
   * `table` is the footer used inside a job table: page buttons, then the rows-per-page control.
   * `compact` is the Surveyor My Jobs table footer (Figma "My Jobs / Pagination"): arrows around "Page 1 of 2".
   */
  variant?: 'default' | 'table' | 'compact';
  /** Rows per page (defaults to `JOB_PAGE_SIZE`). */
  pageSize?: number;
  /** Table variant: shows the "Rows per page" control when given. */
  onPageSizeChange?: (pageSize: number) => void;
}

export function JobPagination({
  total,
  page,
  onPageChange,
  variant = 'default',
  pageSize = JOB_PAGE_SIZE,
  onPageSizeChange,
}: Readonly<JobPaginationProps>) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const firstIndex = (page - 1) * pageSize;

  if (total === 0) return null;

  const summary = `Showing ${firstIndex + 1} – ${Math.min(firstIndex + pageSize, total)} of ${total}`;

  if (variant === 'compact') {
    return (
      <nav className={styles.compactPagination} aria-label="Job pages">
        {/* The design shows only "Page 1 of 2"; the range is still announced when the page changes. */}
        <span className={styles.srOnly} aria-live="polite">{summary}</span>
        <button type="button" aria-label="Previous page" className={styles.squareButton} disabled={page === 1} onClick={() => onPageChange(page - 1)}>
          <ChevronLeft size={15} aria-hidden="true" />
        </button>
        <span className={styles.pageOf}>Page {page} of {totalPages}</span>
        <button type="button" aria-label="Next page" className={styles.squareButton} disabled={page === totalPages} onClick={() => onPageChange(page + 1)}>
          <ChevronRight size={15} aria-hidden="true" />
        </button>
      </nav>
    );
  }

  if (variant === 'table') {
    const start = Math.max(1, Math.min(page - Math.floor(PAGE_WINDOW / 2), totalPages - PAGE_WINDOW + 1));
    const pages = Array.from({ length: Math.min(PAGE_WINDOW, totalPages) }, (_, index) => start + index);
    return (
      <nav className={styles.tablePagination} aria-label="Job pages">
        {/* The design has no visible range text; it is still announced when the page changes. */}
        <span className={styles.srOnly} aria-live="polite">{summary}</span>
        <div className={styles.tableControls}>
          <button type="button" aria-label="Previous page" className={styles.squareButton} disabled={page === 1} onClick={() => onPageChange(page - 1)}>
            <ChevronLeft size={15} aria-hidden="true" />
          </button>
          {pages.map((number) => (
            <button
              key={number}
              type="button"
              aria-label={`Page ${number} of ${totalPages}`}
              aria-current={number === page ? 'page' : undefined}
              className={`${styles.squareButton} ${number === page ? styles.currentPage : styles.otherPage}`}
              onClick={() => { if (number !== page) onPageChange(number); }}
            >
              {number}
            </button>
          ))}
          <button type="button" aria-label="Next page" className={styles.squareButton} disabled={page === totalPages} onClick={() => onPageChange(page + 1)}>
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>
        {onPageSizeChange && (
          <div className={styles.rowsPerPage}>
            <span aria-hidden="true">Rows per page:</span>
            <Select
              variant="filter"
              label="Rows per page"
              className={styles.rowsSelect}
              value={String(pageSize)}
              options={PAGE_SIZE_OPTIONS}
              onChange={(event) => onPageSizeChange(Number(event.target.value))}
            />
          </div>
        )}
      </nav>
    );
  }

  return (
    <nav className={styles.pagination} aria-label="Job pages">
      <span className={styles.pageSummary} aria-live="polite">
        {summary}
      </span>
      <div className={styles.pageControls}>
        <button type="button" aria-label="Previous page" className={styles.pageButton} disabled={page === 1} onClick={() => onPageChange(page - 1)}>
          &lt;
        </button>
        <span className={styles.pageSummary}>Page {page} of {totalPages}</span>
        <button type="button" aria-label="Next page" className={styles.pageButton} disabled={page === totalPages} onClick={() => onPageChange(page + 1)}>
          &gt;
        </button>
      </div>
    </nav>
  );
}

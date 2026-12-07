import styles from './JobPagination.module.scss';

export const JOB_PAGE_SIZE = 15;

interface JobPaginationProps {
  total: number;
  page: number;
  onPageChange: (page: number) => void;
}

export function JobPagination({ total, page, onPageChange }: Readonly<JobPaginationProps>) {
  const totalPages = Math.max(1, Math.ceil(total / JOB_PAGE_SIZE));
  const firstIndex = (page - 1) * JOB_PAGE_SIZE;

  if (total === 0) return null;

  return (
    <nav className={styles.pagination} aria-label="Job pages">
      <span className={styles.pageSummary} aria-live="polite">
        Showing {firstIndex + 1} – {Math.min(firstIndex + JOB_PAGE_SIZE, total)} of {total}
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

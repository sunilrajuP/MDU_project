import type { SurveyorJobSummary } from '@/types/surveyor';
import { formatShortDate } from '../format';
import styles from './ReturnedView.module.scss';

/** Orange "Returned · action required" banner (reason + retention note). */
export function ReturnedBanner({ job }: Readonly<{ job: SurveyorJobSummary }>) {
  if (!job.returned) return null;
  return (
    <div className={styles.banner} role="note">
      <p className={styles.bannerTitle}>Returned · action required</p>
      <p className={styles.bannerReason}>{job.returned.reason}</p>
      {job.returned.dataRetained && (
        <p className={styles.bannerMeta}>Data retained · {formatShortDate(job.returned.returnedAt.slice(0, 10))}</p>
      )}
    </div>
  );
}

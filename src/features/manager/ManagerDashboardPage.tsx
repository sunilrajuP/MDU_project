import { useState, type MouseEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useGetJobsQuery } from '@/api/baseApi';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentActor } from '@/features/auth/authSlice';
import { computeJobCounts, isJobOverdue, scopeJobsToActor } from '@/features/jobs/jobStatus';
import { StatusFilterBar } from '@/features/jobs/components/StatusFilterBar';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { PATHS } from '@/app/paths';
import styles from './ManagerDashboardPage.module.scss';

const SEGMENTS = [
  { key: 'new', label: 'Yet to Assign' },
  { key: 'assigned', label: 'Not Started' },
  { key: 'inProgress', label: 'In Progress' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'submitted', label: 'Pending QC' },
  { key: 'returned', label: 'Returned' },
] as const;

type SegmentKey = (typeof SEGMENTS)[number]['key'];

export function ManagerDashboardPage() {
  const actor = useAppSelector(selectCurrentActor);
  const navigate = useNavigate();

  const { data, isFetching, isError } = useGetJobsQuery(undefined, {
    refetchOnMountOrArgChange: true,
  });
  const apiJobs = !isFetching && !isError ? data?.jobs ?? [] : [];

  const scopedJobs = scopeJobsToActor(apiJobs, actor);
  const counts = computeJobCounts(scopedJobs);
  const active = scopedJobs.filter((j) => j.status !== 'approved');
  const overdueCount = active.filter(isJobOverdue).length;

  const buckets: Record<SegmentKey, number> = {
    new: counts.new,
    assigned: counts.assigned,
    inProgress: counts.inProgress,
    overdue: overdueCount,
    submitted: counts.submitted,
    returned: counts.returned,
  };
  const bucketTotal = SEGMENTS.reduce((sum, s) => sum + buckets[s.key], 0);
  const pct = (n: number, of: number) => (of ? (n / of) * 100 : 0);

  let acc = 0;
  const gradient = bucketTotal
    ? SEGMENTS.map((s) => {
        const start = acc;
        acc += pct(buckets[s.key], bucketTotal);
        return `var(--c-${s.key}) ${start}% ${acc}%`;
      }).join(', ')
    : 'var(--c-empty) 0 100%';

  const [tip, setTip] = useState<{ label: string; count: number; x: number; y: number } | null>(null);
  const onDonutMove = (e: MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const dist = Math.hypot(dx, dy) / (r.width / 2);
    if (!bucketTotal || dist > 1 || dist < 0.62) return setTip(null);
    const angle = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
    let from = 0;
    const seg = SEGMENTS.find((s) => (from += pct(buckets[s.key], bucketTotal) * 3.6) > angle);
    setTip(seg ? { label: seg.label, count: buckets[seg.key], x, y } : null);
  };

  return (
    <div className={styles.page} data-layout="dashboard">
      <StatusFilterBar
        large
        counts={counts}
        overdueCount={overdueCount}
        onChange={(key) => navigate(`${PATHS.MANAGEMENT_JOBS_ROUTE}/${key}`)}
      />

      {isFetching && <p className={styles.empty}>Loading insights…</p>}
      {isError && <p className={styles.empty} role="alert">Could not load jobs from the server.</p>}

      {!isFetching && !isError && (
        <section className={styles.insights} aria-label="Insights">
        <div className={styles.panel}>
            <h2 className={styles.panelTitle}>Share of active jobs</h2>
            <div className={styles.bars}>
              {SEGMENTS.map((s) => (
                <div key={s.key} className={styles.barRow}>
                  <div className={styles.barHead}>
                    <span>{s.label}</span>
                    <span>{Math.round(pct(buckets[s.key], counts.total))}%</span>
                  </div>
                  <ProgressBar value={pct(buckets[s.key], counts.total)} label={`${s.label} share`} />
                </div>
              ))}
            </div>
          </div>
          <div className={styles.panel}>
            <h2 className={styles.panelTitle}>Status distribution</h2>
            <p>Jobs may appear in more than one status; the chart shows shares of status counts.</p>
            <div className={styles.donutRow}>
             
              <ul className={styles.legend}>
                {SEGMENTS.map((s) => (
                  <li key={s.key}>
                    <span className={`${styles.swatch} ${styles[s.key]}`} />
                    {s.label}
                    <b>{buckets[s.key]}</b>
                  </li>
                ))}
              </ul>
               <div
                className={styles.donut}
                style={{ background: `conic-gradient(${gradient})` }}
                role="img"
                aria-label={`${counts.total} active jobs; chart shows shares of status counts`}
                onMouseMove={onDonutMove}
                onMouseLeave={() => setTip(null)}
              >
                {tip && (
                  <span
                    className={styles.tooltip}
                    style={{
                      left: tip.x + 12,
                      top: tip.y - 32,
                      right: 'auto',
                      margin: 0,
                      width: 'max-content',
                      whiteSpace: 'nowrap',
                      pointerEvents: 'none',
                    }}
                  >
                    {tip.label}: {tip.count}
                  </span>
                )}
                <div className={styles.donutHole}>
                  <strong>{counts.total}</strong>
                  <span>Active</span>
                </div>
              </div>
            </div>
          </div>



        </section>
      )}
    </div>
  );
}

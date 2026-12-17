import { useRef, useState } from 'react';
import { MapPin } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Modal } from '@/components/ui/Modal';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { StatusBadge } from '@/components/ui/StatusBadge';
import type { SurveyorJobSummary } from '@/types/surveyor';
import { formatDate } from '@/utils/date';
import { isSurveyorJobOverdue, jobAction, surveyorDisplayStatus } from './jobPresentation';
import { SyncBadge } from './SyncBadge';
import { latestPinnedAddress } from '@/api/pinnedAddress';
import styles from './SurveyorJobCard.module.scss';

function OverflowText({ text }: Readonly<{ text: string }>) {
  const textRef = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);

  function showTooltip() {
    const element = textRef.current;
    setVisible(Boolean(element && element.scrollWidth > element.clientWidth));
  }

  return (
    <span
      className={styles.textContainer}
      tabIndex={0}
      onMouseEnter={showTooltip}
      onMouseLeave={(event) => {
        if (document.activeElement !== event.currentTarget) setVisible(false);
      }}
      onFocus={showTooltip}
      onBlur={() => setVisible(false)}
      onClick={showTooltip}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setVisible(false);
      }}
    >
      <span ref={textRef} className={styles.ellipsis}>{text}</span>
      {visible && <span className={styles.tooltip} role="tooltip" aria-hidden="true">{text}</span>}
    </span>
  );
}

export function SurveyorJobCard({ job }: Readonly<{ job: SurveyorJobSummary }>) {
  const navigate = useNavigate();
  const action = jobAction(job);
  const overdue = isSurveyorJobOverdue(job);
  const [overdueNoticeOpen, setOverdueNoticeOpen] = useState(false);

  return (
    <Card className={styles.card}>
      <article className={styles.body} aria-label={`${job.siteName} ${job.jobRef}`}>
        <div className={styles.identity}>
          <div className={styles.titles}>
            <div className={styles.titleRow}>
              <h3 className={styles.title}><OverflowText text={job.siteName} /></h3>
              {/* <span className={styles.ref}><OverflowText text={job.jobRef} /></span> */}
            </div>
            <p className={styles.address}>
              <MapPin className={styles.addressIcon} size={14} aria-hidden="true" />
              <OverflowText text={latestPinnedAddress(job.jobRef, job.address)} />
            </p>
          </div>
          <StatusBadge status={surveyorDisplayStatus(job)} />
        </div>


        <div className={styles.meta1}>
          <strong className={styles.metaLabel}>Assigned Date:</strong>{' '}
          <OverflowText text={job.latestSurveyorAssignedAt ? formatDate(job.latestSurveyorAssignedAt) : '-'} />
        </div>
        <div className={styles.meta1}>
          <strong className={styles.metaLabel}>Scheduled Date:</strong>{' '}
          <OverflowText text={job.scheduledDate ? formatDate(job.scheduledDate) : 'Unscheduled'} />
          <SyncBadge
            state={job.sync.state}
            lastSyncedAt={job.sync.lastSyncedAt}
            dataRetained={job.returned?.dataRetained}
          />
        </div>

        <div className={styles.footer}>
          {job.progress && (
            <div className={styles.progress}>
              <span className={styles.progressText}>
                <OverflowText text={`${job.progress.percent}% complete · ${job.progress.currentStep}`} />
              </span>
              <ProgressBar value={job.progress.percent} label={`${job.siteName} survey progress`} />
            </div>
          )}

          {action && (
            <Button
              type="button"
              variant="outline"
              className={styles.action}
              onClick={() => {
                // The backend refuses to start an overdue job; ask the surveyor to contact their team lead instead.
                if (overdue) {
                  setOverdueNoticeOpen(true);
                  return;
                }
                navigate(action.to, { state: { jobRef: job.jobRef, startSurvey: job.status !== 'not_started' } });
              }}
              aria-label={`${action.label} for ${job.siteName}`}
            >
              {action.label}
            </Button>
          )}
        </div>
      </article>
      {overdueNoticeOpen && (
        <Modal
          size="sm"
          title="Job is overdue"
          closeLabel="Close"
          onClose={() => setOverdueNoticeOpen(false)}
          footer={(
            <Button type="button" variant="primary" className={styles.noticeAction} onClick={() => setOverdueNoticeOpen(false)}>
              OK
            </Button>
          )}
        >
          <p className={styles.noticeMessage}>
            <strong>{job.siteName}</strong> Scheduled date has passed. Please contact your Team Lead to reschedule this job.
          </p>
        </Modal>
      )}
    </Card>
  );
}

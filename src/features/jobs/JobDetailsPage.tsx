import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useJobRef } from '@/app/useJobRef';
import { ChevronLeft } from 'lucide-react';
import { useGetJobsQuery } from '@/api/baseApi';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectJobByJobRefOrId } from '@/features/jobs/jobsSlice';
import { transitionJobLocalFirst } from '@/features/review/reviewThunks';
import { ApproveReturnDialog } from '@/features/review/ApproveReturnDialog';
import { JobDetailsContent } from '@/features/jobs/components/JobDetailsContent';
import type { TransitionAction } from '@/types/domain';
import styles from './JobDetailsPage.module.scss';

interface JobDetailsPageProps {
  backPath: string;
}

export function JobDetailsPage({ backPath }: JobDetailsPageProps) {
  const jobRef = useJobRef();
  const job = useAppSelector((state) => selectJobByJobRefOrId(state, jobRef));
  const dispatch = useAppDispatch();
  const navigate = useNavigate();

  useGetJobsQuery();

  const [transitionAction, setTransitionAction] = useState<TransitionAction | null>(null);
  const [transitionError, setTransitionError] = useState<string>();
  const [transitioning, setTransitioning] = useState(false);

  if (!job) return <p className={styles.empty}>Loading job…</p>;

  async function handleTransition(reason: string, comments: string) {
    if (!job || !transitionAction) return;
    setTransitioning(true);
    setTransitionError(undefined);
    try {
      await dispatch(transitionJobLocalFirst({ job, action: transitionAction, reason, comments })).unwrap();
      setTransitionAction(null);
    } catch (err) {
      setTransitionError(typeof err === 'string' ? err : 'Could not record the decision.');
    } finally {
      setTransitioning(false);
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.footerInner}>
        <Link
          to={backPath}
          className={styles.backLink}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            void navigate(-1);
          }}
        >
          <ChevronLeft size={14} aria-hidden="true" />
          Back
        </Link>
      </div>
      <JobDetailsContent job={job} />

      {transitionAction && (
        <ApproveReturnDialog
          action={transitionAction}
          submitting={transitioning}
          errorMessage={transitionError}
          onConfirm={handleTransition}
          onClose={() => setTransitionAction(null)}
        />
      )}
    </div>
  );
}

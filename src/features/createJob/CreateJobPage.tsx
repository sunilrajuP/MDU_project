import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useJobRef } from '@/app/useJobRef';
import { ChevronLeft } from 'lucide-react';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentActor } from '@/features/auth/authSlice';
import { selectJobByJobRefOrId } from '@/features/jobs/jobsSlice';
import { useGetJobsQuery } from '@/api/baseApi';
import { canEditJob } from '@/config/rules/assignment';
import type { Job } from '@/types/domain';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PATHS } from '@/app/paths';
import { getJobTileKey } from '@/features/jobs/jobStatus';
import { JobFormFields } from './JobFormFields';
import { useJobForm } from './useJobForm';
import styles from './CreateJobPage.module.scss';

interface CreateJobPageProps {
  backPath: string;
}

export function CreateJobPage({ backPath }: CreateJobPageProps) {
  const jobIdentifier = useJobRef() || undefined;
  const job = useAppSelector((state) => jobIdentifier
    ? selectJobByJobRefOrId(state, jobIdentifier)
    : undefined);
  const hydrated = useAppSelector((state) => state.jobs.hydrated);
  const actor = useAppSelector(selectCurrentActor);

  const {
    isError: jobsError,
    isFetching: jobsFetching,
    isUninitialized: jobsUninitialized,
    refetch: refetchJobs,
  } = useGetJobsQuery(undefined, {
    skip: !jobIdentifier || Boolean(job),
  });
  const navigate = useNavigate();

  if (!hydrated || (jobIdentifier && !job && (jobsFetching || jobsUninitialized) && !jobsError)) {
    return <p className={styles.body} role="status">Loading job...</p>;
  }
  if (jobIdentifier && (!job || !actor || !canEditJob(actor, job))) {
    return (
      <div className={styles.body}>
        <p className={styles.error} role="alert">
          {!job ? 'Could not load this job. It may no longer exist or the server is unavailable.'
            : 'This job is locked for review, or you do not have permission to edit it.'}
        </p>
        {!job && <Button onClick={() => refetchJobs()}>Retry</Button>}
        <Button variant="outline" onClick={() => navigate(backPath)}>Cancel</Button>
      </div>
    );
  }
  return <JobForm key={jobIdentifier ?? 'new'} job={job} backPath={backPath} />;
}

function JobForm({ backPath, job }: CreateJobPageProps & { job?: Job }) {
  const navigate = useNavigate();
  const location = useLocation();
  const form = useJobForm({
    job,
    onSaved(saved) {
      // Editing: return to the page the user came from (e.g. the tile's job list), not always the dashboard.
      // If the edit moved the job to another tile (e.g. Overdue -> Yet to Assign), open that tile's list instead.
      const fromList = (location.state as { from?: string } | null)?.from;
      const fromTile = fromList?.match(/\/jobs\/([^/?]+)/)?.[1];
      const tile = getJobTileKey(saved);
      if (job && fromTile && fromTile !== 'total' && tile && tile !== fromTile) {
        navigate(`${PATHS.MANAGEMENT_JOBS_ROUTE}/${tile}`, { replace: true });
      } else if (job && window.history.state?.idx > 0) navigate(-1);
      else navigate(backPath, { replace: true });
    },
  });

  const [confirmCancel, setConfirmCancel] = useState(false);
  const goBack = () => navigate(PATHS.LOGIN === backPath ? '/' : backPath);
  const handleCancel = () => (form.isDirty ? setConfirmCancel(true) : goBack());

  return (
    <div className={styles.page}>
      <div className={styles.body}>
        <Link
          to={backPath}
          className={styles.backLink}
          style={{ textDecoration: 'none', marginBottom: '1rem' }}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            void navigate(-1);
          }}
        >
          <ChevronLeft size={14} aria-hidden="true" />
          Back
        </Link>
        <form id="create-job-form" className={styles.card} onSubmit={form.handleSubmit}>
          <JobFormFields form={form} />
        </form>
      </div>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <Button type="submit" form="create-job-form" disabled={form.submitting}>
            {job ? (form.submitting ? 'Updating...' : 'Update') : (form.submitting ? 'Creating…' : 'Create Job')}
          </Button>
          <Button type="button" variant="outline" onClick={handleCancel} disabled={form.submitting}>
            Cancel
          </Button>
        </div>
      </footer>
      {confirmCancel && (
        <ConfirmDialog
          title="Cancel job creation?"
          message="Are you sure you want to cancel? Your filled data will be lost."
          confirmLabel="Yes"
          cancelLabel="No"
          onConfirm={goBack}
          onCancel={() => setConfirmCancel(false)}
        />
      )}
    </div>
  );
}

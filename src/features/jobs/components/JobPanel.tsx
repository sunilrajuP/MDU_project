import { useId } from 'react';
import { ChevronLeft } from 'lucide-react';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentActor } from '@/features/auth/authSlice';
import { selectJobByJobRefOrId } from '@/features/jobs/jobsSlice';
import { canEditJob } from '@/config/rules/assignment';
import { JobFormFields } from '@/features/createJob/JobFormFields';
import { useJobForm } from '@/features/createJob/useJobForm';
import { Button } from '@/components/ui/Button';
import { SidePanel, SidePanelBody, SidePanelFooter } from '@/components/ui/SidePanel';
import type { Job } from '@/types/domain';
import { JobDetailsContent } from './JobDetailsContent';
import styles from './JobPanel.module.scss';

export type JobPanelMode = 'view' | 'edit';

interface JobPanelProps {
  /** Job reference (or id) of the job to show. */
  jobRef: string;
  /** `view` shows Job Details; `edit` shows the Edit Job form. */
  mode: JobPanelMode;
  onModeChange: (mode: JobPanelMode) => void;
  onClose: () => void;
  /** Called after an edit is saved. The panel has already switched back to Job Details. */
  onSaved?: (saved: Job) => void;
  /** Applies the originating list's row edit permission to the mobile details action. */
  mayEdit?: (job: Job) => boolean;
}

/**
 * Side panel opened from a job table row (Figma "Job panel"): "View More" opens Job Details, "Edit Job" opens the
 * Edit Job form. Update returns to Job Details; Back, Cancel and Close dismiss the panel.
 */
export function JobPanel({ jobRef, mode, onModeChange, onClose, onSaved, mayEdit }: Readonly<JobPanelProps>) {
  const job = useAppSelector((state) => selectJobByJobRefOrId(state, jobRef));
  const actor = useAppSelector(selectCurrentActor);
  const editing = mode === 'edit';
  const showDetails = () => onModeChange('view');

  let content;
  if (!job) {
    content = (
      <SidePanelBody>
        <p className={styles.message} role="alert">Could not load this job. It may no longer exist.</p>
      </SidePanelBody>
    );
  } else if (!editing) {
    content = (
      <SidePanelBody>
        <JobDetailsContent job={job} />
        {mayEdit?.(job) && (
          <div className={styles.mobileEdit}>
            <Button type="button" onClick={() => onModeChange('edit')}>Edit Job</Button>
          </div>
        )}
      </SidePanelBody>
    );
  } else if (actor && canEditJob(actor, job)) {
    content = (
      <EditJobForm
        key={job.id}
        job={job}
        onBack={onClose}
        onCancel={onClose}
        onSaved={(saved) => {
          showDetails();
          onSaved?.(saved);
        }}
      />
    );
  } else {
    content = (
      <SidePanelBody>
        <BackButton onClick={onClose} />
        <p className={styles.message} role="alert">
          This job is locked for review, or you do not have permission to edit it.
        </p>
      </SidePanelBody>
    );
  }

  return (
    <SidePanel title={editing ? 'Edit Job' : 'Job Details'} onClose={onClose} contentKey={mode}>
      {content}
    </SidePanel>
  );
}

interface EditJobFormProps {
  job: Job;
  onBack: () => void;
  onCancel: () => void;
  onSaved: (saved: Job) => void;
}

function EditJobForm({ job, onBack, onCancel, onSaved }: Readonly<EditJobFormProps>) {
  const formId = useId();
  const form = useJobForm({ job, onSaved });

  return (
    <>
      <SidePanelBody>
        <BackButton onClick={onBack} disabled={form.submitting} />
        <form id={formId} className={styles.form} aria-label="Edit job" onSubmit={form.handleSubmit}>
          <JobFormFields form={form} />
        </form>
      </SidePanelBody>
      <SidePanelFooter>
        <Button type="submit" form={formId} disabled={form.submitting}>
          {form.submitting ? 'Updating...' : 'Update'}
        </Button>
        <Button type="button" variant="outline" className={styles.cancel} onClick={onCancel} disabled={form.submitting}>
          Cancel
        </Button>
      </SidePanelFooter>
    </>
  );
}

function BackButton({ onClick, disabled }: Readonly<{ onClick: () => void; disabled?: boolean }>) {
  return (
    <button type="button" className={styles.back} onClick={onClick} disabled={disabled} aria-label="Back to job table">
      <ChevronLeft size={15} aria-hidden="true" />
      Back
    </button>
  );
}

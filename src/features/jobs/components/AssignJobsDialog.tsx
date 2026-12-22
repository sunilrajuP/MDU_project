import { useId, useState } from 'react';
import type { AssignmentActor, Job } from '@/types/domain';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Modal } from '@/components/ui/Modal';
import { useAppDispatch } from '@/store/hooks';
import { assignJobLocalFirst } from '@/features/jobs/jobsThunks';
import { useAssignmentTargets } from '@/features/jobs/useAssignmentTargets';
import styles from './AssignJobsDialog.module.scss';

/** What happened to one selected job: `saved` when the assignment was kept (synced or queued), else `error`. */
export interface AssignOutcome {
  job: Job;
  saved?: Job;
  error?: string;
}

interface AssignJobsDialogProps {
  actor: AssignmentActor;
  /** The selected jobs, all of which the actor may reassign. */
  jobs: Job[];
  onClose: () => void;
  /** Called once every job has been tried, unless every one of them failed (the dialog then shows the error). */
  onAssigned: (result: { assigneeName: string; outcomes: AssignOutcome[] }) => void;
}

/**
 * Assigns the selected jobs to one person: a Team Lead when the user is a Manager, a Surveyor when the user
 * is a Team Lead (the assignment rules allow nothing else). The list shows checkboxes, but only one can be picked.
 */
export function AssignJobsDialog({ actor, jobs, onClose, onAssigned }: Readonly<AssignJobsDialogProps>) {
  const dispatch = useAppDispatch();
  const { targets, isLoading, isError } = useAssignmentTargets(actor);
  const [targetId, setTargetId] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();
  const groupName = useId();

  const role = actor.role === 'Manager' ? 'Team Lead' : 'Surveyor';
  const people = actor.role === 'Manager' ? 'team leads' : 'surveyors';
  const target = targets.find((candidate) => candidate.actor.userId === targetId);

  async function assign() {
    if (!target || submitting) return;
    setSubmitting(true);
    setError(undefined);
    const outcomes: AssignOutcome[] = [];
    // One at a time: each assignment is saved on this device first, then synced in order.
    for (const job of jobs) {
      try {
        const saved = await dispatch(assignJobLocalFirst({ job, assignedTo: target.actor, actor })).unwrap();
        outcomes.push(saved.syncStatus === 'failed'
          ? { job, error: saved.syncError || 'The server did not accept the assignment.' }
          : { job, saved });
      } catch (failure) {
        outcomes.push({ job, error: failureMessage(failure) });
      }
    }
    setSubmitting(false);
    if (outcomes.every((outcome) => outcome.error)) {
      setError(outcomes.length === 1 ? outcomes[0].error : `No jobs were assigned: ${outcomes[0].error}`);
      return;
    }
    onAssigned({ assigneeName: target.name, outcomes });
  }

  let body;
  if (targets.length > 0) {
    body = (
      <fieldset className={styles.fieldset} disabled={submitting}>
        <legend className={styles.legend}>{`${role}s`}</legend>
        <ul className={styles.list}>
          {targets.map((candidate) => {
            const checked = candidate.actor.userId === targetId;
            return (
              <li key={candidate.actor.userId}>
                <label className={`${styles.option} ${checked ? styles.optionChecked : ''}`}>
                  <Checkbox
                    single
                    name={groupName}
                    value={candidate.actor.userId}
                    checked={checked}
                    onChange={() => setTargetId(candidate.actor.userId)}
                  />
                  <span className={styles.avatar} aria-hidden="true">{candidate.name.trim().charAt(0)}</span>
                  <span className={styles.name}>{candidate.name}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
    );
  } else if (isLoading) {
    body = <p className={styles.status}>{`Loading ${people}…`}</p>;
  } else if (isError) {
    body = <p className={styles.error} role="alert">{`Could not load the ${people}. Check your connection and try again.`}</p>;
  } else {
    body = <p className={styles.status}>{`No ${people} are available to assign.`}</p>;
  }

  return (
    <Modal
      size="sm"
      title={`Assign to ${role}`}
      subtitle={`${jobs.length} ${jobs.length === 1 ? 'job' : 'jobs'} selected`}
      onClose={onClose}
      closeLabel="Close dialog"
      footer={(
        <div className={styles.actions}>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={!target || submitting} onClick={() => void assign()}>
            {submitting ? 'Assigning…' : 'Assign'}
          </Button>
        </div>
      )}
    >
      {body}
      {error && <p className={styles.error} role="alert">{error}</p>}
    </Modal>
  );
}

function failureMessage(failure: unknown): string {
  if (typeof failure === 'string') return failure;
  if (failure && typeof failure === 'object' && 'message' in failure && typeof failure.message === 'string') {
    return failure.message;
  }
  return 'This job could not be assigned.';
}

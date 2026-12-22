import { PATHS } from '@/app/paths';
import { isScheduledDatePast } from '@/features/jobs/jobStatus';
import type { JobDisplayStatus } from '@/types/domain';
import type { SurveyorJobStatus, SurveyorJobSummary } from '@/types/surveyor';

/** Reuses the shared StatusBadge by mapping Surveyor job states onto its display statuses. */
export const DISPLAY_STATUS: Record<SurveyorJobStatus, JobDisplayStatus> = {
  not_started: 'assigned_surveyor',
  in_progress: 'in_progress',
  returned: 'returned',
  submitted: 'pending_qc',
};

/** A job that has not been started and whose scheduled day has passed. Same date rule as the manager's Overdue. */
export function isSurveyorJobOverdue(job: SurveyorJobSummary): boolean {
  return job.status === 'not_started' && isScheduledDatePast(job.scheduledDate);
}

export function surveyorDisplayStatus(job: SurveyorJobSummary): JobDisplayStatus {
  return isSurveyorJobOverdue(job) ? 'overdue' : DISPLAY_STATUS[job.status];
}

export interface JobAction {
  label: string;
  to: string;
}

/** Router state the job screens read: which job, and whether its survey has already been started. */
export function jobActionState(job: SurveyorJobSummary) {
  return { jobRef: job.jobRef, startSurvey: job.status !== 'not_started' };
}

/**
 * The card button. Not started jobs go through the Job Overview (location + contacts) first;
 * started and returned jobs resume straight in the runbook. Submitted jobs have no action.
 */
export function jobAction(job: SurveyorJobSummary): JobAction | null {
  switch (job.status) {
    case 'not_started':
      return { label: 'Start Survey', to: PATHS.SURVEYOR_JOB_OVERVIEW_ROUTE };
    case 'in_progress':
      return { label: 'Continue Survey', to: PATHS.SURVEYOR_JOB_RUNBOOK_ROUTE };
    case 'returned':
      return { label: 'Rework', to: PATHS.SURVEYOR_JOB_RUNBOOK_ROUTE };
    default:
      return null;
  }
}

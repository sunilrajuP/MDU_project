import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectCurrentActor } from '@/features/auth/authSlice';
import { createJob, DUPLICATE_SITE_NAME_ERROR, editJob } from '@/features/jobs/jobsThunks';
import { useAssignmentTargets } from '@/features/jobs/useAssignmentTargets';
import { matchingAssignmentNames } from '@/features/jobs/assignmentName';
import { useNotification } from '@/components/ui/notificationContext';
import { clearPinnedAddress, latestPinnedAddress } from '@/api/pinnedAddress';
import { useGetSiteInfoQuery } from '@/api/surveyorApi';
import type { AddressSuggestion } from '@/types/api';
import type { Job } from '@/types/domain';

const UNRESOLVED_ASSIGNMENT = '__unresolved_assignment__';

interface UseJobFormOptions {
  /** The job being edited; omit to create a new one. */
  job?: Job;
  /** Called after the job is saved and the result has been announced. */
  onSaved: (saved: Job) => void;
}

/**
 * State and submit logic of the Create / Edit Job form, shared by the Create Job page and the Edit Job panel.
 * Render the fields with `<JobFormFields form={...} />` inside a `<form onSubmit={form.handleSubmit}>`.
 */
export function useJobForm({ job, onSaved }: UseJobFormOptions) {
  const [siteName, setSiteName] = useState(job?.siteName ?? '');
  // When the surveyor moved the map pin, the address derived from it replaces the original one.
  const initialAddress = job ? latestPinnedAddress(job.jobRef || job.id, job.address) : '';
  const [address, setAddress] = useState(initialAddress);
  const [addressSelected, setAddressSelected] = useState(Boolean(initialAddress));
  // Address from the surveyor's latest pin, saved with the site information on the server (any device).
  const { data: siteInfoData } = useGetSiteInfoQuery(job?.jobRef || job?.id || '', { skip: !job });
  const siteInfo = siteInfoData?.siteInfo;
  const serverAddress = siteInfo && 'siteAddress' in siteInfo && typeof siteInfo.siteAddress === 'string'
    ? siteInfo.siteAddress : undefined;
  const [addressEdited, setAddressEdited] = useState(false);
  useEffect(() => {
    if (serverAddress && !addressEdited) {
      setAddress(serverAddress);
      setAddressSelected(true);
    }
  }, [serverAddress, addressEdited]);
  const [coordinates, setCoordinates] = useState<{ latitude: number; longitude: number }>();
  const actor = useAppSelector(selectCurrentActor);
  const assignment = useAssignmentTargets(actor);
  const dispatch = useAppDispatch();
  const notification = useNotification();

  const [scheduledDate, setScheduledDate] = useState(job?.scheduledDate?.slice(0, 10) ?? '');
  const currentAssignment = actor?.role === 'TeamLead' ? job?.assignedSurveyor : job?.assignedTo;
  const currentAssignmentId = currentAssignment?.userId ?? '';
  const currentAssignmentName = actor?.role === 'TeamLead' ? job?.latestSurveyorName : job?.assigneeName;
  const nameMatches = currentAssignmentName
    ? matchingAssignmentNames(currentAssignmentName, assignment.targets, (target) => target.name) : [];
  const currentAssignmentValue = currentAssignmentId
    || (nameMatches.length === 1 ? nameMatches[0].actor.userId
      : currentAssignmentName ? UNRESOLVED_ASSIGNMENT : '');
  const [selectedAssignee, setAssignee] = useState<string>();
  const assignee = selectedAssignee ?? currentAssignmentValue;
  const assigneeOptions = [
    ...(currentAssignmentValue && !assignment.targets.some(
      (target) => target.actor.userId === currentAssignmentValue,
    )
      ? [{ value: currentAssignmentValue, label: currentAssignmentName ?? currentAssignmentId }]
      : []),
    ...assignment.targets.map((target) => ({
      value: target.actor.userId,
      label: target.name,
    })),
  ];
  const assigneeRoleLabel = actor?.role === 'Manager' ? 'Team Lead' : 'Surveyor';
  const assigneeLabel = `${job && assignee ? 'Reassign' : 'Assign'} ${assigneeRoleLabel}`;
  const assigneeEmptyLabel = job && actor?.role === 'TeamLead' ? 'Unassigned' : 'Select assignee';
  const assigneeDisabled = assignment.isLoading
    || (actor?.role === 'Manager' && Boolean(job?.assignedSurveyor || job?.latestSurveyorName?.trim()));
  const [notes, setNotes] = useState(job?.siteDetails.notes ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();
  const [siteNameError, setSiteNameError] = useState<string>();
  const siteNameErrorId = useId();
  const createRequest = useRef<{ payload: string; id: string; createdDate: string }>(null);

  function reportFailure(message: string) {
    setError(message);
    notification?.showNotification({
      kind: 'error',
      message: `Could not ${job ? 'update' : 'create'} job. ${message}`,
    });
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    notification?.clearNotification();
    if (!actor) {
      reportFailure('Sign in before saving a job.');
      return;
    }
    if (!scheduledDate) {
      reportFailure('Select a scheduled date.');
      return;
    }
    setSubmitting(true);
    setError(undefined);
    setSiteNameError(undefined);
    try {
      const details = { siteName, siteAddress: address, scheduledDate, notes, ...coordinates };
      const target = assignment.targets.find((candidate) => candidate.actor.userId === assignee);
      if (assignee && assignee !== currentAssignmentValue && !target) {
        reportFailure('Select an eligible assignee.');
        return;
      }
      let saved: Job;
      if (job) {
        saved = await dispatch(editJob({
          id: job.id,
          ...details,
          ...(assignee === currentAssignmentValue ? {} : { assignedTo: target?.actor ?? null }),
        })).unwrap();
      } else {
        const input = {
          ...details,
          assignedSurveyorId: assignee ? Number(assignee) : null,
        };
        const payload = JSON.stringify(input);
        if (createRequest.current?.payload !== payload) {
          createRequest.current = { payload, id: crypto.randomUUID(), createdDate: new Date().toISOString() };
        }
        saved = await dispatch(createJob({ ...input, request: createRequest.current })).unwrap();
      }
      // An address the manager saved explicitly replaces any pin-derived one.
      if (job && addressEdited) clearPinnedAddress(job.jobRef || job.id);
      const action = job ? 'updated' : 'created';
      const message = saved.syncStatus === 'pending'
        ? `Job "${saved.siteName}" ${action} and saved on this device. Waiting to sync.`
        : saved.syncStatus === 'failed'
          ? `Job "${saved.siteName}" ${action} and saved on this device, but sync failed.`
          : `Job "${saved.siteName}" ${action} successfully.`;
      notification?.showNotification({ kind: saved.syncStatus === 'failed' ? 'error' : 'success', message });
      onSaved(saved);
    } catch (failure) {
      const message = typeof failure === 'string' ? failure
        : failure && typeof failure === 'object' && 'message' in failure && typeof failure.message === 'string'
          ? failure.message : 'Check your connection and try again.';
      if (!job && message === DUPLICATE_SITE_NAME_ERROR) {
        setSiteNameError(message);
      } else {
        reportFailure(message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return {
    siteName,
    changeSiteName(value: string) {
      setSiteName(value);
      setSiteNameError(undefined);
    },
    siteNameError,
    siteNameErrorId,
    address,
    addressSelected,
    changeAddress(text: string) {
      setAddressEdited(true);
      setAddress(text);
      setAddressSelected(false);
      setCoordinates(undefined);
    },
    selectAddress(suggestion: AddressSuggestion) {
      setAddressEdited(true);
      setAddress(suggestion.full);
      setAddressSelected(true);
      setCoordinates({ latitude: suggestion.lat, longitude: suggestion.lng });
    },
    scheduledDate,
    setScheduledDate,
    assignee,
    assigneeOptions,
    assigneeLabel,
    assigneeEmptyLabel,
    assigneeDisabled,
    setAssignee,
    notes,
    setNotes,
    submitting,
    error,
    /** Whether an announcement region shows failures, so the inline error needn't be an alert too. */
    announcesErrors: Boolean(notification),
    /** A new job with anything filled in; editing never counts as dirty (Cancel leaves without asking). */
    isDirty: !job && Boolean(siteName || address || scheduledDate || selectedAssignee || notes),
    handleSubmit,
  };
}

export type JobFormController = ReturnType<typeof useJobForm>;

import type { ThunkAction, UnknownAction } from '@reduxjs/toolkit';
import type { RootState } from '@/store';
import { baseApi } from '@/api/baseApi';
import { authRepo } from '@/data/repos/authRepo';
import { jobSyncRepo, reassignTarget } from '@/data/repos/jobSyncRepo';
import { isNetworkAvailable } from '@/dev/devNetwork';
import { selectCurrentActor } from '@/features/auth/authSlice';
import { jobSyncCompleted, jobUpserted, syncFinished, syncStarted } from './jobsSlice';

/** The message of a failed request, and whether retrying cannot help (a 4xx answer or a missing route). */
function failureDetails(failure: unknown) {
  const status = failure && typeof failure === 'object' && 'status' in failure
    && typeof failure.status === 'number' ? failure.status : 0;
  const message = failure && typeof failure === 'object' && 'message' in failure
    && typeof failure.message === 'string' ? failure.message : 'Job sync failed.';
  return { message, permanent: (status >= 400 && status < 500) || status === 501 };
}

export const syncPendingJobs = (): ThunkAction<Promise<void>, RootState, unknown, UnknownAction> =>
  async (dispatch, getState) => {
    if (getState().jobs.syncing || !isNetworkAvailable()) return;
    const actor = selectCurrentActor(getState());
    if (!actor || (actor.role !== 'Manager' && actor.role !== 'TeamLead')) return;
    dispatch(syncStarted());
    let workerError: string | undefined;
    try {
      while (isNetworkAvailable()) {
        const session = await authRepo.get();
        const currentActor = selectCurrentActor(getState());
        if (session?.userId !== actor.userId || session.role !== actor.role
          || currentActor?.userId !== actor.userId || currentActor.role !== actor.role) break;
        const entry = await jobSyncRepo.claim(actor);
        if (!entry) break;
        const assignedId = reassignTarget(entry);
        if (assignedId !== undefined) {
          // Every job queued for the same assignee goes out in one PATCH /api/job/reassign_job.
          const batch = [entry, ...await jobSyncRepo.claimSameReassignment(actor, entry)];
          let reassigned;
          try {
            reassigned = await dispatch(baseApi.endpoints.reassignJob.initiate({
              ids: batch.map((sent) => sent.entityId), assignedId,
            })).unwrap();
          } catch (failure) {
            const { message, permanent } = failureDetails(failure);
            for (const sent of batch) dispatch(jobUpserted(await jobSyncRepo.fail(sent, message, permanent)));
            continue;
          }
          for (const [index, sent] of batch.entries()) {
            const job = await jobSyncRepo.complete(sent, reassigned[index]);
            dispatch(jobSyncCompleted({ previousId: sent.entityId, job }));
          }
          continue;
        }
        let response;
        try {
          if (entry.kind === 'create') {
            response = await dispatch(baseApi.endpoints.createJob.initiate({
              ...entry.createRequest!,
              clientRequestId: entry.clientRequestId, localJobId: entry.entityId,
            })).unwrap();
          } else {
            response = await dispatch(baseApi.endpoints.updateJob.initiate({
              ...entry.changes, id: entry.entityId,
            })).unwrap();
          }
        } catch (failure) {
          const { message, permanent } = failureDetails(failure);
          dispatch(jobUpserted(await jobSyncRepo.fail(entry, message, permanent)));
          continue;
        }
        const job = await jobSyncRepo.complete(entry, response);
        dispatch(jobSyncCompleted({ previousId: entry.entityId, job }));
      }
    } catch (failure) {
      workerError = failure instanceof Error ? failure.message : 'Could not access locally saved jobs.';
    } finally {
      dispatch(syncFinished(workerError));
    }
  };

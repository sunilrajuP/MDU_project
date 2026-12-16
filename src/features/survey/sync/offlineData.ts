// Pre-download for offline use: after sign-in (and whenever connectivity returns) pull everything the surveyor needs
// for their assigned jobs into Dexie, so they can lose the network mid-shift and keep working.
//
// Per job: site information, the question template, and — for jobs already started — the survey with its saved
// answers. Surveys for jobs that have NOT been started are deliberately not started here: starting changes the job's
// status for managers. They are started offline with a temporary session id instead (see surveyorApi.getBackendSurvey).

import { baseApi, apiRequest } from '@/api/baseApi';
import { surveyorApi, type SiteInformationDto } from '@/api/surveyorApi';
import { authRepo } from '@/data/repos/authRepo';
import { backendSurveyRepo } from '@/data/repos/backendSurveyRepo';
import { jobsRepo } from '@/data/repos/jobsRepo';
import { metaRepo } from '@/data/repos/metaRepo';
import { outboxRepo } from '@/data/repos/outboxRepo';
import { isNetworkAvailable } from '@/dev/devNetwork';
import { store } from '@/store';
import { siteInfoStore } from './siteInfoStore';

export const READY_KEY = 'offline:ready';
export const questionnaireKey = (jobId: string) => `questionnaire:${jobId}`;
const STALE_MS = 10 * 60_000;
const CONCURRENCY = 3;

export interface OfflineReadiness {
  userId: string;
  at: number;
  jobs: number;
  /** Jobs whose data could not be fully downloaded. */
  incomplete: string[];
}

export type PrefetchState = 'idle' | 'running' | 'ready' | 'partial' | 'error';
let state: PrefetchState = 'idle';
let running: Promise<OfflineReadiness | undefined> | undefined;
const listeners = new Set<() => void>();
export const getPrefetchState = () => state;
export function subscribePrefetch(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function setState(next: PrefetchState) {
  state = next;
  listeners.forEach((listener) => listener());
}

const STARTED = new Set(['in_progress', 'returned']);

async function prefetchJob(userId: string, jobId: string, jobRef: string, started: boolean): Promise<boolean> {
  const dispatch = store.dispatch;
  const read = { method: 'GET' as const, preserveSession: true as const };
  let complete = true;

  const site = await apiRequest<SiteInformationDto>(`/api/jobs/${jobId}/site-information`, dispatch, read, userId);
  if ('data' in site) {
    const queued = (await outboxRepo.forJob(userId, jobRef)).some((entry) => ['siteInfo', 'location', 'progress'].includes(entry.entityType));
    await siteInfoStore.saveFromServer(jobId, site.data, queued);
  } else if (site.error.status !== 404) complete = false;

  const template = await apiRequest<unknown>(`/api/jobs/${jobId}/questionnaire`, dispatch, read, userId);
  if ('data' in template) await metaRepo.set(questionnaireKey(jobId), template.data);
  else complete = false;

  if (started) {
    const survey = await dispatch(surveyorApi.endpoints.getBackendSurvey.initiate({ jobRef, userId }, { forceRefetch: true }));
    if (survey.data) await backendSurveyRepo.receive(userId, jobRef, survey.data);
    else complete = false;
  }
  return complete;
}

/** Downloads the signed-in surveyor's jobs and their data. Safe to call often: it skips when recent unless `force`. */
export function prefetchOfflineData(options: { force?: boolean } = {}): Promise<OfflineReadiness | undefined> {
  if (running) return running;
  running = (async () => {
    const session = await authRepo.get();
    if (session?.role !== 'Surveyor' || !isNetworkAvailable()) return undefined;
    const previous = await metaRepo.get<OfflineReadiness>(READY_KEY);
    if (!options.force && previous?.userId === session.userId && Date.now() - previous.at < STALE_MS && !previous.incomplete.length) {
      setState('ready');
      return previous;
    }
    setState('running');
    try {
      const response = await store.dispatch(baseApi.endpoints.getJobs.initiate(undefined, { forceRefetch: true }));
      if (!response.data) {
        setState(previous?.userId === session.userId ? 'ready' : 'error');
        return previous;
      }
      const jobs = await jobsRepo.getAll();
      const queue = jobs.filter((job) => job.jobRef && !['submitted', 'pending_qc', 'approved'].includes(job.status));
      const incomplete: string[] = [];
      for (let index = 0; index < queue.length; index += CONCURRENCY) {
        await Promise.all(queue.slice(index, index + CONCURRENCY).map(async (job) => {
          const jobRef = job.jobRef ?? job.id;
          const local = await backendSurveyRepo.get(session.userId, jobRef);
          const ok = await prefetchJob(session.userId, job.id, jobRef, STARTED.has(job.status) || !!local)
            .catch(() => false);
          if (!ok) incomplete.push(jobRef);
        }));
      }
      const readiness: OfflineReadiness = { userId: session.userId, at: Date.now(), jobs: queue.length, incomplete };
      await metaRepo.set(READY_KEY, readiness);
      setState(incomplete.length ? 'partial' : 'ready');
      return readiness;
    } catch {
      setState('error');
      return previous;
    }
  })().finally(() => { running = undefined; });
  return running;
}

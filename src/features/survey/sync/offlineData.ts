// Pre-download for offline use: after sign-in (and whenever connectivity returns) pull everything the surveyor needs
// for their assigned jobs into Dexie, so they can lose the network mid-shift and keep working.
//
// Per job: site information, the question template, and — for jobs already started — the survey with its saved
// answers. Surveys for jobs that have NOT been started are deliberately not started here: starting changes the job's
// status for managers. They are started offline with a temporary session id instead (see surveyorApi.getBackendSurvey).
//
// Each job is downloaded at most once per STALE_MS, and what happened to it is remembered (see JobState), so one job the
// server refuses (a 4xx) can no longer make every later trigger repeat the whole download:
//   - a job the device already holds a session for is refreshed by READING that session (GET responses) — never by
//     POSTing survey-start again;
//   - survey-start is sent in the background only for a started job with no session on this device, once;
//   - a 4xx answer ("unavailable") is not retried until the job changes or UNAVAILABLE_RETRY_MS has passed; network
//     errors, 5xx, 408 and 429 ("retry") are retried after RETRY_MS.
// Opening a survey (Start / Continue) is a user action and never consults this state.

import { baseApi, apiRequest } from '@/api/baseApi';
import { buildSurvey, surveyorApi, type QuestionnaireDto, type SessionResponsesDto, type SiteInformationDto } from '@/api/surveyorApi';
import { TEMPLATE_TTL_MS } from '@/api/requestCache';
import { authRepo } from '@/data/repos/authRepo';
import { backendSurveyRepo } from '@/data/repos/backendSurveyRepo';
import { jobsRepo } from '@/data/repos/jobsRepo';
import { metaRepo } from '@/data/repos/metaRepo';
import { outboxRepo } from '@/data/repos/outboxRepo';
import { isNetworkAvailable } from '@/dev/devNetwork';
import { store } from '@/store';
import { parseBackendSurvey } from '@/types/backendSurvey';
import type { Job } from '@/types/domain';
import { waitForJobList } from './jobListSignal';
import { siteInfoStore } from './siteInfoStore';

export const READY_KEY = 'offline:ready';
export const JOB_STATES_KEY = (userId: string) => `offline:jobs:${userId}`;
export const questionnaireKey = (jobId: string) => `questionnaire:${jobId}`;
const STALE_MS = 10 * 60_000;
const RETRY_MS = 2 * 60_000;
const UNAVAILABLE_RETRY_MS = 6 * 60 * 60_000;
// Low concurrency: this is background work and must not crowd out what the surveyor is doing.
const CONCURRENCY = 2;

export interface OfflineReadiness {
  userId: string;
  at: number;
  jobs: number;
  /** Jobs whose data could not be fully downloaded (retry later or refused by the server). */
  incomplete: string[];
  /** Why each job in `incomplete` is incomplete, so a refused job can be explained. */
  problems?: { jobRef: string; kind: 'retry' | 'unavailable'; status: number; message: string }[];
  /** No trigger before this time has anything to download. */
  nextDueAt?: number;
}

/** What the last download of one job did. `stamp` changes when the job changes on the server. */
interface JobState {
  at: number;
  stamp: string;
  outcome: 'ok' | 'retry' | 'unavailable';
  status?: number;
  message?: string;
}
type JobStates = Record<string, JobState>;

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
const stampOf = (job: Job) => `${job.status}|${job.updatedDate ?? ''}|${job.scheduledDate ?? ''}`;
const isTemp = (sessionId: string) => sessionId.startsWith('tmp:');

/** 4xx other than "slow down / try later": the server refused this job, so asking again unchanged will not help. */
const isRefusal = (status: number) => status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;

function isDue(job: Job, saved: JobState | undefined, now: number): boolean {
  if (!saved) return true;
  if (saved.outcome === 'ok') return saved.stamp !== stampOf(job) || now - saved.at >= STALE_MS;
  if (saved.outcome === 'retry') return now - saved.at >= RETRY_MS;
  return saved.stamp !== stampOf(job) || now - saved.at >= UNAVAILABLE_RETRY_MS;
}

const dueAt = (saved: JobState) =>
  saved.at + (saved.outcome === 'ok' ? STALE_MS : saved.outcome === 'retry' ? RETRY_MS : UNAVAILABLE_RETRY_MS);

type Step = { ok: true } | { ok: false; status: number; message: string };
const failed = (error: { status: number; message: string }): Step => ({ ok: false, status: error.status, message: error.message });

/** Refreshes a survey the device already has by reading its session. Sends no survey-start. */
async function refreshFromSession(
  userId: string, jobRef: string, template: unknown, session: { jobId: number; sessionId: string; status: string },
): Promise<Step> {
  const dispatch = store.dispatch;
  const responses = await apiRequest<SessionResponsesDto>(
    `/api/jobs/${session.jobId}/survey-sessions/${encodeURIComponent(session.sessionId)}/responses`,
    dispatch, { method: 'GET', preserveSession: true }, userId,
  );
  if ('error' in responses) return failed(responses.error);
  if (!template || typeof template !== 'object') return { ok: true }; // nothing to rebuild from; the device copy stays
  const payload = 'sessionId' in template
    ? template
    : buildSurvey(jobRef, { jobId: session.jobId, status: session.status, sessionId: session.sessionId, startedAt: '', resumed: true },
      template as QuestionnaireDto, responses.data ?? {});
  const survey = parseBackendSurvey(payload);
  if (survey && survey.jobRef === jobRef) await backendSurveyRepo.receive(userId, jobRef, survey);
  return { ok: true };
}

async function downloadJob(userId: string, job: Job): Promise<Step> {
  const dispatch = store.dispatch;
  const jobId = job.id;
  const jobRef = job.jobRef ?? job.id;
  const read = { method: 'GET' as const, preserveSession: true as const };

  const site = await apiRequest<SiteInformationDto>(`/api/jobs/${jobId}/site-information`, dispatch, read, userId);
  if ('data' in site) {
    const queued = (await outboxRepo.forJob(userId, jobRef)).some((entry) => ['siteInfo', 'location', 'progress'].includes(entry.entityType));
    await siteInfoStore.saveFromServer(jobId, site.data, queued);
  } else if (site.error.status !== 404) return failed(site.error);

  // Shared with the runbook load, so the template is read once.
  const template = await apiRequest<unknown>(`/api/jobs/${jobId}/questionnaire`, dispatch,
    { ...read, reuse: { ttlMs: TEMPLATE_TTL_MS } }, userId);
  if ('error' in template) return failed(template.error);
  await metaRepo.set(questionnaireKey(jobId), template.data);

  const local = await backendSurveyRepo.get(userId, jobRef);
  if (!STARTED.has(job.status) && !local) return { ok: true };

  if (local && isTemp(local.survey.sessionId)) return { ok: true }; // started offline: the queued start owns this session
  if (local && String(local.survey.jobId) === jobId) {
    return refreshFromSession(userId, jobRef, template.data,
      { jobId: local.survey.jobId, sessionId: local.survey.sessionId, status: local.survey.status });
  }

  // Started job with no session on this device: opening it is the only way to learn the session, so survey-start once.
  const survey = await dispatch(surveyorApi.endpoints.getBackendSurvey.initiate({ jobRef, userId }, { forceRefetch: true, subscribe: false }));
  if (survey.data) {
    await backendSurveyRepo.receive(userId, jobRef, survey.data);
    return { ok: true };
  }
  return failed((survey.error as { status?: number; message?: string } | undefined) as { status: number; message: string }
    ?? { status: 0, message: 'The survey could not be downloaded.' });
}

async function loadJobStates(userId: string): Promise<JobStates> {
  return (await metaRepo.get<JobStates>(JOB_STATES_KEY(userId))) ?? {};
}

/**
 * Downloads the signed-in surveyor's jobs and their data. Safe to call often: it does nothing until something is due,
 * unless `force`. `retryFailed` (the surveyor's "Retry download") also retries the jobs that failed or were refused, now,
 * without waiting for the retry delay and without re-downloading the jobs that are fine. `listWaitMs` is how long to let My Jobs draw its list first (0 = start at once).
 */
export function prefetchOfflineData(
  options: { force?: boolean; listWaitMs?: number; retryFailed?: boolean } = {},
): Promise<OfflineReadiness | undefined> {
  if (running) return running;
  running = (async () => {
    const session = await authRepo.get();
    if (session?.role !== 'Surveyor' || !isNetworkAvailable()) return undefined;
    const previous = await metaRepo.get<OfflineReadiness>(READY_KEY);
    if (!options.force && !(options.retryFailed && previous?.incomplete.length) && previous?.userId === session.userId && Date.now() < (previous.nextDueAt ?? previous.at + STALE_MS)) {
      setState(previous.incomplete.length ? 'partial' : 'ready');
      return previous;
    }
    setState('running');
    try {
      await waitForJobList(options.listWaitMs);
      // forceRefetch: 30 reuses the list My Jobs has just loaded instead of asking for it again.
      const response = await store.dispatch(baseApi.endpoints.getJobs.initiate(undefined, { forceRefetch: 30, subscribe: false }));
      if (!response.data) {
        setState(previous?.userId === session.userId ? 'ready' : 'error');
        return previous;
      }
      const jobs = await jobsRepo.getAll();
      const queue = jobs.filter((job) => job.jobRef && !['submitted', 'pending_qc', 'approved'].includes(job.status));
      const states = await loadJobStates(session.userId);
      const now = Date.now();
      const due = queue.filter((job) => options.force || isDue(job, states[job.id], now)
        || (options.retryFailed && !!states[job.id] && states[job.id].outcome !== 'ok'));

      for (let index = 0; index < due.length; index += CONCURRENCY) {
        await Promise.all(due.slice(index, index + CONCURRENCY).map(async (job) => {
          const step = await downloadJob(session.userId, job).catch((failure: unknown): Step =>
            ({ ok: false, status: 0, message: failure instanceof Error ? failure.message : 'The download failed.' }));
          states[job.id] = step.ok
            ? { at: Date.now(), stamp: stampOf(job), outcome: 'ok' }
            : { at: Date.now(), stamp: stampOf(job), outcome: isRefusal(step.status) ? 'unavailable' : 'retry', status: step.status, message: step.message };
          await metaRepo.set(JOB_STATES_KEY(session.userId), states); // kept as it goes, so an interrupted run loses nothing
        }));
      }

      const live = new Set(queue.map((job) => job.id));
      for (const id of Object.keys(states)) if (!live.has(id)) delete states[id]; // jobs that left the list
      await metaRepo.set(JOB_STATES_KEY(session.userId), states);
      const refByJobId = new Map(queue.map((job) => [job.id, job.jobRef ?? job.id]));
      const problems = Object.entries(states).filter(([, saved]) => saved.outcome !== 'ok').map(([id, saved]) => ({
        jobRef: refByJobId.get(id) ?? id, kind: saved.outcome as 'retry' | 'unavailable', status: saved.status ?? 0, message: saved.message ?? '',
      }));
      const readiness: OfflineReadiness = {
        userId: session.userId, at: Date.now(), jobs: queue.length,
        incomplete: problems.map((problem) => problem.jobRef), problems,
        nextDueAt: Math.min(Date.now() + STALE_MS, ...Object.values(states).map(dueAt)),
      };
      await metaRepo.set(READY_KEY, readiness);
      setState(readiness.incomplete.length ? 'partial' : 'ready');
      return readiness;
    } catch {
      setState('error');
      return previous;
    }
  })().finally(() => { running = undefined; });
  return running;
}

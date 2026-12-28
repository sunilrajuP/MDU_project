// Network side of the outbox: one handler per entity type. Each reads the *current* local data when it runs (so a
// coalesced or later edit is never sent stale), calls the real backend through apiRequest with the record's
// idempotency key, and reports an outcome to the engine. Only the outbox asks apiRequest to preserve the session
// on network failures; every other caller keeps the existing behaviour.

import { apiRequest } from '@/api/baseApi';
import {
  requestSaveBackendSurveyAnswers, surveyorApi, updateSiteInformation,
  type SiteInformationDto, type StartSurveyDto,
} from '@/api/surveyorApi';
import type { ApiErrorShape } from '@/types/api';
import type { OutboxEntityType, OutboxRecord } from '@/data/db/schema';
import { backendSurveyRepo, pendingAnswer } from '@/data/repos/backendSurveyRepo';
import { jobsRepo } from '@/data/repos/jobsRepo';
import { mediaRepo } from '@/data/repos/mediaRepo';
import { outboxRepo } from '@/data/repos/outboxRepo';
import { store, type AppDispatch } from '@/store';
import type { SurveyAnswer } from '@/types/backendSurvey';
import { cardsForSection, localDraftFor } from '../runbook/surveyCards';
import { formatCaptureStamp } from '../capture/captureFormat';
import { renderNumberedOriginal } from '../capture/imageUtils';
import { fingerprint, flagConflict } from './conflicts';
import { outcomeFromError, type Handler, type SendOutcome } from './engine';
import { siteInfoStore } from './siteInfoStore';

const OK: SendOutcome = { kind: 'ok' };
// Lazy: store -> surveyorApi -> ... -> this file is an import cycle, so the store is only touched when a handler runs.
const dispatch = ((action: never) => store.dispatch(action)) as AppDispatch;
const fail = (error: ApiErrorShape): SendOutcome => outcomeFromError(error);
const isReadOnly = (status: string) => ['submitted', 'approved'].includes(status.toLowerCase());

async function jobIdFor(record: OutboxRecord): Promise<string | undefined> {
  if (record.jobId) return record.jobId;
  return (await jobsRepo.getAll()).find((job) => job.jobRef === record.jobRef)?.id;
}

/** Idempotency-Key for one request. Several requests can share one record, so each gets its own suffix. */
const keyFor = (record: OutboxRecord, part?: string) => (part ? `${record.id}:${part}` : record.id);

/** Short stable hash. A retry of the same body reuses its key; a changed body (edits merged into a retried record) gets a new one. */
function hashOf(value: unknown): string {
  const text = JSON.stringify(value) ?? '';
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
}
const extraFor = (record: OutboxRecord, part?: string) => ({ idempotencyKey: keyFor(record, part), preserveSession: true as const });

// ---- survey start (created offline with a temporary session id) -------------------------------------------------
const surveyStart: Handler = async (record) => {
  const jobId = await jobIdFor(record);
  const tempId = String(record.payload.tempSessionId ?? '');
  if (!jobId || !tempId) return { kind: 'reject', message: 'The job for this survey is no longer on this device.' };
  const started = await apiRequest<StartSurveyDto>(`/api/jobs/${encodeURIComponent(jobId)}/survey-start`, dispatch, {
    method: 'POST', body: Number(jobId), ...extraFor(record),
  }, record.userId);
  if ('error' in started) return fail(started.error);
  const serverId = String(started.data.sessionId);
  await outboxRepo.mapId('survey', tempId, serverId);
  await backendSurveyRepo.remapSession(record.userId, record.jobRef, tempId, serverId);
  if (started.data.resumed) {
    await flagConflict(record.jobRef, 'survey',
      'This survey was already started on another device. Your offline answers were sent and replace matching answers.');
  }
  dispatch(surveyorApi.util.invalidateTags(['SurveyorJobs', { type: 'SurveyorJob', id: record.jobRef }]));
  return OK;
};

// ---- floor configuration ----------------------------------------------------------------------------------------
const floorConfig: Handler = async (record) => {
  const current = await backendSurveyRepo.get(record.userId, record.jobRef);
  const pending = current?.pendingFloorConfiguration;
  if (!current || !pending) return OK; // already acknowledged
  const { jobid, basementLevels, floorsAboveGround } = pending.request;
  if (!Number.isSafeInteger(jobid) || jobid <= 0 || !Number.isSafeInteger(basementLevels) || basementLevels < 0
      || !Number.isSafeInteger(floorsAboveGround) || floorsAboveGround < 0) {
    return { kind: 'reject', status: 422, message: 'A valid job ID and non-negative integer floor counts are required.' };
  }
  const result = await updateSiteInformation(String(jobid), dispatch, { jobid, basementLevels, floorsAboveGround },
    record.userId, extraFor(record, hashOf(pending.request)));
  if ('error' in result) {
    await backendSurveyRepo.failFloorConfiguration(record.userId, record.jobRef, pending.revision, result.error);
    return fail(result.error);
  }
  await backendSurveyRepo.acknowledgeFloorConfiguration(record.userId, record.jobRef, pending.revision);
  return OK;
};

// ---- survey answers ---------------------------------------------------------------------------------------------
const answers: Handler = async (record) => {
  let current = await backendSurveyRepo.get(record.userId, record.jobRef);
  if (!current) return { kind: 'reject', message: 'The local survey could not be found.' };
  if (isReadOnly(current.survey.status)) return OK;
  // Answers are only ever sent to the job whose record they are stored under.
  if (current.survey.jobRef !== record.jobRef) {
    return { kind: 'reject', message: 'The local survey does not belong to this job, so its answers were not sent.' };
  }
  const priorities = new Set<number>([
    ...(Array.isArray(record.payload.prioritySectionIds) ? record.payload.prioritySectionIds as number[] : []),
    ...(typeof record.payload.prioritySectionId === 'number' ? [record.payload.prioritySectionId] : []),
  ]);
  const sections = [...current.survey.sections].sort((a, b) =>
    Number(priorities.has(b.id)) - Number(priorities.has(a.id)) || a.sortOrder - b.sortOrder);
  // A section that fails must not stop the others from being sent; the first failure is reported at the end.
  let firstFailure: SendOutcome | undefined;
  for (const section of sections) {
    const pending = section.items
      .map((item) => pendingAnswer(current!, section.id, item.id))
      .filter((answer): answer is SurveyAnswer => answer !== undefined);
    const draft = section.repeatPerFloor ? localDraftFor(current, section) : undefined;
    const snapshot = draft ? JSON.stringify(draft) : undefined;
    const draftNeedsSync = snapshot !== undefined
      && current.syncedDrafts?.[`${current.survey.sessionId}:${section.id}`] !== snapshot;
    const nothingNew = !pending.length && !draftNeedsSync;
    if (nothingNew && !priorities.has(section.id)) continue;

    const cards = cardsForSection(current, section.id);
    const bodyHash = hashOf(cards);
    // An explicit Save sends its own section even when nothing new is waiting — unless the server has already confirmed
    // this very body. A failed or unconfirmed last send is never skipped: it is sent again.
    if (nothingNew) {
      const last = current.sends?.[`${current.survey.sessionId}:${section.id}`];
      if (last?.confirmed && last.hash === bodyHash) continue;
    }
    const response = await requestSaveBackendSurveyAnswers({
      jobId: current.survey.jobId, userId: record.userId, sessionId: current.survey.sessionId, sectionId: section.id, cards,
      base: current.survey,
    }, dispatch, extraFor(record, `section-${section.id}-${bodyHash}`));
    if ('error' in response) {
      await backendSurveyRepo.markSend(record.userId, record.jobRef, current.survey.sessionId, section.id, bodyHash, false);
      firstFailure ??= fail(response.error);
      continue;
    }
    if (snapshot !== undefined) {
      await backendSurveyRepo.markDraftSynced(record.userId, record.jobRef, current.survey.sessionId, section.id, snapshot);
    }
    for (const card of cards) {
      current = await backendSurveyRepo.acknowledge(record.userId, record.jobRef, response.data, card.sectionId, card.answers);
    }
    // What the server now holds for this section, as the device sees it: an unchanged Save matches it and is skipped.
    await backendSurveyRepo.markSend(record.userId, record.jobRef, current.survey.sessionId, section.id,
      hashOf(cardsForSection(current, section.id)), true);
  }
  if (firstFailure) return firstFailure;
  const stray = Object.keys(current.pending).some((key) => {
    const [sectionId, itemId] = key.split(':').map(Number);
    const section = current!.survey.sections.find((entry) => entry.id === sectionId);
    return !section || section.repeatPerFloor || !section.items.some((item) => item.id === itemId);
  });
  if (stray) return { kind: 'reject', message: 'Some local answers no longer match the server survey. They remain saved on this device.' };
  return OK;
};

// ---- site information, pinned location, progress ----------------------------------------------------------------
const siteInfo = (kind: 'siteInfo' | 'location' | 'progress'): Handler => async (record) => {
  const jobId = await jobIdFor(record);
  if (!jobId) return { kind: 'reject', message: 'The job for this change is no longer on this device.' };
  const stored = await siteInfoStore.read(jobId);
  let changes: Record<string, unknown>;
  if (kind === 'siteInfo') changes = (record.payload.changes ?? {}) as Record<string, unknown>;
  else if (kind === 'location') changes = { latitude: record.payload.latitude, longitude: record.payload.longitude };
  else changes = { surveyProgress: record.payload.percent };

  // The server already holds this percentage (confirmed by an earlier send): nothing to send. A different percent
  // queued in between replaces this entry, and a send that is still running only sets the marker once it succeeds.
  if (kind === 'progress' && await siteInfoStore.progressConfirmed(record.userId, jobId) === record.payload.percent) return OK;

  let serverChanged = false;
  let saved: SiteInformationDto | undefined; // the PUT reply, only when it is the full, current record
  const result = await updateSiteInformation(jobId, dispatch, changes, record.userId, {
    ...extraFor(record, hashOf(changes)),
    inspectCurrent: (server) => {
      // Last write wins, but if the server record differs from what this device downloaded, say so.
      serverChanged = !!server && !!stored?.baseHash && fingerprint(server) !== stored.baseHash;
    },
    onSaved: (reply) => { saved = reply; },
  });
  if ('error' in result) return fail(result.error);

  // One read at most after the write (uncached): it proves the location was stored and refreshes the base copy.
  // It is skipped when the PUT reply already is the full record, and for a pin it must also hold the new coordinates.
  const readBack = () =>
    apiRequest<SiteInformationDto>(`/api/jobs/${jobId}/site-information`, dispatch, { method: 'GET', preserveSession: true }, record.userId);
  let latest = saved as SiteInformationDto | undefined;
  const { latitude, longitude } = record.payload as { latitude: number; longitude: number };
  const storedPin = (dto: SiteInformationDto | undefined) => !!dto && typeof dto.latitude === 'number' && typeof dto.longitude === 'number'
    && Math.abs(dto.latitude - latitude) <= 1e-6 && Math.abs(dto.longitude - longitude) <= 1e-6;
  if (kind === 'location') {
    if (!storedPin(latest)) {
      const check = await readBack();
      if ('error' in check) return fail(check.error);
      latest = check.data;
      if (!storedPin(latest)) {
        return { kind: 'reject', status: 422, message: 'The server accepted the request but did not store the new coordinates.' };
      }
    }
  }
  if (serverChanged) {
    await flagConflict(record.jobRef, kind,
      'The server copy of this job changed after it was downloaded. Your saved changes were sent and replace matching fields.');
  }
  if (!latest) {
    const after = await readBack();
    if ('data' in after) latest = after.data;
  }
  if (latest) await siteInfoStore.setBase(jobId, latest);
  if (kind === 'progress') await siteInfoStore.setProgressConfirmed(record.userId, jobId, record.payload.percent as number);
  dispatch(surveyorApi.util.invalidateTags([{ type: 'SiteInfo', id: record.jobRef }, { type: 'SurveyorJob', id: record.jobRef }]));
  return OK;
};

// ---- submit -----------------------------------------------------------------------------------------------------
const submit: Handler = async (record) => {
  const current = await backendSurveyRepo.get(record.userId, record.jobRef);
  if (!current) return { kind: 'reject', message: 'The local survey could not be found.' };
  if (isReadOnly(current.survey.status)) return OK;
  const result = await apiRequest<unknown>(
    `/api/jobs/${encodeURIComponent(String(current.survey.jobId))}/survey-sessions/${encodeURIComponent(current.survey.sessionId)}/submit`,
    dispatch, { method: 'POST', ...extraFor(record) }, record.userId,
  );
  if ('error' in result) return fail(result.error);
  await backendSurveyRepo.markSubmitted(record.userId, record.jobRef);
  const job = await jobsRepo.getById(String(current.survey.jobId));
  if (job) await jobsRepo.upsert({ ...job, status: 'submitted', updatedAt: new Date().toISOString() });
  dispatch(surveyorApi.util.invalidateTags(['SurveyorJobs', { type: 'SurveyorJob', id: record.jobRef }]));
  return OK;
};

// ---- media ------------------------------------------------------------------------------------------------------
const media = (kind: 'media' | 'markup'): Handler => async (record) => {
  const mediaId = String(record.payload.mediaId ?? record.entityId);
  const item = await mediaRepo.get(mediaId);
  if (!item) return OK; // removed before it was sent
  const itemId = Number(record.payload.itemId);
  const jobId = String(record.payload.jobId ?? record.jobId);
  if (!Number.isSafeInteger(itemId) || !jobId) {
    return { kind: 'reject', message: 'This photo is not attached to a survey question, so it cannot be uploaded.' };
  }
  // The session may have been created offline under a temporary id; the id map holds the real one once it exists.
  const sessionId = await outboxRepo.resolveId('survey', String(record.payload.sessionId ?? ''));
  const base = `/api/jobs/${encodeURIComponent(jobId)}/survey-sessions/${encodeURIComponent(sessionId)}/media`;
  // Scope comes from the queued target. Entries queued before it was stored fall back to the media's own context, and a
  // unit's label (what the API expects) is looked up from the local draft by the unit's id.
  const floorCode = String(record.payload.floorId ?? item.context.floorCode ?? '');
  let floorId = floorCode;
  let unitId = record.payload.unitId ? String(record.payload.unitId) : '';
  if (floorCode && !/^\d+$/.test(floorCode)) {
    // The server identifies floors by its own id ("79-B1" or a generated id), not the bare code shown in the app.
    const local = await backendSurveyRepo.get(record.userId, record.jobRef);
    const known = local?.survey.sections
      .flatMap((section) => section.savedAnswers ?? [])
      .find((answer) => answer.floorId && (answer.floorCode === floorCode || answer.floorId === floorCode));
    if (known?.floorId) floorId = known.floorId;
  }
  if (!unitId && item.context.unitId) {
    const local = await backendSurveyRepo.get(record.userId, record.jobRef);
    const units = [local?.localUnitDraft, ...(local?.archivedUnitDrafts ?? [])].flatMap((draft) => draft?.units ?? []);
    unitId = units.find((unit) => unit.id === item.context.unitId)?.label ?? '';
  }
  const upload = async (part: 'photo' | 'markup', file: Blob): Promise<SendOutcome | undefined> => {
    const form = new FormData();
    form.append('itemId', String(itemId));
    form.append('kind', part === 'markup' ? 'MARKUP' : item.kind === 'video' ? 'VIDEO' : 'PHOTO');
    // The server keeps floors under its own id ("79-B1") and rejects the bare code ("B1") as unknown, so the id is
    // resolved from the saved responses above; the code still travels in `metadata.floorCode`.
    if (floorId) form.append('floorId', floorId);
    if (unitId) form.append('unitId', unitId);
    form.append('clientRequestId', keyFor(record, part));
    form.append('metadata', JSON.stringify({
      clientMediaId: item.id, capturedAt: item.capturedAt, floorCode: floorCode || undefined, unitId: unitId || undefined,
      photoNumber: item.photoNumber,
    }));
    form.append('file', file, `${item.id}-${part}.${(file.type || item.mimeType).split('/')[1] ?? 'bin'}`);
    const result = await apiRequest<unknown>(base, dispatch, { method: 'POST', body: form, ...extraFor(record, part) }, record.userId);
    return 'error' in result ? fail(result.error) : undefined;
  };

  if (kind === 'media' && !record.payload.originalDone) {
    // The uploaded "original" carries its photo number so it can be matched in the backend. The copy stored on the
    // device is untouched; if the numbered copy cannot be drawn, the untouched original is sent instead.
    let toUpload: Blob = item.originalBlob;
    if (item.kind === 'photo' && item.photoNumber) {
      try {
        toUpload = await renderNumberedOriginal(item.originalBlob, {
          stamp: formatCaptureStamp(item.capturedAt, item.capturedBy), tag: item.context.tag, photoNumber: item.photoNumber,
        });
      } catch {
        toUpload = item.originalBlob;
      }
    }
    const failure = await upload('photo', toUpload);
    if (failure) return failure;
    await outboxRepo.patchPayload(record.id, { originalDone: true });
  }
  // Only a real annotation is uploaded as MARKUP; the plain numbered copy stays on the device.
  if (item.markedBlob && item.markup?.objects.length && !record.payload.markupDone) {
    const failure = await upload('markup', item.markedBlob);
    if (failure) return failure;
    await outboxRepo.patchPayload(record.id, { markupDone: true });
  }
  await mediaRepo.markSynced(mediaId);
  return OK;
};

export const surveyorHandlers: Partial<Record<OutboxEntityType, Handler>> = {
  survey: surveyStart,
  floorConfig,
  answers,
  siteInfo: siteInfo('siteInfo'),
  location: siteInfo('location'),
  progress: siteInfo('progress'),
  submit,
  media: media('media'),
  markup: media('markup'),
};

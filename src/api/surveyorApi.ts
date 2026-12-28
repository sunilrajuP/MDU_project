
// Surveyor RTK Query API. Same pattern as baseApi (fakeBaseQuery + queryFn), but all I/O goes through
// surveyorTransport so one flag swaps mock data for the real backend. Components only import the hooks below.

import { createApi, fakeBaseQuery } from '@reduxjs/toolkit/query/react';
import type { ApiErrorShape, SaveFloorConfigurationRequest } from '@/types/api';
import type {
  ConfirmSectionRequest,
  ConfirmSectionResponse,
  ConfirmSiteLocationRequest,
  ConfirmSiteLocationResponse,
  GetBomResponse,
  GetSiteInfoResponse,
  RecommendBfdRequest,
  RecommendBfdResponse,
  SubmitSurveyRequest,
  SubmitSurveyResponse,
  GetSurveyorJobsResponse,
  SaveSiteInfoRequest,
  SiteInfo,
  SaveSiteInfoResponse,
  Runbook,
  RunbookConfig,
  SaveMarkupRequest,
  SaveMarkupResponse,
  SaveSectionRequest,
  SaveSectionResponse,
  SurveyorJobDetail,
  SurveyorJobStatus,
  SurveyorJobSummary,
  UploadMediaRequest,
  UploadMediaResponse,
} from '@/types/surveyor';
import { surveyorRequest } from './surveyorTransport';
import { apiRequest, baseApi } from './baseApi';
import { TEMPLATE_TTL_MS, forgetRequest } from './requestCache';
// import { reverseGeocode } from './addressApi';
import { localPinnedAddress } from './pinnedAddress';
import { authRepo } from '@/data/repos/authRepo';
import { backendSurveyRepo } from '@/data/repos/backendSurveyRepo';
import { jobsRepo } from '@/data/repos/jobsRepo';
import { metaRepo } from '@/data/repos/metaRepo';
import { isNetworkAvailable } from '@/dev/devNetwork';
import { siteInfoStore } from '@/features/survey/sync/siteInfoStore';
import type { Job } from '@/types/domain';
import { normalizeChoice, normalizeFloorCode, parseBackendSurvey, parseChoiceOptions, parseItemOptions, type BackendSurvey, type SurveyAnswer, type SurveyCardAnswers } from '@/types/backendSurvey';

// Backend site-information DTO (GET/PUT /api/jobs/{jobId}/site-information).
export interface SiteInformationDto {
  parkingAvailable?: boolean | null;
  accessWindow?: string | null;
  entryAccessInstructions?: string | null;
  accessRequirements?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  contactRole?: string | null;
  buildingName?: string | null;
  buildingType?: string | null;
  buildingTypeId?: number | null;
  ground?: string | null;
  groundClassId?: number | null;
  surveyProgress?: number | null;
  /** Pinned site location (set by dragging the map marker). */
  latitude?: number | null;
  longitude?: number | null;
  /** Address reverse-geocoded from the pinned coordinates. */
  siteAddress?: string | null;
}

// Like ground, the building type is stored by id; a save must send the id or the old one is kept.
// [TBC] Confirm these ids with the backend lookup table.
const BUILDING_TYPES = [
  { id: 1, label: 'Vertical' },
  { id: 2, label: 'Horizontal' },
];
const BUILDING_TYPE_OPTIONS = BUILDING_TYPES.map((entry) => entry.label);
// The backend stores the ground class by id and derives the `ground` label from it, so a save must send the id.
// [TBC] Confirm these ids with the backend lookup table.
const GROUND_CLASSES = [
  { id: 1, label: 'Green field' },
  { id: 2, label: 'Brown field' },
];
const GROUND_OPTIONS = GROUND_CLASSES.map((entry) => entry.label);
const lookupKey = (value: string) => value.replaceAll(/[\s_-]/g, '').toLowerCase();

/** Maps a backend value (label in any spacing/case, or the class id) onto one of the form's options. */
function lookupLabel(table: { id: number; label: string }[], label?: string | null, id?: number | null): string {
  const byLabel = label ? table.find((entry) => lookupKey(entry.label) === lookupKey(label)) : undefined;
  const byId = id == null ? undefined : table.find((entry) => entry.id === id);
  return (byLabel ?? byId)?.label ?? label ?? '';
}

// Response of POST /api/jobs/{jobId}/survey-start.
export interface SurveyMediaDto {
  id: number;
  sessionId: number;
  itemId: number;
  floorId?: number | string | null;
  unitId?: number | string | null;
  contentType: string;
  byteSize: number;
  uploaded: boolean;
}

export interface UploadSurveyMediaRequest {
  jobId: number | string;
  sessionId: number | string;
  itemId: number;
  floorId?: number | string;
  unitId?: number | string;
  /** PHOTO = original capture (default); MARKUP = annotated copy. The backend files them separately. */
  kind?: 'PHOTO' | 'MARKUP';
  metadata?: { capturedAt?: string; width?: number; height?: number; floorCode?: string; unitId?: string };
  file: Blob;
}

// Response of POST /api/jobs/{jobId}/survey-start.
export interface StartSurveyDto {
  jobId: number;
  status: string;
  sessionId: string | number;
  startedAt: string;
  resumed: boolean;
}

// Response of GET /api/jobs/{jobId}/questionnaire (the job's question template; assumed same shape as GET /api/questionnaire).
export interface QuestionnaireDto {
  sections: {
    id: number;
    code: string;
    title: string;
    sortOrder: number;
    repeatPerFloor: boolean;
    questions: QuestionnaireQuestionDto[];
    floorQuestions?: QuestionnaireQuestionDto[];
    unitQuestions?: QuestionnaireQuestionDto[];
  }[];
}

interface QuestionnaireQuestionDto {
  id: number;
  sectionId?: number;
  repeatScope?: 'SECTION' | 'FLOOR' | 'UNIT';
  code: string;
  prompt?: string;
  // The job questionnaire endpoint sends the question text as `question`.
  question?: string;
  answerType: string;
  options?: unknown;
  isRequired: boolean;
  minPhotos?: number | null;
  flagOn?: string | null;
  sortOrder: number;
}

// Builds the survey the runbook renders from questionnaire + session + saved responses.
export function buildSurvey(jobRef: string, started: StartSurveyDto, questionnaire: QuestionnaireDto, dto: SessionResponsesDto): unknown {
  const saved = new Map<string, NonNullable<SessionResponsesDto['responses']>[number]>();
  for (const response of dto.responses ?? []) {
    if (response.floorId == null && !response.floorCode && !response.unitId) {
      saved.set(`${response.sectionId}:${response.itemId}`, response);
    }
  }
  const survey: BackendSurvey = {
    jobId: started.jobId,
    jobRef,
    sessionId: String(started.sessionId),
    status: dto.submittedAt ? 'Submitted' : dto.jobStatus ?? started.status,
    sections: questionnaire.sections.map((section) => {
      const buildItem = (question: QuestionnaireQuestionDto, response?: NonNullable<SessionResponsesDto['responses']>[number]) => {
        const value = typeof response?.value === 'string' ? response.value : null;
        return {
          id: question.id,
          sectionId: section.id,
          code: question.code,
          prompt: question.prompt ?? question.question ?? '',
          answerType: question.answerType,
          isRequired: question.isRequired,
          options: parseItemOptions(question.options),
          ...(question.answerType === 'DROPDOWN' ? { choiceOptions: parseChoiceOptions(question.options) } : {}),
          minPhotos: question.minPhotos ?? 0,
          flagOn: question.flagOn ?? null,
          sortOrder: question.sortOrder,
          responseValue: value,
          isAnswered: value !== null && value !== '',
          isFlagged: response?.isFlagged ?? false,
          note: response?.note ?? null,
        };
      };
      const items = section.questions.map((question) => buildItem(
        question, saved.get(`${section.id}:${question.id}`),
      ));
      // The questionnaire may send one flat list where each question carries its `repeatScope` instead of separate
      // unit/floor lists. Without this split, FLOOR questions were rendered per unit and uploaded with a unitId, which
      // the server rejects ("FLOOR-scoped item requires floorId and does not accept unitId").
      const scoped = (scope: 'FLOOR' | 'UNIT') => section.questions.filter((question) => question.repeatScope === scope);
      const unitSource = section.unitQuestions ?? (scoped('UNIT').length ? scoped('UNIT') : undefined);
      const floorSource = section.floorQuestions ?? (scoped('FLOOR').length && scoped('UNIT').length ? scoped('FLOOR') : undefined);
      const unitItems = unitSource?.map((question) => buildItem(question));
      const floorItems = floorSource?.map((question) => buildItem(question));
      // A section is complete once every required question the app can answer has an answer.
      const required = items.filter((item) => item.isRequired &&
        ['TEXT', 'YES_NO', 'YES_NO_NA', 'DROPDOWN'].includes(item.answerType));
      return {
        id: section.id,
        code: section.code,
        title: section.title,
        sortOrder: section.sortOrder,
        repeatPerFloor: section.repeatPerFloor,
        isCompleted: !section.repeatPerFloor && required.length > 0 && required.every((item) => item.isAnswered),
        items,
        savedAnswers: (dto.responses ?? [])
          .filter((response) => response.sectionId === section.id)
          .map(toSurveyAnswer),
        ...(unitItems ? { unitItems } : {}),
        ...(floorItems ? { floorItems } : {}),
      };
    }),
  };
  return mergeSessionResponses(survey, dto);
}

// Response of GET /api/jobs/{jobId}/survey-sessions/{sessionId}/responses (only the fields used here).
export interface SessionResponsesDto {
  jobStatus?: string | null;
  submittedAt?: string | null;
  responses?: {
    itemId: number;
    sectionId: number;
    floorId?: number | string | null;
    floorCode?: string | null;
    unitId?: string | null;
    value?: string | null;
    isFlagged?: boolean | null;
    note?: string | null;
  }[];
}

/** The floor a stored response belongs to: floorCode, else a string floorId such as "339-GF" (job prefix removed). */
function responseFloorCode(response: NonNullable<SessionResponsesDto['responses']>[number]): string | undefined {
  const raw = response.floorCode || (typeof response.floorId === 'string' ? response.floorId : undefined);
  return raw ? normalizeFloorCode(raw) : undefined;
}

function toSurveyAnswer(response: NonNullable<SessionResponsesDto['responses']>[number]): SurveyAnswer {
  const floorCode = responseFloorCode(response);
  return {
    itemId: response.itemId,
    value: response.value ?? '',
    isFlagged: response.isFlagged ?? false,
    note: response.note ?? '',
    ...(floorCode ? { floorCode } : {}),
    // Keep the server's own floor id ("79-B1") — the media API needs it verbatim.
    ...(typeof response.floorId === 'string' && response.floorId ? { floorId: response.floorId } : {}),
    ...(response.unitId ? { unitId: response.unitId } : {}),
  };
}

function mergeSessionResponses(survey: BackendSurvey, dto: SessionResponsesDto): BackendSurvey {
  const saved = new Map<string, NonNullable<SessionResponsesDto['responses']>[number]>();
  for (const response of dto.responses ?? []) {
    if (response.floorId == null && !response.floorCode && !response.unitId && typeof response.value === 'string') {
      saved.set(`${response.sectionId}:${response.itemId}`, response);
    }
  }
  const scopedBySection = new Map<number, SurveyAnswer[]>();
  for (const response of dto.responses ?? []) {
    if (responseFloorCode(response) || response.unitId || response.itemId === 4) {
      const current = scopedBySection.get(response.sectionId) ?? [];
      current.push(toSurveyAnswer(response));
      scopedBySection.set(response.sectionId, current);
    }
  }
  if (!saved.size && !scopedBySection.size) return survey;
  return {
    ...survey,
    sections: survey.sections.map((section) => ({
      ...section,
      savedAnswers: [
        ...(section.savedAnswers ?? []).filter((answer) =>
          !scopedBySection.get(section.id)?.some((incoming) =>
            incoming.itemId === answer.itemId && incoming.floorCode === answer.floorCode &&
            incoming.unitId === answer.unitId)),
        ...(scopedBySection.get(section.id) ?? []),
      ],
      items: section.items.map((item) => {
        const response = saved.get(`${section.id}:${item.id}`);
        // GET /survey can flag an item answered yet omit its value for another surveyor, so only a real value wins.
        // The session's stored response is the source of truth, so it also replaces an older value the survey carried
        // (otherwise a changed answer, e.g. Yes -> No, could never be confirmed after a save).
        if (!response || !response.value) return item;
        if (item.responseValue === response.value) return item;
        return {
          ...item,
          responseValue: response.value ?? null,
          isAnswered: true,
          isFlagged: response.isFlagged ?? item.isFlagged,
          note: response.note ?? item.note,
        };
      }),
    })),
  };
}

const PARKING_OPTIONS = ['Yes', 'No'];

const CONFIRMED_KEY = 'surveyor.locationConfirmed.';
function confirmedLocally(jobRef: string): boolean {
  try {
    return localStorage.getItem(`${CONFIRMED_KEY}${jobRef}`) !== null;
  } catch {
    return false;
  }
}

// Surveyor screens address jobs by jobRef; the backend wants the numeric job id (Job.id in the local store).
export async function resolveJobId(jobRef: string): Promise<string> {
  const jobs = await jobsRepo.getAll();
  return encodeURIComponent(jobs.find((job) => job.jobRef === jobRef)?.id ?? jobRef);
}

export function fromSiteInformationDto(dto: SiteInformationDto): SiteInfo & { siteAddress: string | undefined } {
  return {
    stakeholder: {
      role: { value: dto.contactRole ?? '' },
      name: { value: dto.contactName ?? '' },
      phone: { value: dto.contactPhone ?? '' },
      email: { value: dto.contactEmail ?? '' },
    },
    access: {
      parking: dto.parkingAvailable ? 'Yes' : 'No',
      accessWindow: dto.accessWindow ?? '',
      entryInstructions: { value: dto.entryAccessInstructions ?? '' },
      accessRequirements: dto.accessRequirements ?? '',
    },
    building: {
      name: dto.buildingName ?? '',
      type: lookupLabel(BUILDING_TYPES, dto.buildingType, dto.buildingTypeId),
      ground: lookupLabel(GROUND_CLASSES, dto.ground, dto.groundClassId),
    },
    surveyProgress: dto.surveyProgress ?? undefined,
    siteAddress: dto.siteAddress || undefined,
    rev: 0, // backend has no revision
  };
}

function toSiteInformationDto(info: Omit<SiteInfo, 'rev'>): SiteInformationDto {
  return {
    parkingAvailable: info.access.parking === 'Yes',
    accessWindow: info.access.accessWindow,
    entryAccessInstructions: info.access.entryInstructions.value,
    accessRequirements: info.access.accessRequirements,
    contactName: info.stakeholder.name.value,
    contactEmail: info.stakeholder.email.value,
    contactPhone: info.stakeholder.phone.value,
    contactRole: info.stakeholder.role.value,
    buildingName: info.building.name,
    buildingType: info.building.type,
    buildingTypeId: BUILDING_TYPES.find((entry) => entry.label === info.building.type)?.id ?? null,
    ground: info.building.ground,
    groundClassId: GROUND_CLASSES.find((entry) => entry.label === info.building.ground)?.id ?? null,
    surveyProgress: info.surveyProgress, // keep the stored progress when the form saves
  };
}

const SURVEYOR_STATUS: Record<Job['status'], SurveyorJobStatus> = {
  new: 'not_started',
  YetToAssign: 'not_started',
  assigned_teamlead: 'not_started',
  assigned_surveyor: 'not_started',
  in_progress: 'in_progress',
  returned: 'returned',
  submitted: 'submitted',
  pending_qc: 'submitted',
  approved: 'submitted',
};

/** Badge state from the outbox: anything failed -> failed, anything waiting -> pending, otherwise synced. */
async function outboxSyncState(job: Job, userId?: string): Promise<Job['syncStatus']> {
  if (!userId) return job.syncStatus;
  const { outboxRepo } = await import('@/data/repos/outboxRepo');
  const records = await outboxRepo.forJob(userId, job.jobRef ?? job.id);
  if (records.some((record) => record.status === 'failed')) return 'failed';
  if (records.length) return 'pending';
  return job.syncStatus === 'failed' ? 'failed' : 'synced';
}

async function toSurveyorJobSummary(job: Job, userId?: string): Promise<SurveyorJobSummary> {
  let status = SURVEYOR_STATUS[job.status];
  if (status === 'not_started' && userId) {
    const cached = await backendSurveyRepo.get(userId, job.jobRef ?? job.id);
    // The job endpoints can lag behind survey-start; a saved active session proves capture has begun.
    if (cached && String(cached.survey.jobId) === job.id &&
        cached.survey.status.replaceAll('_', '').toLowerCase() === 'inprogress') {
      status = 'in_progress';
    }
  }
  const lastSynced = await metaRepo.get<number>('sync:lastSyncedAt');
  return {
    jobRef: job.jobRef ?? job.id,
    siteName: job.siteName,
    address: job.address,
    status,
    scheduledDate: job.scheduledDate ?? '',
    latestSurveyorAssignedAt: job.surveyorAssignedAt,
    progress: null,
    sync: { state: await outboxSyncState(job, userId), lastSyncedAt: lastSynced ? new Date(lastSynced).toISOString() : job.updatedAt },
    returned: status === 'returned' ? { reason: job.comments ?? '', returnedAt: job.updatedAt, dataRetained: true } : null,
  };
}

// Response of POST /api/jobs/{jobId}/survey-sessions/{sessionId}/submit.
interface BackendSubmitResponse {
  submitted?: string;
  sessionId?: number;
  jobId?: number;
  status?: string;
  statusName?: string;
  submittedAt?: string;
}

export const NO_LOCAL_JOBS_MESSAGE =
  'You are offline. No previously loaded jobs are available. Please connect to the internet to load your assigned jobs.';

const jobPath = (jobRef: string) => `/jobs/${encodeURIComponent(jobRef)}`;

/** Outbox-only request options: `idempotencyKey` is sent as `Idempotency-Key` (and `clientRequestId` where the body is an object). */
export interface OutboxRequestExtra {
  idempotencyKey?: string;
  preserveSession?: boolean;
  /** Sees the record the server holds just before it is overwritten (used to detect changes made elsewhere). */
  inspectCurrent?: (current: SiteInformationDto | undefined) => void;
  /** Called with the PUT reply, only when it is the full, current record (see `isFullRecord`); otherwise not called. */
  onSaved?: (record: SiteInformationDto) => void;
}

/** Display reads of site information (Overview, form) are shared for this long; reads before a write never use them. */
const SITE_INFO_READ_TTL_MS = 5000;
const siteInformationPath = (jobId: string) => `/api/jobs/${jobId}/site-information`;
function forgetSiteInformation(jobId: string): void {
  forgetRequest(siteInformationPath(jobId));
  forgetRequest(siteInformationPath(encodeURIComponent(jobId)));
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A PUT reply is usable as the new server copy only if it is a whole record: it carries every field the record had
 * before the write, and every field just sent holds the value sent. Anything less (empty body, echo of a few fields,
 * a stale copy) is ignored and the caller reads the record instead.
 */
export function isFullRecord(
  reply: unknown, before: SiteInformationDto | undefined, sent: Record<string, unknown>,
): reply is SiteInformationDto {
  if (!before || !reply || typeof reply !== 'object' || Array.isArray(reply)) return false; // no earlier record: completeness can't be shown
  const record = reply as Record<string, unknown>;
  const ignored = new Set(['clientRequestId']);
  for (const [field, value] of Object.entries(sent)) {
    if (ignored.has(field)) continue;
    if (!(field in record) || !sameValue(record[field], value)) return false;
  }
  for (const field of Object.keys(before ?? {})) {
    if (!ignored.has(field) && !(field in record)) return false;
  }
  return true;
}

// All site-information read/merge/write operations share a per-job lock, including progress and the form.
// A GET failure must never fall back to an empty PUT, except when the resource genuinely does not exist.
const siteInformationWrites = new Map<string, Promise<unknown>>();
export function updateSiteInformation(
  jobId: string,
  dispatch: Parameters<typeof apiRequest>[1],
  changes: Record<string, unknown>,
  userId?: string,
  extra: OutboxRequestExtra = {},
) {
  const previous = siteInformationWrites.get(jobId) ?? Promise.resolve();
  const operation = previous.catch(() => undefined).then(async () => {
    const path = `/api/jobs/${jobId}/site-information`;
    const current = await apiRequest<SiteInformationDto>(
      path, dispatch, extra.preserveSession ? { method: 'GET', preserveSession: true } : undefined, userId,
    );
    if ('error' in current && current.error.status !== 404) return current;
    extra.inspectCurrent?.('error' in current ? undefined : current.data);
    const before = 'error' in current ? undefined : current.data;
    const body = {
      ...before, ...changes,
      ...(extra.idempotencyKey ? { clientRequestId: extra.idempotencyKey } : {}),
    };
    const result = await apiRequest<SiteInformationDto>(path, dispatch, {
      method: 'PUT',
      body,
      idempotencyKey: extra.idempotencyKey,
      preserveSession: extra.preserveSession,
    }, userId);
    forgetSiteInformation(jobId); // whatever the outcome, a stored read of this record may now be out of date
    if ('error' in result) return result;
    if (extra.onSaved && isFullRecord(result.data, before, body)) extra.onSaved(result.data);
    return { data: null };
  });
  siteInformationWrites.set(jobId, operation);
  void operation.finally(() => {
    if (siteInformationWrites.get(jobId) === operation) siteInformationWrites.delete(jobId);
  }).catch(() => undefined);
  return operation;
}

export type SaveAnswersArgs = {
  jobId: number;
  userId: string;
  sessionId: string;
  sectionId: number;
  cards: SurveyCardAnswers[];
  /** The local survey: used to confirm the save against the session's stored responses when the PUT reply is unusable. */
  base?: BackendSurvey;
};

/**
 * Rewrites "(Item 36 (CODE): reason)" in a backend validation error to name the section and question,
 * e.g. "(Section 4 "Entry": "Existing ICD / NTD at entry if present" [CODE]: reason)", so it is easy to debug.
 */
function describeFailedItems(error: ApiErrorShape, base: BackendSurvey | undefined, sectionId: number): ApiErrorShape {
  const sections = base?.sections ?? [];
  const sectionIndex = sections.findIndex((entry) => entry.id === sectionId);
  const section = sectionIndex >= 0 ? sections[sectionIndex] : undefined;
  const message = error.message.replace(/Item (\d+) \(([^)]*)\)/g, (_whole, rawId: string, code: string) => {
    const id = Number(rawId);
    const item = [...(section?.items ?? []), ...(section?.unitItems ?? []), ...(section?.floorItems ?? [])]
      .find((entry) => entry.id === id);
    const where = section ? `Section ${section.id} "${section.title}"` : `Section ${sectionId}`;
    return `${where}, question "${item?.prompt || `item ${id}`}" [${code}]`;
  });
  return message === error.message ? error : { ...error, message };
}

/** PUT one section's answers and confirm the server stored them. Shared by the RTK mutation and the outbox. */
export async function requestSaveBackendSurveyAnswers(
  { jobId, userId, sessionId, sectionId, cards, base }: SaveAnswersArgs,
  dispatch: Parameters<typeof apiRequest>[1],
  extra: Pick<OutboxRequestExtra, 'idempotencyKey' | 'preserveSession'> = {},
): Promise<{ data: BackendSurvey } | { error: ApiErrorShape }> {
  const result = await apiRequest<unknown>(
          `/api/jobs/${encodeURIComponent(String(jobId))}/survey-sessions/${encodeURIComponent(sessionId)}/answers`,    dispatch,
    {
      method: 'PUT',
      ...extra,
      // The API wants every item of the section; unanswered photo items go as value = null.
      body: cards.map((card) => ({
        ...card,
        answers: card.answers.map(({ photo, floorCode, ...answer }) => ({
          ...answer,
          ...(floorCode ? { floorId: floorCode } : {}),
          ...(floorCode && !answer.unitId ? { unitId: null } : {}),
          ...(photo ? { value: null } : {}),
        })),
      })),
    }, userId,
  );
  if ('error' in result) return { error: describeFailedItems(result.error, base, sectionId) };
  let survey = parseBackendSurvey(result.data);
  if (!survey || survey.jobId !== jobId || survey.sessionId !== sessionId) {
    // The PUT succeeded but its reply is not the survey we expect (an idempotent replay, a trimmed reply, ...).
    // With the local survey as the base, confirm against the session's stored responses instead of failing.
    if (!base || base.jobId !== jobId || base.sessionId !== sessionId) {
      return { error: { status: 422, message: 'The server returned an invalid or different survey after saving.' } };
    }
    survey = base;
  }
  const unconfirmedAnswers = (current: BackendSurvey) => cards.flatMap((card) => {
    const section = current.sections.find((entry) => entry.id === card.sectionId);
    if (!section) return card.answers;
    return card.answers.filter((answer) => {
      const scoped = section.savedAnswers?.find((savedAnswer) =>
        savedAnswer.itemId === answer.itemId &&
        savedAnswer.floorCode === answer.floorCode &&
        savedAnswer.unitId === answer.unitId);
      if (answer.floorCode || answer.unitId || (section.repeatPerFloor && answer.itemId === 4)) {
        // A blank, unflagged, note-less answer is not stored (or echoed) by the server, so no echo is expected.
        if (!scoped) return !!answer.value || answer.isFlagged || !!answer.note;
        const scopedItems = answer.unitId
          ? section.unitItems ?? section.items
          : section.code === 'INTERNAL_NETWORK'
            ? section.floorItems ?? []
            : section.floorItems ?? section.items;
        const question = scopedItems.find((entry) => entry.id === answer.itemId);
        const same = question?.answerType === 'YES_NO_NA' || question?.answerType === 'YES_NO'
          ? normalizeChoice(scoped.value) === normalizeChoice(answer.value)
          : scoped.value === answer.value;
        return !same || scoped.isFlagged !== answer.isFlagged || scoped.note !== answer.note;
      }
      const item = section.items.find((entry) => entry.id === answer.itemId);
      if (answer.photo) return !item || (item.note ?? '') !== answer.note;
      // "YES" and 'true' are the same Yes/No answer, so compare those in their normalised form.
      const same = item?.answerType === 'YES_NO_NA' || item?.answerType === 'YES_NO'
        ? normalizeChoice(item.responseValue ?? '') === normalizeChoice(answer.value)
        : (item?.responseValue ?? '') === answer.value;
      return !item || !same || item.isFlagged !== answer.isFlagged ||
        (item.note ?? '') !== answer.note;
    });
  });
  const unconfirmed = (current: BackendSurvey) => unconfirmedAnswers(current).length > 0;
  // The save response can omit stored values (e.g. answers made by another surveyor), so confirm against
  // the session's saved responses before treating the save as unconfirmed.
  if (unconfirmed(survey)) {
    const saved = await apiRequest<SessionResponsesDto>(
      `/api/jobs/${survey.jobId}/survey-sessions/${encodeURIComponent(survey.sessionId)}/responses`,
      dispatch, extra.preserveSession ? { method: 'GET', preserveSession: true } : undefined, userId,
    );
    if (!('error' in saved)) survey = mergeSessionResponses(survey, saved.data);
  }
  if (unconfirmed(survey)) {
    const section = survey.sections.find((entry) => entry.id === sectionId);
    const shown = (value: string | null | undefined) => (value ? `"${value.length > 40 ? `${value.slice(0, 40)}…` : value}"` : 'empty');
    const lines = unconfirmedAnswers(survey).slice(0, 3).map((answer) => {
      const question = [...(section?.items ?? []), ...(section?.floorItems ?? []), ...(section?.unitItems ?? [])]
        .find((entry) => entry.id === answer.itemId);
      const stored = section?.savedAnswers?.find((savedAnswer) =>
        savedAnswer.itemId === answer.itemId && savedAnswer.floorCode === answer.floorCode &&
        savedAnswer.unitId === answer.unitId)?.value ?? (answer.floorCode || answer.unitId ? undefined : question?.responseValue);
      const where = [answer.floorCode && `floor ${answer.floorCode}`, answer.unitId && `unit ${answer.unitId}`].filter(Boolean).join(', ');
      return `"${question?.prompt ?? `item ${answer.itemId}`}" [${question?.code ?? answer.itemId}]${where ? ` (${where})` : ''}: sent ${shown(answer.value)}, server has ${stored === undefined ? 'nothing' : shown(stored)}`;
    });
    const more = unconfirmedAnswers(survey).length - lines.length;
    return {
      error: {
        status: 422,
        message: `The server did not confirm the saved answers in Section ${sectionId}${section ? ` "${section.title}"` : ''}: ${lines.join('; ')}${more > 0 ? `; and ${more} more` : ''}.`,
      },
    };
  }
  return { data: survey };
}

async function loadSurveyOnline(
  jobRef: string, userId: string, dispatch: Parameters<typeof apiRequest>[1],
): Promise<{ data: BackendSurvey } | { error: ApiErrorShape }> {
    // The backend routes take the numeric job id, not the jobRef (a jobRef in the URL gives 404).
    const jobId = await resolveJobId(jobRef);
    const numericId = Number(jobId);
    if (!/^\d+$/.test(jobId) || !Number.isSafeInteger(numericId) || numericId <= 0) {
      return { error: { status: 422, message: 'A valid numeric job ID is required to load the survey.' } };
    }
    // The template is shared with the background download (which has just fetched it), so it is read once.
    const result = await apiRequest<unknown>(`/api/jobs/${jobId}/questionnaire`, dispatch,
      { method: 'GET', reuse: { ttlMs: TEMPLATE_TTL_MS } }, userId);
    if ('error' in result) return result;
    let payload = result.data;
    // GET /questionnaire returns the bare template (no session/answers): open the session and merge saved answers.
    if (payload && typeof payload === 'object' && !('sessionId' in payload)) {
      const started = await apiRequest<StartSurveyDto>(`/api/jobs/${jobId}/survey-start`, dispatch, {
        method: 'POST',
        body: numericId,
      }, userId);
      if ('error' in started) return started;
      const saved = await apiRequest<SessionResponsesDto>(
        `/api/jobs/${jobId}/survey-sessions/${encodeURIComponent(String(started.data.sessionId))}/responses`,
        dispatch, undefined, userId,
      );
      payload = buildSurvey(jobRef, started.data, payload as QuestionnaireDto,
        'error' in saved ? {} : saved.data ?? {});
    }
    const survey = parseBackendSurvey(payload);
    if (!survey || survey.jobRef !== jobRef) {
      return { error: { status: 422, message: 'The server returned an invalid survey or a different job.' } };
    }
    return { data: survey };
}

const isTempSession = (sessionId: string) => sessionId.startsWith('tmp:');

/** The survey from this device: the saved record, or — for a job never opened online — one built from the downloaded template. */
async function loadSurveyLocal(jobRef: string, userId: string): Promise<{ data: BackendSurvey } | { error: ApiErrorShape }> {
  const saved = await backendSurveyRepo.get(userId, jobRef);
  if (saved) return { data: saved.survey };
  const jobId = decodeURIComponent(await resolveJobId(jobRef));
  const template = await metaRepo.get<unknown>(`questionnaire:${jobId}`);
  const parsed = template && typeof template === 'object' && !('sessionId' in template) ? (template as QuestionnaireDto) : undefined;
  if (!parsed || !/^\d+$/.test(jobId)) {
    return { error: { status: 0, message: 'This survey has not been downloaded yet. Open the app once with a connection, then it will work offline.' } };
  }
  // Started offline: a temporary session id stands in until the queued survey-start is sent (the id map then remaps it).
  const tempSessionId = `tmp:${crypto.randomUUID()}`;
  const survey = parseBackendSurvey(buildSurvey(jobRef, {
    jobId: Number(jobId), status: 'InProgress', sessionId: tempSessionId, startedAt: new Date().toISOString(), resumed: false,
  }, parsed, {}));
  if (!survey) return { error: { status: 422, message: 'The downloaded survey template is not valid.' } };
  await backendSurveyRepo.receive(userId, jobRef, survey);
  const { queueSurveyStart, kickSync } = await import('@/features/survey/sync/outboxClient');
  await queueSurveyStart(jobRef, tempSessionId);
  kickSync(jobRef);
  return { data: survey };
}

export const surveyorApi = createApi({
  reducerPath: 'surveyorApi',
  baseQuery: fakeBaseQuery<ApiErrorShape>(),
  tagTypes: ['SurveyorJobs', 'SurveyorJob', 'Runbook', 'SiteInfo'],
  endpoints: (builder) => ({
    getBackendSurvey: builder.query<BackendSurvey, { jobRef: string; userId: string }>({
      async queryFn({ jobRef, userId }, { dispatch }) {
        const local = await backendSurveyRepo.get(userId, jobRef);
        // A survey begun offline keeps its temporary session until the queued start is sent; asking the server to start
        // another one now would orphan the answers already saved here.
        if ((local && isTempSession(local.survey.sessionId)) || !isNetworkAvailable()) {
          if (local && isTempSession(local.survey.sessionId) && isNetworkAvailable()) {
            const { kickSync } = await import('@/features/survey/sync/outboxClient');
            kickSync(jobRef);
          }
          return loadSurveyLocal(jobRef, userId);
        }
        const online = await loadSurveyOnline(jobRef, userId, dispatch);
        if ('error' in online && online.error.status === 0) return loadSurveyLocal(jobRef, userId);
        return online;
      },
    }),

    // Saves the survey progress (%) into the job's site information (backend field `surveyProgress`) so Managers
    // and Team Leads can read it from GET /api/jobs/{jobId}/site-information. Best effort: callers ignore failures.
    saveSurveyProgress: builder.mutation<null, { jobRef: string; percent: number }>({
      // Local first: the percentage is stored and queued; it reaches the server whenever the outbox next runs.
      async queryFn({ jobRef, percent }) {
        const { queueProgress, kickSyncAndWait, trackQueueing } = await import('@/features/survey/sync/outboxClient');
        // Queued as before; the sync handler skips the request when the server already confirmed this percent.
        await trackQueueing((async () => {
          const jobId = decodeURIComponent(await resolveJobId(jobRef));
          await siteInfoStore.applyLocal(jobId, { surveyProgress: percent });
          await queueProgress(jobRef, percent);
        })());
        await kickSyncAndWait(jobRef);
        return { data: null };
      },
    }),

    saveFloorConfiguration: builder.mutation<null, {
      jobRef: string; userId: string; configuration: SaveFloorConfigurationRequest;
    }>({
      async queryFn({ jobRef, userId, configuration }, { dispatch }) {
        const { jobid, basementLevels, floorsAboveGround } = configuration;
        if (!Number.isSafeInteger(jobid) || jobid <= 0 ||
            !Number.isSafeInteger(basementLevels) || basementLevels < 0 ||
            !Number.isSafeInteger(floorsAboveGround) || floorsAboveGround < 0) {
          return { error: { status: 422, message: 'A valid job ID and non-negative integer floor counts are required.' } };
        }
        if (Number(await resolveJobId(jobRef)) !== jobid) {
          return { error: { status: 422, message: 'The floor configuration job ID does not match the selected job.' } };
        }
        return updateSiteInformation(String(jobid), dispatch, { jobid, basementLevels, floorsAboveGround }, userId);
      },
      invalidatesTags: (_result, error, { jobRef }) => error ? [] : [{ type: 'SiteInfo', id: jobRef }],
    }),

    saveBackendSurveyAnswers: builder.mutation<BackendSurvey, {
      jobId: number;
      userId: string;
      sessionId: string;
      sectionId: number;
      cards: SurveyCardAnswers[];
    }>({
      queryFn: (args, { dispatch }) => requestSaveBackendSurveyAnswers(args, dispatch),
    }),

    // POST /api/jobs/{jobId}/survey-sessions/{sessionId}/submit - hands the job over to the surveyor's team lead.
    submitBackendSurvey: builder.mutation<BackendSubmitResponse, { jobId: number; sessionId: string; userId: string; jobRef: string }>({
      async queryFn({ jobId, sessionId, userId }, { dispatch }) {
        return apiRequest<BackendSubmitResponse>(
          `/api/jobs/${encodeURIComponent(String(jobId))}/survey-sessions/${encodeURIComponent(sessionId)}/submit`,
          dispatch,
          { method: 'POST' },
          userId,
        );
      },
      invalidatesTags: (_r, _e, { jobRef }) => ['SurveyorJobs', { type: 'SurveyorJob', id: jobRef }],
    }),

    getSurveyorJobs: builder.query<GetSurveyorJobsResponse, { status?: SurveyorJobStatus } | void>({
      // Reuses baseApi's getJobs (GET /api/jobs, auth, local merge) and maps its Jobs to the Surveyor shape.
      // The status filter is applied client-side by MyJobsPage, so no server-side status is sent.
      // Offline (or when the server cannot be reached) the jobs already saved in Dexie are used instead.
      async queryFn(_arg, { dispatch }) {
        const res = isNetworkAvailable()
          ? await dispatch(baseApi.endpoints.getJobs.initiate(undefined, { forceRefetch: true }))
          : undefined;
        const failure = res?.error as ApiErrorShape | undefined;
        let jobs: Job[];
        if (res?.data) jobs = res.data.jobs;
        else if (!res || failure?.status === 0) {
          jobs = await jobsRepo.getAll();
          if (!jobs.length) {
            return { error: { status: 0, message: NO_LOCAL_JOBS_MESSAGE } };
          }
        } else return { error: failure ?? { status: 0, message: 'Jobs could not be loaded.' } };
        const session = await authRepo.get();
        return {
          data: {
            assignedTo: { userId: session?.userId ?? '', name: session?.name ?? '' },
            // Submitted jobs are out of the surveyor's hands, regardless of the API's status spelling.
            jobs: await Promise.all(jobs.filter((job) =>
              job.status !== 'submitted' && job.status !== 'pending_qc' && job.status !== 'approved')
              .map((job) => toSurveyorJobSummary(job, session?.userId))),
          },
        };
      },
      providesTags: ['SurveyorJobs'],
    }),

    getSurveyorJob: builder.query<SurveyorJobDetail, string>({
      // Reuses baseApi's getJob (GET /api/job/{id}) and maps the Job to the Surveyor detail shape.
      async queryFn(jobRef, { dispatch }) {
        const local = (await jobsRepo.getAll()).find((entry) => entry.jobRef === jobRef);
        const res = isNetworkAvailable()
          ? await dispatch(baseApi.endpoints.getJob.initiate(local?.id ?? jobRef, { forceRefetch: true }))
          : undefined;
        const failure = res?.error as ApiErrorShape | undefined;
        let job: Job | undefined = res?.data;
        if (!job && (!res || failure?.status === 0)) job = local;
        if (!job) return { error: failure ?? { status: 404, message: 'Job not found.' } };
        const session = await authRepo.get();
        const summary = await toSurveyorJobSummary(job, session?.userId);
        // A location pinned on the map is stored in site information and wins over the job's original coordinates.
        // The device copy comes first (it holds a pin that has not synced yet); the server only refreshes it.
        const stored = await siteInfoStore.read(job.id);
        let pinnedSite: SiteInformationDto | undefined = stored?.dto;
        if (res?.data) {
          const pinned = await apiRequest<SiteInformationDto>(
            `/api/jobs/${await resolveJobId(jobRef)}/site-information`,
            dispatch,
            { method: 'GET', preserveSession: true, reuse: { ttlMs: SITE_INFO_READ_TTL_MS } },
          );
          if (!('error' in pinned) && !stored) pinnedSite = pinned.data;
        }
        const hasPin = typeof pinnedSite?.latitude === 'number' && typeof pinnedSite.longitude === 'number';
        return {
          data: {
            jobRef: summary.jobRef,
            siteName: summary.siteName,
            address: (hasPin && (localPinnedAddress(jobRef) || pinnedSite?.siteAddress))
              || summary.address,
            status: summary.status,
            scheduledDate: summary.scheduledDate,
            assignedTo: session?.name ?? '',
            location: {
              latitude: (hasPin ? pinnedSite?.latitude : job.latitude) ?? 0,
              longitude: (hasPin ? pinnedSite?.longitude : job.longitude) ?? 0,
              confirmed: confirmedLocally(summary.jobRef), // the backend has no "confirmed" flag yet
              accuracyM: 0,
            },
            sync: summary.sync,
            returned: summary.returned,
            comments: job.siteDetails?.notes || job.comments || undefined,
            surveyStarted: summary.status !== 'not_started',
          },
        };
      },
      providesTags: (_r, _e, jobRef) => [{ type: 'SurveyorJob', id: jobRef }],
    }),

    confirmSiteLocation: builder.mutation<ConfirmSiteLocationResponse, ConfirmSiteLocationRequest>({
      // Frontend-only for now: the backend has no surveyor-allowed confirm endpoint, so the confirmation is
      // remembered on this device (see confirmedLocally) and nothing is sent to the server.
      queryFn: ({ jobRef }) => {
        const confirmedAt = new Date().toISOString();
        try {
          localStorage.setItem(`${CONFIRMED_KEY}${jobRef}`, confirmedAt);
        } catch {
          /* storage unavailable: confirmation lasts for this session only */
        }
        return { data: { confirmed: true as const, confirmedAt } };
      },
      invalidatesTags: (_r, _e, { jobRef }) => [{ type: 'SurveyorJob', id: jobRef }],
    }),

    getSiteInfo: builder.query<GetSiteInfoResponse, string>({
      // Dexie is the source of truth: the form shows the device copy, and the server only refreshes it
      // (a refresh never overwrites an edit that is still queued).
      async queryFn(jobRef, { dispatch }) {
        const options = { parking: PARKING_OPTIONS, buildingType: BUILDING_TYPE_OPTIONS, ground: GROUND_OPTIONS };
        const encodedId = await resolveJobId(jobRef);
        const jobId = decodeURIComponent(encodedId);
        const stored = await siteInfoStore.read(jobId);
        const fromDevice = () => ({ data: { siteInfo: fromSiteInformationDto(stored?.dto ?? {}), options } });

        // Offline: no request at all. Show the saved copy, or an empty form when nothing has been downloaded yet.
        // Edits are queued in the outbox and sync when the connection returns.
        if (!isNetworkAvailable()) return fromDevice();

        const res = await apiRequest<SiteInformationDto>(
          `/api/jobs/${encodedId}/site-information`, dispatch, { method: 'GET', reuse: { ttlMs: SITE_INFO_READ_TTL_MS } },
        );
        if ('error' in res) {
          // Server unreachable (status 0): fall back to the device copy instead of failing the page.
          if (res.error.status === 0 && stored) return fromDevice();
          // 404 = nothing saved yet for this job: show an empty form for the surveyor to fill in.
          if (res.error.status !== 404) return res;
          return { data: { siteInfo: fromSiteInformationDto(stored?.dto ?? {}), options } };
        }
        // Refresh the device copy; a queued local edit stays on top of what the server returned.
        const { outboxRepo } = await import('@/data/repos/outboxRepo');
        const session = await authRepo.get();
        const queued = session
          ? (await outboxRepo.forJob(session.userId, jobRef)).some((entry) => ['siteInfo', 'location', 'progress'].includes(entry.entityType))
          : false;
        const saved = await siteInfoStore.saveFromServer(jobId, res.data, queued);
        return { data: { siteInfo: fromSiteInformationDto(saved.dto), options } };
      },
      providesTags: (_r, _e, jobRef) => [{ type: 'SiteInfo', id: jobRef }],
    }),

    saveSiteInfo: builder.mutation<SaveSiteInfoResponse, SaveSiteInfoRequest>({
      // Local first: saved to the device and queued, so it never waits for (or fails because of) the network.
      async queryFn({ jobRef, siteInfo }) {
        const { queueSiteInfo, kickSyncAndWait, trackQueueing } = await import('@/features/survey/sync/outboxClient');
        await trackQueueing((async () => {
          const jobId = decodeURIComponent(await resolveJobId(jobRef));
          const changes = toSiteInformationDto(siteInfo);
          // Progress belongs to the live runbook, not to the form's potentially stale snapshot.
          delete changes.surveyProgress;
          await siteInfoStore.applyLocal(jobId, changes);
          await queueSiteInfo(jobRef, jobId, { ...changes });
        })());
        await kickSyncAndWait(jobRef);
        return { data: { rev: 0, savedAt: new Date().toISOString() } };
      },
      invalidatesTags: (_r, _e, { jobRef }) => [{ type: 'SiteInfo', id: jobRef }],
    }),

    // Saves the marker position dragged on the map into site information (PUT /api/jobs/{jobId}/site-information).
    saveSiteLocation: builder.mutation<null, { jobRef: string; latitude: number; longitude: number }>({
      async queryFn({ jobRef, latitude, longitude }, { dispatch }) {
        const path = `/api/jobs/${await resolveJobId(jobRef)}/site-information`;
        // Read before write: never a stored or shared answer, so another person's change is not overwritten.
        const current = await apiRequest<SiteInformationDto>(path, dispatch, { method: 'GET' });
        // 404 = nothing saved yet: the PUT then creates the record with only the location.
        if ('error' in current && current.error.status !== 404) return current;
        const before = 'error' in current ? undefined : current.data;
        const body = { ...before, latitude, longitude };
        const res = await apiRequest<SiteInformationDto>(path, dispatch, { method: 'PUT', body });
        forgetRequest(path);
        if ('error' in res) return res;
        // A 200 does not prove the server stored the coordinates (it may ignore fields it does not accept).
        // The reply proves it when it is the full record; otherwise read back.
        const saved = isFullRecord(res.data, before, body) ? { data: res.data } : await apiRequest<SiteInformationDto>(path, dispatch, { method: 'GET' });
        if ('data' in saved && (typeof saved.data.latitude !== 'number' || typeof saved.data.longitude !== 'number' ||
            Math.abs(saved.data.latitude - latitude) > 1e-6 || Math.abs(saved.data.longitude - longitude) > 1e-6)) {
          return { error: { status: 422, message: 'The server accepted the request but did not store the new coordinates.' } };
        }
        return { data: null };
      },
      // Show the new coordinates everywhere straight away; roll back if the local save fails.
      async onQueryStarted({ jobRef, latitude, longitude }, { dispatch, queryFulfilled }) {
        const patch = dispatch(surveyorApi.util.updateQueryData('getSurveyorJob', jobRef, (job) => {
          job.location.latitude = latitude;
          job.location.longitude = longitude;
        }));
        try {
          await queryFulfilled;
        } catch {
          patch.undo();
        }
      },
      // Also refresh site information, which carries the address derived from the new pin.
      invalidatesTags: (_r, _e, { jobRef }) => [{ type: 'SurveyorJob', id: jobRef }, { type: 'SiteInfo', id: jobRef }],
    }),

    recommendBfd: builder.mutation<RecommendBfdResponse, RecommendBfdRequest>({
      queryFn: ({ jobRef, answers }) =>
        surveyorRequest<RecommendBfdResponse>({
          method: 'POST',
          path: `${jobPath(jobRef)}/bfd/recommend`,
          body: { answers },
        }),
    }),

    getBom: builder.query<GetBomResponse, string>({
      queryFn: (jobRef) => surveyorRequest<GetBomResponse>({ method: 'GET', path: `${jobPath(jobRef)}/bom` }),
      providesTags: (_r, _e, jobRef) => [{ type: 'Runbook', id: jobRef }],
    }),

    // Sign-off then submit. A failed sign-off never reaches submit.
    submitSurvey: builder.mutation<SubmitSurveyResponse, SubmitSurveyRequest>({
      queryFn: async ({ jobRef, clientRequestId, signoff }) => {
        const signed = await surveyorRequest<unknown>({
          method: 'POST',
          path: `${jobPath(jobRef)}/signoff`,
          body: { clientRequestId, ...signoff },
        });
        if ('error' in signed) return signed;
        return surveyorRequest<SubmitSurveyResponse>({
          method: 'POST',
          path: `${jobPath(jobRef)}/submit`,
          body: { clientRequestId },
        });
      },
      invalidatesTags: (_r, _e, { jobRef }) => ['SurveyorJobs', { type: 'SurveyorJob', id: jobRef }],
    }),

    getRunbookConfig: builder.query<RunbookConfig, void>({
      queryFn: () => surveyorRequest<RunbookConfig>({ method: 'GET', path: '/config/runbook' }),
    }),

    startSurvey: builder.mutation<StartSurveyDto, { jobRef: string; userId?: string }>({
      async queryFn({ jobRef, userId }, { dispatch }) {
        const jobId = await resolveJobId(jobRef);
        const numericId = Number(jobId);
        if (!/^\d+$/.test(jobId) || !Number.isSafeInteger(numericId) || numericId <= 0) {
          return { error: { status: 422, message: 'A valid numeric job ID is required to start the survey.' } };
        }
        return apiRequest<StartSurveyDto>(`/api/jobs/${jobId}/survey-start`, dispatch, {
          method: 'POST',
          body: numericId,
        }, userId);
      },
      invalidatesTags: (_r, _e, { jobRef }) => ['SurveyorJobs', { type: 'SurveyorJob', id: jobRef }],
    }),

    getRunbook: builder.query<Runbook, string>({
      queryFn: (jobRef) => surveyorRequest<Runbook>({ method: 'GET', path: `${jobPath(jobRef)}/runbook` }),
      providesTags: (_r, _e, jobRef) => [{ type: 'Runbook', id: jobRef }],
    }),

    // Section saves are autosave drafts: no refetch, the UI already holds the latest data.
    saveRunbookSection: builder.mutation<SaveSectionResponse, SaveSectionRequest>({
      queryFn: ({ jobRef, key, ...body }) =>
        surveyorRequest<SaveSectionResponse>({
          method: 'PUT',
          path: `${jobPath(jobRef)}/runbook/sections/${key}`,
          body: { key, ...body },
        }),
    }),

    confirmRunbookSection: builder.mutation<ConfirmSectionResponse, ConfirmSectionRequest>({
      queryFn: ({ jobRef, key, ...body }) =>
        surveyorRequest<ConfirmSectionResponse>({
          method: 'POST',
          path: `${jobPath(jobRef)}/runbook/sections/${key}/confirm`,
          body: { key, ...body },
        }),
      invalidatesTags: (_r, _e, { jobRef }) => [{ type: 'Runbook', id: jobRef }],
    }),

    uploadMedia: builder.mutation<UploadMediaResponse, UploadMediaRequest>({
      queryFn: ({ jobRef, meta, file }) =>
        surveyorRequest<UploadMediaResponse>({
          method: 'POST',
          path: `${jobPath(jobRef)}/media`,
          multipart: { fileField: 'file', file, jsonField: 'meta', json: meta },
        }),
    }),

    // Real backend: POST /api/jobs/{jobId}/survey-sessions/{sessionId}/media (multipart; file part last).
    uploadSurveyMedia: builder.mutation<SurveyMediaDto, UploadSurveyMediaRequest>({
      async queryFn({ jobId, sessionId, itemId, floorId, unitId, kind = 'PHOTO', metadata, file }, { dispatch }) {
        const form = new FormData();
        form.append('itemId', String(itemId));
        form.append('kind', kind);
        if (floorId !== undefined) form.append('floorId', String(floorId));
        if (unitId !== undefined) form.append('unitId', String(unitId));
        if (metadata) form.append('metadata', JSON.stringify(metadata));
        form.append('file', file, file.type === 'image/png' ? 'photo.png' : 'photo.jpg');
        return apiRequest<SurveyMediaDto>(
          `/api/jobs/${encodeURIComponent(String(jobId))}/survey-sessions/${encodeURIComponent(String(sessionId))}/media`,
          dispatch,
          { method: 'POST', body: form },
        );
      },
    }),

    saveMediaMarkup: builder.mutation<SaveMarkupResponse, SaveMarkupRequest>({
      queryFn: ({ jobRef, mediaId, markedFile, markup, clientRequestId }) =>
        surveyorRequest<SaveMarkupResponse>({
          method: 'PUT',
          path: `${jobPath(jobRef)}/media/${encodeURIComponent(mediaId)}/markup`,
          multipart: {
            fileField: 'markedFile',
            file: markedFile,
            jsonField: 'markup',
            json: { clientRequestId, ...markup },
          },
        }),
    }),
  }),
});

export const {
  useGetBackendSurveyQuery,
  useSaveSurveyProgressMutation,
  useSaveFloorConfigurationMutation,
  useSaveBackendSurveyAnswersMutation,
  useSubmitBackendSurveyMutation,
  useGetSurveyorJobsQuery,
  useGetSurveyorJobQuery,
  useConfirmSiteLocationMutation,
  useGetSiteInfoQuery,
  useSaveSiteInfoMutation,
  useSaveSiteLocationMutation,
  useRecommendBfdMutation,
  useGetBomQuery,
  useSubmitSurveyMutation,
  useGetRunbookConfigQuery,
  useStartSurveyMutation,
  useGetRunbookQuery,
  useSaveRunbookSectionMutation,
  useConfirmRunbookSectionMutation,
  useUploadMediaMutation,
  useUploadSurveyMediaMutation,
  useSaveMediaMarkupMutation,
} = surveyorApi;

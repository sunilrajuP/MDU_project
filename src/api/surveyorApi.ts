
​// Surveyor RTK Query API. Same pattern as baseApi (fakeBaseQuery + queryFn), but all I/O goes through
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
import { reverseGeocode } from './addressApi';
import { localPinnedAddress, storePinnedAddress } from './pinnedAddress';
import { authRepo } from '@/data/repos/authRepo';
import { jobsRepo } from '@/data/repos/jobsRepo';
import type { Job } from '@/types/domain';
import { normalizeChoice, parseBackendSurvey, parseChoiceOptions, parseItemOptions, type BackendSurvey, type SurveyAnswer, type SurveyCardAnswers } from '@/types/backendSurvey';

// Backend site-information DTO (GET/PUT /api/jobs/{jobId}/site-information).
interface SiteInformationDto {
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
interface StartSurveyDto {
  jobId: number;
  status: string;
  sessionId: string | number;
  startedAt: string;
  resumed: boolean;
}

// Response of GET /api/jobs/{jobId}/questionnaire (the job's question template; assumed same shape as GET /api/questionnaire).
interface QuestionnaireDto {
  sections: {
    id: number;
    code: string;
    title: string;
    sortOrder: number;
    repeatPerFloor: boolean;
    isCompleted?: boolean;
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
function buildSurvey(jobRef: string, started: StartSurveyDto, questionnaire: QuestionnaireDto, dto: SessionResponsesDto): unknown {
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
      const unitItems = section.unitQuestions?.map((question) => buildItem(question));
      const floorItems = section.floorQuestions?.map((question) => buildItem(question));
      // The backend's isCompleted wins. Only when neither response carries it, derive it from the required answers.
      const completed = dto.sections?.find((entry) => entry.id === section.id)?.isCompleted ?? section.isCompleted;
      const required = items.filter((item) => item.isRequired &&
        ['TEXT', 'YES_NO', 'YES_NO_NA', 'DROPDOWN'].includes(item.answerType));
      return {
        id: section.id,
        code: section.code,
        title: section.title,
        sortOrder: section.sortOrder,
        repeatPerFloor: section.repeatPerFloor,
        isCompleted: completed ?? (!section.repeatPerFloor && required.length > 0 && required.every((item) => item.isAnswered)),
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
interface SessionResponsesDto {
  jobStatus?: string | null;
  submittedAt?: string | null;
  sections?: { id: number; isCompleted?: boolean }[];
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

// Answers are sent with the floor code as `floorId`, so it can come back under either name.
const floorCodeOf = (response: { floorCode?: string | null; floorId?: number | string | null }) =>
  response.floorCode || (typeof response.floorId === 'string' ? response.floorId : undefined);

function toSurveyAnswer(response: NonNullable<SessionResponsesDto['responses']>[number]): SurveyAnswer {
  return {
    itemId: response.itemId,
    value: response.value ?? '',
    isFlagged: response.isFlagged ?? false,
    note: response.note ?? '',
    ...(floorCodeOf(response) ? { floorCode: floorCodeOf(response) } : {}),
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
    if (floorCodeOf(response) || response.unitId || response.itemId === 4) {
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
        if (!response || item.responseValue) return item;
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
async function resolveJobId(jobRef: string): Promise<string> {
  const jobs = await jobsRepo.getAll();
  return encodeURIComponent(jobs.find((job) => job.jobRef === jobRef)?.id ?? jobRef);
}

function fromSiteInformationDto(dto: SiteInformationDto): SiteInfo {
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
  overdue: 'not_started',
};

function toSurveyorJobSummary(job: Job): SurveyorJobSummary {
  const status = SURVEYOR_STATUS[job.status];
  return {
    jobRef: job.jobRef ?? job.id,
    siteName: job.siteName,
    address: job.address,
    status,
    overdue: job.status === 'overdue',
    scheduledDate: job.scheduledDate ?? '',
    latestSurveyorAssignedAt: job.surveyorAssignedAt,
    progress: null,
    sync: { state: job.syncStatus, lastSyncedAt: job.updatedAt },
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

/** The `isCompleted` flags in a save response for this session, read even when the rest of it fails validation. */
function completionFlags(value: unknown, jobId: number, sessionId: string): Record<number, boolean> {
  const survey = value as { jobId?: unknown; sessionId?: unknown; sections?: unknown } | null;
  if (survey?.jobId !== jobId || String(survey.sessionId) !== sessionId || !Array.isArray(survey.sections)) return {};
  return Object.fromEntries((survey.sections as ({ id?: unknown; isCompleted?: unknown } | null)[]).flatMap((section) =>
    typeof section?.id === 'number' && typeof section.isCompleted === 'boolean' ? [[section.id, section.isCompleted]] : []));
}

const jobPath = (jobRef: string) => `/jobs/${encodeURIComponent(jobRef)}`;

// All site-information read/merge/write operations share a per-job lock, including progress and the form.
// A GET failure must never fall back to an empty PUT, except when the resource genuinely does not exist.
const siteInformationWrites = new Map<string, Promise<unknown>>();
function updateSiteInformation(
  jobId: string,
  dispatch: Parameters<typeof apiRequest>[1],
  changes: Record<string, unknown>,
  userId?: string,
) {
  const previous = siteInformationWrites.get(jobId) ?? Promise.resolve();
  const operation = previous.catch(() => undefined).then(async () => {
    const path = `/api/jobs/${jobId}/site-information`;
    const current = await apiRequest<SiteInformationDto>(path, dispatch, undefined, userId);
    if ('error' in current && current.error.status !== 404) return current;
    const result = await apiRequest<SiteInformationDto>(path, dispatch, {
      method: 'PUT',
      body: { ...('error' in current ? {} : current.data), ...changes },
    }, userId);
    return 'error' in result ? result : { data: null };
  });
  siteInformationWrites.set(jobId, operation);
  void operation.finally(() => {
    if (siteInformationWrites.get(jobId) === operation) siteInformationWrites.delete(jobId);
  }).catch(() => undefined);
  return operation;
}

export const surveyorApi = createApi({
  reducerPath: 'surveyorApi',
  baseQuery: fakeBaseQuery<ApiErrorShape>(),
  tagTypes: ['SurveyorJobs', 'SurveyorJob', 'Runbook', 'SiteInfo'],
  endpoints: (builder) => ({
    getBackendSurvey: builder.query<BackendSurvey, { jobRef: string; userId: string }>({
      async queryFn({ jobRef, userId }, { dispatch }) {
        // The backend routes take the numeric job id, not the jobRef (a jobRef in the URL gives 404).
        const jobId = await resolveJobId(jobRef);
        const numericId = Number(jobId);
        if (!/^\d+$/.test(jobId) || !Number.isSafeInteger(numericId) || numericId <= 0) {
          return { error: { status: 422, message: 'A valid numeric job ID is required to load the survey.' } };
        }
        const result = await apiRequest<unknown>(`/api/jobs/${jobId}/questionnaire`, dispatch, undefined, userId);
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
      },
    }),

    // Saves the survey progress (%) into the job's site information (backend field `surveyProgress`) so Managers
    // and Team Leads can read it from GET /api/jobs/{jobId}/site-information. Best effort: callers ignore failures.
    saveSurveyProgress: builder.mutation<null, { jobRef: string; percent: number }>({
      async queryFn({ jobRef, percent }, { dispatch }) {
        return updateSiteInformation(await resolveJobId(jobRef), dispatch, { surveyProgress: percent });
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
      async queryFn({ jobId, userId, sessionId, cards }, { dispatch }) {
        const result = await apiRequest<unknown>(
          `/api/jobs/${encodeURIComponent(String(jobId))}/survey-sessions/${encodeURIComponent(sessionId)}/answers`,
          dispatch,
          {
            method: 'PUT',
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
        if ('error' in result) return result;
        // A rejected save keeps its answers pending, but the backend's section status still has to reach the screen.
        const rejected = (message: string) => ({
          error: { status: 422, message, completion: completionFlags(result.data, jobId, sessionId) } as ApiErrorShape,
        });
        let survey = parseBackendSurvey(result.data);
        if (!survey || survey.jobId !== jobId || survey.sessionId !== sessionId) {
          return rejected('The server returned an invalid or different survey after saving.');
        }
        const unconfirmed = (current: BackendSurvey) => cards.some((card) => {
          const section = current.sections.find((entry) => entry.id === card.sectionId);
          return !section || card.answers.some((answer) => {
            const scoped = section.savedAnswers?.find((savedAnswer) =>
              savedAnswer.itemId === answer.itemId &&
              savedAnswer.floorCode === answer.floorCode &&
              savedAnswer.unitId === answer.unitId);
            if (answer.floorCode || answer.unitId || (section.repeatPerFloor && answer.itemId === 4)) {
              if (!scoped) return true;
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
        // The save response can omit stored values (e.g. answers made by another surveyor), so confirm against
        // the session's saved responses before treating the save as unconfirmed.
        if (unconfirmed(survey)) {
          const saved = await apiRequest<SessionResponsesDto>(
            `/api/jobs/${survey.jobId}/survey-sessions/${encodeURIComponent(survey.sessionId)}/responses`,
            dispatch, undefined, userId,
          );
          if (!('error' in saved)) survey = mergeSessionResponses(survey, saved.data);
        }
        if (unconfirmed(survey)) {
          return rejected('The server did not confirm the saved answers.');
        }
        return { data: survey };
      },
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
      async queryFn(_arg, { dispatch }) {
        const res = await dispatch(baseApi.endpoints.getJobs.initiate(undefined, { forceRefetch: true }));
        if (res.error || !res.data) {
          return { error: (res.error as ApiErrorShape) ?? { status: 0, message: 'Jobs could not be loaded.' } };
        }
        const session = await authRepo.get();
        return {
          data: {
            assignedTo: { userId: session?.userId ?? '', name: session?.name ?? '' },
            // Submitted jobs are out of the surveyor's hands, regardless of the API's status spelling.
            jobs: res.data.jobs.filter((job) =>
              job.status !== 'submitted' && job.status !== 'pending_qc' && job.status !== 'approved')
              .map(toSurveyorJobSummary),
          },
        };
      },
      providesTags: ['SurveyorJobs'],
    }),

    getSurveyorJob: builder.query<SurveyorJobDetail, string>({
      // Reuses baseApi's getJob (GET /api/job/{id}) and maps the Job to the Surveyor detail shape.
      async queryFn(jobRef, { dispatch }) {
        const local = (await jobsRepo.getAll()).find((entry) => entry.jobRef === jobRef);
        const res = await dispatch(baseApi.endpoints.getJob.initiate(local?.id ?? jobRef, { forceRefetch: true }));
        if (res.error || !res.data) {
          return { error: (res.error as ApiErrorShape) ?? { status: 404, message: 'Job not found.' } };
        }
        const job = res.data;
        const session = await authRepo.get();
        const summary = toSurveyorJobSummary(job);
        // A location pinned on the map is stored in site information and wins over the job's original coordinates.
        const pinned = await apiRequest<SiteInformationDto>(
          `/api/jobs/${await resolveJobId(jobRef)}/site-information`,
          dispatch,
        );
        const pinnedSite = 'error' in pinned ? undefined : pinned.data;
        const hasPin = typeof pinnedSite?.latitude === 'number' && typeof pinnedSite.longitude === 'number';
        return {
          data: {
            jobRef: summary.jobRef,
            siteName: summary.siteName,
            address: (hasPin && (localPinnedAddress(jobRef) || pinnedSite?.siteAddress))
              || summary.address,
            status: summary.status,
            overdue: summary.overdue,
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
      // Real backend: GET /api/jobs/{jobId}/site-information (flat DTO mapped to the UI shape).
      async queryFn(jobRef, { dispatch }) {
        const res = await apiRequest<SiteInformationDto>(
          `/api/jobs/${await resolveJobId(jobRef)}/site-information`,
          dispatch,
        );
        // 404 = nothing saved yet for this job: show an empty form for the surveyor to fill in.
        if ('error' in res && res.error.status !== 404) return res;
        const dto = 'error' in res ? {} : res.data;
        const siteInfo = fromSiteInformationDto(dto);
        siteInfo.siteAddress = localPinnedAddress(jobRef) ?? siteInfo.siteAddress;
        return { data: { siteInfo, options: { parking: PARKING_OPTIONS, buildingType: BUILDING_TYPE_OPTIONS, ground: GROUND_OPTIONS } } };
      },
      providesTags: (_r, _e, jobRef) => [{ type: 'SiteInfo', id: jobRef }],
    }),

    saveSiteInfo: builder.mutation<SaveSiteInfoResponse, SaveSiteInfoRequest>({
      // Real backend: PUT /api/jobs/{jobId}/site-information.
      async queryFn({ jobRef, siteInfo }, { dispatch }) {
        const changes = toSiteInformationDto(siteInfo);
        // Progress belongs to the live runbook, not to the form's potentially stale snapshot.
        delete changes.surveyProgress;
        // updateSiteInformation reads the stored record and merges, so the map-pinned latitude/longitude survive a form save.
        const res = await updateSiteInformation(await resolveJobId(jobRef), dispatch, { ...changes });
        if ('error' in res) return res;
        return { data: { rev: 0, savedAt: new Date().toISOString() } };
      },
      invalidatesTags: (_r, _e, { jobRef }) => [{ type: 'SiteInfo', id: jobRef }],
    }),

    // Saves the marker position dragged on the map into site information (PUT /api/jobs/{jobId}/site-information).
    saveSiteLocation: builder.mutation<null, { jobRef: string; latitude: number; longitude: number }>({
      async queryFn({ jobRef, latitude, longitude }, { dispatch }) {
        const path = `/api/jobs/${await resolveJobId(jobRef)}/site-information`;
        const current = await apiRequest<SiteInformationDto>(path, dispatch);
        // 404 = nothing saved yet: the PUT then creates the record with only the location.
        if ('error' in current && current.error.status !== 404) return current;
        const dto = 'error' in current ? {} : current.data;
        // Best effort: if the address lookup fails, the previous address is kept rather than failing the pin save.
        const address = await reverseGeocode(latitude, longitude);
        if (address) {
          // Store under every identifier the job is known by, so cards, forms and details all find it.
          const known = (await jobsRepo.getAll()).find((entry) => entry.jobRef === jobRef || entry.id === jobRef);
          for (const key of new Set([jobRef, known?.id, known?.jobRef])) {
            if (key) storePinnedAddress(key, latitude, longitude, address);
          }
        }
        const res = await apiRequest<SiteInformationDto>(path, dispatch, {
          method: 'PUT',
          body: { ...dto, latitude, longitude, ...(address ? { siteAddress: address } : {}) },
        });
        if ('error' in res) return res;
        // A 200 does not prove the server stored the coordinates (it may ignore fields it does not accept): read back.
        const saved = await apiRequest<SiteInformationDto>(path, dispatch);
        if ('data' in saved && (typeof saved.data.latitude !== 'number' || typeof saved.data.longitude !== 'number' ||
            Math.abs(saved.data.latitude - latitude) > 1e-6 || Math.abs(saved.data.longitude - longitude) > 1e-6)) {
          return { error: { status: 422, message: 'The server accepted the request but did not store the new coordinates.' } };
        }
        return { data: null };
      },
      // Show the new coordinates everywhere straight away; roll back if the save fails.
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

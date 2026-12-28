// Dexie schema — append-only; every change bumps the version and ships an upgrade function (H2).

import Dexie, { type EntityTable } from 'dexie';
import type { Job, Team, User } from '@/types/domain';
import type { JobSyncEntry } from '@/types/jobSync';
import type { MarkupData, MediaContext, MediaKind, SectionKey } from '@/types/surveyor';
import type { BackendSurvey, LocalUnitDraft, SurveyAnswer } from '@/types/backendSurvey';
import type { SaveFloorConfigurationRequest } from '@/types/api';

export interface AuthSessionRecord {
  id: 'current';
  userId: string;
  name: string;
  role: User['role'];
  accessToken: string;
  // Optional for sessions saved before refresh support; no indexed fields change.
  refreshToken?: string | null;
  expiry?: string | null;
}

export interface SurveySessionRecord {
  jobId: string;
  status: 'not_started' | 'in_progress' | 'submitted';
  checklist: unknown[];
  photos: unknown[];
}

/**
 * Captured evidence. Blobs live here (never in Redux). `originalBlob` is immutable once written;
 * markup produces a separate `markedBlob` and keeps vector `markup` for re-editing.
 */
export interface MediaRecord {
  id: string;
  jobRef: string;
  kind: MediaKind;
  mimeType: string;
  context: MediaContext;
  /** `${sectionKey}:${itemCode}[:floor][:unit]`, indexed to load an item's evidence quickly. */
  itemKey: string;
  capturedAt: string;
  capturedBy: string;
  durationSec: number | null;
  /** Per-job sequential photo number in capture/upload order; burned into the marked-up copy. Never reused for another photo of the job unless the highest one is deleted. */
  photoNumber?: number;
  originalBlob: Blob;
  markedBlob?: Blob;
  markup?: MarkupData;
  syncStatus: 'pending' | 'synced' | 'failed';
}

/**
 * Local copy of one runbook section. Dexie is the source of truth while editing; `dirty` means the latest
 * edit has not been accepted by the server yet (offline-first).
 */
export interface RunbookDraftRecord {
  /** `${jobRef}:${key}` */
  id: string;
  jobRef: string;
  key: SectionKey;
  data: Record<string, unknown>;
  completed: boolean;
  /** Server revision this draft was based on. */
  baseRev: number;
  /** The server already knows this section is complete. */
  serverCompleted: boolean;
  dirty: boolean;
  updatedAt: string;
}

export interface BackendSurveyRecord {
  id: string;
  survey: BackendSurvey;
  pending: Record<string, SurveyAnswer>;
  localUnitDraft?: LocalUnitDraft;
  archivedUnitDrafts?: LocalUnitDraft[];
  /** `${sessionId}:${sectionId}` -> JSON of the last per-floor draft the server confirmed. */
  syncedDrafts?: Record<string, string>;
  /**
   * `${sessionId}:${sectionId}` -> the last answers body sent for that section: its hash, and whether the server confirmed
   * it. An unchanged explicit Save is skipped only when `confirmed` and the hash is still the current body.
   */
  sends?: Record<string, { hash: string; confirmed: boolean }>;
  /** Embedded outbox; no new stores/indexes. Retained until this exact revision is acknowledged. */
  pendingFloorConfiguration?: {
    revision: string;
    request: SaveFloorConfigurationRequest;
    failure?: { status: number; message: string };
  };
}

export type OutboxStatus = 'pending' | 'syncing' | 'failed' | 'done';
export type OutboxEntityType =
  | 'survey' | 'answers' | 'floorConfig' | 'siteInfo' | 'location' | 'progress' | 'media' | 'markup' | 'submit';
export type OutboxOperation = 'create' | 'update' | 'delete';

/**
 * One queued surveyor mutation. `id` is a client-generated UUID that doubles as the idempotency key
 * (`Idempotency-Key` header and the body `clientRequestId`), so a retry can never create a duplicate.
 */
export interface OutboxRecord {
  /** Auto-increment: FIFO order across the whole queue. */
  seq?: number;
  id: string;
  /** Owner. The engine only sends the signed-in user's records. */
  userId: string;
  entityType: OutboxEntityType;
  /** Identity used for coalescing, e.g. the job id for site info, `${jobRef}:${sectionId}` for answers, the media id for media. */
  entityId: string;
  operation: OutboxOperation;
  jobRef: string;
  jobId: string;
  payload: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  attempts: number;
  lastError?: string;
  lastErrorStatus?: number;
  status: OutboxStatus;
  /** Earliest time the engine may try again (exponential backoff with jitter). */
  nextAttemptAt: number;
}

/** Temp id (created offline) -> server id, so later queued requests address the real record. */
export interface IdMapRecord {
  /** `${entityType}:${tempId}` */
  key: string;
  entityType: string;
  tempId: string;
  serverId: string;
  createdAt: number;
}

/** Small key/value store: offline-ready markers, last-synced time, cached lookups, conflict flags. */
export interface MetaRecord {
  key: string;
  value: unknown;
  updatedAt: number;
}

export class MduDatabase extends Dexie {
  backendSurveys!: EntityTable<BackendSurveyRecord, 'id'>;
  runbookDrafts!: EntityTable<RunbookDraftRecord, 'id'>;
  media!: EntityTable<MediaRecord, 'id'>;
  outbox!: EntityTable<OutboxRecord, 'seq'>;
  idMap!: EntityTable<IdMapRecord, 'key'>;
  meta!: EntityTable<MetaRecord, 'key'>;
  jobs!: EntityTable<Job, 'id'>;
  users!: EntityTable<User, 'id'>;
  teams!: EntityTable<Team, 'teamLeadUserId'>;
  surveySessions!: EntityTable<SurveySessionRecord, 'jobId'>;
  authSession!: EntityTable<AuthSessionRecord, 'id'>;
  syncQueue!: EntityTable<JobSyncEntry, 'seq'>;

  constructor() {
    super('mdu-survey');

    // Version 1 — initial schema (Manager + Team Lead release).
    // Dot-notation indexes on assignedTo.userId/createdBy.userId are required because
    // canAssign()/validAssignmentTargets() and the GET /jobs client-side filter on them.
    this.version(1).stores({
      jobs: 'id, status, assignedTo.userId, createdBy.userId, updatedAt',
      users: 'id, role, teamLeadId',
      teams: 'teamLeadUserId',
      surveySessions: 'jobId',
      authSession: 'id',
    });

    this.version(2).stores({
      jobs: 'id, status, assignedTo.userId, createdBy.userId, updatedAt',
      users: 'id, role, teamLeadId',
      teams: 'teamLeadUserId',
      surveySessions: 'jobId',
      authSession: 'id',
      syncQueue: '++seq, status, entity, [entity+entityId]',
    }).upgrade(async (tx) => {
      const jobs = await tx.table<Job>('jobs').toArray();
      const session = await tx.table<AuthSessionRecord>('authSession').get('current');
      for (const job of jobs) {
        if (!job.dirty) continue;
        const owner = job.pendingEditBy ?? (session
          ? { userId: session.userId, role: session.role } : job.createdBy);
        const entry: JobSyncEntry = {
          entity: 'job', entityId: job.id, op: 'put', kind: 'update',
          owner, rev: job.rev ?? 1, status: 'pending', attempts: 0,
          createdAt: Date.now(), nextAttemptAt: 0, clientRequestId: crypto.randomUUID(),
          changes: {
            siteName: job.siteName, siteAddress: job.address,
            scheduledDate: job.scheduledDate, comments: job.siteDetails.notes,
            ...(job.assignedTo ? { assignedSurveyorId: Number(job.assignedTo.userId) }
              : job.assigneeName ? {} : { assignedSurveyorId: null }),
          },
        };
        await tx.table('syncQueue').add(entry);
      }
    });

    // Version 3 — Surveyor evidence (photos/videos + markup). Additive: no existing table changes.
    this.version(3).stores({
      media: 'id, jobRef, itemKey, [jobRef+itemKey], syncStatus',
    });

    // Version 4 — Surveyor runbook drafts (offline-first section data). Additive.
    this.version(4).stores({
      runbookDrafts: 'id, jobRef',
    });

    this.version(5).stores({
      backendSurveys: 'id',
    });

    // Version 6 — offline-first outbox. Additive: no existing table or index changes, so existing local data is kept.
    // Records written before this version have no outbox row; the first edit after upgrade enqueues one.
    this.version(6).stores({
      outbox: '++seq, &id, status, userId, jobRef, [entityType+entityId], [userId+status]',
      idMap: 'key, tempId',
      meta: 'key',
    }).upgrade(async (tx) => {
      // Media captured before the outbox existed and not yet uploaded becomes a queued upload.
      const session = await tx.table<AuthSessionRecord>('authSession').get('current');
      if (!session) return;
      const pending = await tx.table<MediaRecord>('media').where('syncStatus').equals('pending').toArray();
      const now = Date.now();
      for (const record of pending) {
        await tx.table<OutboxRecord>('outbox').add({
          id: crypto.randomUUID(), userId: session.userId, entityType: 'media', entityId: record.id,
          operation: 'create', jobRef: record.jobRef, jobId: '', payload: { mediaId: record.id },
          createdAt: now, updatedAt: now, attempts: 0, status: 'pending', nextAttemptAt: 0,
        });
      }
    });
  }
}

export const db = new MduDatabase();

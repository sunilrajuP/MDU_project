import { getDb } from '../db/getDb';
import type { BackendSurveyRecord } from '../db/schema';
import { mediaItemKey } from './mediaRepo';
import type { BackendSurvey, LocalUnitDraft, SurveyAnswer } from '@/types/backendSurvey';

const recordId = (userId: string, jobRef: string) => JSON.stringify([userId, jobRef]);
const answerId = (sectionId: number, itemId: number) => `${sectionId}:${itemId}`;

export function withLocalUnitDraft(record: BackendSurveyRecord, draft: LocalUnitDraft): BackendSurveyRecord {
  const sameDraft = (entry: LocalUnitDraft) => entry.sessionId === draft.sessionId && entry.sectionId === draft.sectionId;
  const archived = (record.archivedUnitDrafts ?? []).filter((entry) => !sameDraft(entry));
  if (record.localUnitDraft && !sameDraft(record.localUnitDraft)) {
    const previous = record.localUnitDraft;
    const index = archived.findIndex((entry) => entry.sessionId === previous.sessionId && entry.sectionId === previous.sectionId);
    if (index >= 0) archived[index] = previous;
    else archived.push(previous);
  }
  return { ...record, localUnitDraft: draft, archivedUnitDrafts: archived };
}

export const backendSurveyRepo = {
  get(userId: string, jobRef: string): Promise<BackendSurveyRecord | undefined> {
    return getDb().backendSurveys.get(recordId(userId, jobRef));
  },

  async receive(userId: string, jobRef: string, survey: BackendSurvey): Promise<{
    record: BackendSurveyRecord;
    discardedPending: boolean;
  }> {
    const db = getDb();
    return db.transaction('rw', db.backendSurveys, async () => {
      const id = recordId(userId, jobRef);
      const existing = await db.backendSurveys.get(id);
      const discardedPending = !!existing && existing.survey.sessionId !== survey.sessionId && Object.keys(existing.pending).length > 0;
      let record: BackendSurveyRecord = {
        id, survey, pending: existing?.survey.sessionId === survey.sessionId ? existing.pending : {},
        localUnitDraft: existing?.localUnitDraft,
        archivedUnitDrafts: existing?.archivedUnitDrafts,
        pendingFloorConfiguration: existing?.pendingFloorConfiguration,
        syncedDrafts: existing?.survey.sessionId === survey.sessionId ? existing.syncedDrafts : undefined,
      };
      if (record.localUnitDraft?.sessionId !== survey.sessionId) {
        const restored = record.archivedUnitDrafts?.find((draft) => draft.sessionId === survey.sessionId);
        if (restored) record = withLocalUnitDraft(record, restored);
      }
      await db.backendSurveys.put(record);
      return { record, discardedPending };
    });
  },

  async edit(userId: string, jobRef: string, sectionId: number, answer: SurveyAnswer): Promise<BackendSurveyRecord> {
    const db = getDb();
    return db.transaction('rw', db.backendSurveys, async () => {
      const record = await db.backendSurveys.get(recordId(userId, jobRef));
      if (!record) throw new Error('The survey is not saved on this device.');
      record.pending[answerId(sectionId, answer.itemId)] = answer;
      await db.backendSurveys.put(record);
      return record;
    });
  },

  async saveLocalUnits(
    userId: string, jobRef: string, draft: LocalUnitDraft,
    pendingFloorConfiguration?: BackendSurveyRecord['pendingFloorConfiguration'],
  ): Promise<BackendSurveyRecord> {
    const db = getDb();
    return db.transaction('rw', db.backendSurveys, async () => {
      const record = await db.backendSurveys.get(recordId(userId, jobRef));
      if (!record) throw new Error('The survey is not saved on this device.');
      if (record.survey.sessionId !== draft.sessionId) throw new Error('The survey session changed. Local unit drafts have been retained.');
      const updated = withLocalUnitDraft(record, draft);
      if (pendingFloorConfiguration) updated.pendingFloorConfiguration = pendingFloorConfiguration;
      await db.backendSurveys.put(updated);
      return updated;
    });
  },

  async acknowledgeFloorConfiguration(userId: string, jobRef: string, revision: string): Promise<BackendSurveyRecord> {
    const db = getDb();
    return db.transaction('rw', db.backendSurveys, async () => {
      const record = await db.backendSurveys.get(recordId(userId, jobRef));
      if (!record) throw new Error('The survey is not saved on this device.');
      if (record.pendingFloorConfiguration?.revision === revision) delete record.pendingFloorConfiguration;
      await db.backendSurveys.put(record);
      return record;
    });
  },

  async failFloorConfiguration(
    userId: string, jobRef: string, revision: string, failure: { status: number; message: string },
  ): Promise<void> {
    const db = getDb();
    await db.transaction('rw', db.backendSurveys, async () => {
      const record = await db.backendSurveys.get(recordId(userId, jobRef));
      if (record?.pendingFloorConfiguration?.revision !== revision) return;
      record.pendingFloorConfiguration.failure = failure;
      await db.backendSurveys.put(record);
    });
  },

  /** Records that the server confirmed this per-floor draft, so the engine does not resend it. */
  async markDraftSynced(userId: string, jobRef: string, sessionId: string, sectionId: number, snapshot: string): Promise<void> {
    const db = getDb();
    await db.transaction('rw', db.backendSurveys, async () => {
      const record = await db.backendSurveys.get(recordId(userId, jobRef));
      if (record?.survey.sessionId !== sessionId) return;
      record.syncedDrafts = { ...record.syncedDrafts, [`${sessionId}:${sectionId}`]: snapshot };
      await db.backendSurveys.put(record);
    });
  },

  /**
   * An offline-started survey has a temporary session id. Once the server assigns the real one, every local record that
   * carries the temp id (the survey, unit drafts, captured media keys) is rewritten; pending answers are kept.
   */
  async remapSession(userId: string, jobRef: string, tempId: string, serverId: string): Promise<void> {
    const db = getDb();
    await db.transaction('rw', db.backendSurveys, db.media, async () => {
      const record = await db.backendSurveys.get(recordId(userId, jobRef));
      if (record?.survey.sessionId === tempId) {
        const remapDraft = (draft: LocalUnitDraft): LocalUnitDraft => (draft.sessionId === tempId ? { ...draft, sessionId: serverId } : draft);
        record.survey = { ...record.survey, sessionId: serverId };
        if (record.localUnitDraft) record.localUnitDraft = remapDraft(record.localUnitDraft);
        if (record.archivedUnitDrafts) record.archivedUnitDrafts = record.archivedUnitDrafts.map(remapDraft);
        if (record.syncedDrafts) {
          record.syncedDrafts = Object.fromEntries(Object.entries(record.syncedDrafts).map(([key, value]) =>
            [key.startsWith(`${tempId}:`) ? `${serverId}:${key.slice(tempId.length + 1)}` : key, value]));
        }
        await db.backendSurveys.put(record);
      }
      const media = await db.media.where('jobRef').equals(jobRef).filter((entry) => entry.context.itemCode.includes(`session-${tempId}-`)).toArray();
      for (const entry of media) {
        const itemCode = entry.context.itemCode.replace(`session-${tempId}-`, `session-${serverId}-`);
        const context = { ...entry.context, itemCode };
        await db.media.update(entry.id, { context, itemKey: mediaItemKey(context) });
      }
    });
  },

  async markSubmitted(userId: string, jobRef: string): Promise<void> {
    const db = getDb();
    await db.transaction('rw', db.backendSurveys, async () => {
      const record = await db.backendSurveys.get(recordId(userId, jobRef));
      if (record) await db.backendSurveys.put({ ...record, survey: { ...record.survey, status: 'Submitted' } });
    });
  },

  async acknowledge(
    userId: string, jobRef: string, survey: BackendSurvey, sectionId: number, sent: SurveyAnswer[],
  ): Promise<BackendSurveyRecord> {
    const db = getDb();
    return db.transaction('rw', db.backendSurveys, async () => {
      const record = await db.backendSurveys.get(recordId(userId, jobRef));
      if (!record || record.survey.sessionId !== survey.sessionId) {
        throw new Error('The survey session changed while saving. Local answers have been retained.');
      }
      if (record.survey.jobId !== survey.jobId) {
        throw new Error('The saved survey belongs to a different job. Local answers have been retained.');
      }
      for (const answer of sent) {
        const section = survey.sections.find((entry) => entry.id === sectionId);
        if (answer.floorCode || answer.unitId ||
            (section?.repeatPerFloor && !section.items.some((item) => item.id === answer.itemId))) continue;
        const key = answerId(sectionId, answer.itemId);
        if (JSON.stringify(record.pending[key]) === JSON.stringify(answer)) delete record.pending[key];
      }
      // A reply that only carries the saved section(s) must not wipe the other sections from the local survey.
      const kept = record.survey.sections.filter((local) => !survey.sections.some((entry) => entry.id === local.id));
      record.survey = kept.length
        ? { ...survey, sections: [...survey.sections, ...kept].sort((a, b) => a.sortOrder - b.sortOrder) }
        : survey;
      await db.backendSurveys.put(record);
      return record;
    });
  },
};

export function pendingAnswer(record: BackendSurveyRecord, sectionId: number, itemId: number): SurveyAnswer | undefined {
  return record.pending[answerId(sectionId, itemId)];
}

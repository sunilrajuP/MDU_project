import { getDb } from '../db/getDb';
import type { BackendSurveyRecord } from '../db/schema';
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

  async acknowledge(
    userId: string, jobRef: string, survey: BackendSurvey, sectionId: number, sent: SurveyAnswer[],
  ): Promise<BackendSurveyRecord> {
    const db = getDb();
    return db.transaction('rw', db.backendSurveys, async () => {
      const record = await db.backendSurveys.get(recordId(userId, jobRef));
      if (!record || record.survey.sessionId !== survey.sessionId) {
        throw new Error('The survey session changed while saving. Local answers have been retained.');
      }
      for (const answer of sent) {
        const section = survey.sections.find((entry) => entry.id === sectionId);
        if (answer.floorCode || answer.unitId ||
            (section?.repeatPerFloor && !section.items.some((item) => item.id === answer.itemId))) continue;
        const key = answerId(sectionId, answer.itemId);
        if (JSON.stringify(record.pending[key]) === JSON.stringify(answer)) delete record.pending[key];
      }
      record.survey = survey;
      await db.backendSurveys.put(record);
      return record;
    });
  },
};

export function pendingAnswer(record: BackendSurveyRecord, sectionId: number, itemId: number): SurveyAnswer | undefined {
  return record.pending[answerId(sectionId, itemId)];
}

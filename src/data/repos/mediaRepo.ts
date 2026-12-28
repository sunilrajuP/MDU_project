import { getDb } from '../db/getDb';
import type { MediaRecord } from '../db/schema';
import type { MarkupData, MediaAttachment, MediaContext } from '@/types/surveyor';

/** IndexedDB refused the write because the device is out of space (Dexie wraps it as QuotaExceededError). */
export function isStorageFullError(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  const inner = (error as { inner?: { name?: string } } | null)?.inner?.name;
  return name === 'QuotaExceededError' || inner === 'QuotaExceededError';
}

export function mediaItemKey(context: MediaContext): string {
  return [context.sectionKey, context.itemCode, context.floorCode, context.unitId].filter(Boolean).join(':');
}

async function nextPhotoNumber(jobRef: string): Promise<number> {
  // Streams the job's rows keeping only the highest number, instead of holding every record (and its blob handles)
  // in one array. Still runs inside the caller's transaction, so numbering stays race-free across tabs.
  let max = 0;
  await getDb().media.where('jobRef').equals(jobRef).each((record) => {
    if ((record.photoNumber ?? 0) > max) max = record.photoNumber ?? 0;
  });
  return max + 1;
}

export const mediaRepo = {
  /** Persists a new capture. The original blob is written once and never modified afterwards. */
  async addOriginal(record: Omit<MediaRecord, 'itemKey' | 'syncStatus' | 'photoNumber'>): Promise<MediaRecord> {
    const db = getDb();
    // Numbering and insert share one transaction so two quick captures can never receive the same number.
    return db.transaction('rw', db.media, async () => {
      const photoNumber = record.kind === 'photo' ? await nextPhotoNumber(record.jobRef) : undefined;
      const full: MediaRecord = { ...record, photoNumber, itemKey: mediaItemKey(record.context), syncStatus: 'pending' };
      await db.media.add(full);
      return full;
    });
  },

  /** Photos saved before numbering existed get the next free number the first time they are opened. */
  async ensurePhotoNumber(id: string): Promise<number | undefined> {
    const db = getDb();
    return db.transaction('rw', db.media, async () => {
      const record = await db.media.get(id);
      if (!record || record.kind !== 'photo') return undefined;
      if (record.photoNumber) return record.photoNumber;
      const photoNumber = await nextPhotoNumber(record.jobRef);
      await db.media.update(id, { photoNumber });
      return photoNumber;
    });
  },

  async saveThumb(id: string, thumbBlob: Blob): Promise<void> {
    await getDb().media.update(id, (record) => {
      (record as MediaRecord & { thumbBlob: Blob }).thumbBlob = thumbBlob;
    });
  },

  /** Stores the numbered, un-annotated copy. The original blob is untouched and vector markup is not set. */
  async saveMarkedCopy(id: string, markedBlob: Blob): Promise<void> {
    await getDb().media.update(id, { markedBlob });
  },

  toAttachment(record: MediaRecord): MediaAttachment {
    return {
      id: record.id,
      kind: record.kind,
      capturedAt: record.capturedAt,
      hasMarkup: !!record.markup?.objects.length,
      photoNumber: record.photoNumber,
    };
  },

  get(id: string): Promise<MediaRecord | undefined> {
    return getDb().media.get(id);
  },

  /** An item's evidence in the order it was captured or uploaded. */
  async forItem(jobRef: string, context: MediaContext): Promise<MediaRecord[]> {
    const records = await getDb().media.where('[jobRef+itemKey]').equals([jobRef, mediaItemKey(context)]).toArray();
    return records.sort((a, b) =>
      (a.photoNumber ?? Number.MAX_SAFE_INTEGER) - (b.photoNumber ?? Number.MAX_SAFE_INTEGER)
      || a.capturedAt.localeCompare(b.capturedAt));
  },

  /** Every piece of evidence stored for a job, in capture order. */
  async forJob(jobRef: string): Promise<MediaRecord[]> {
    const records = await getDb().media.where('jobRef').equals(jobRef).toArray();
    return records.sort((a, b) =>
      (a.photoNumber ?? Number.MAX_SAFE_INTEGER) - (b.photoNumber ?? Number.MAX_SAFE_INTEGER)
      || a.capturedAt.localeCompare(b.capturedAt));
  },

  /** Adds (or replaces) the marked-up copy and vector markup. The original is left untouched. */
  async saveMarkup(id: string, markedBlob: Blob, markup: MarkupData): Promise<void> {
    await getDb().media.update(id, { markedBlob, markup, syncStatus: 'pending' });
  },

  async markSynced(id: string): Promise<void> {
    await getDb().media.update(id, { syncStatus: 'synced' });
  },

  async markOriginalUploaded(id: string): Promise<void> {
    await getDb().media.update(id, (record) => {
      (record as MediaRecord & { originalUploaded: boolean }).originalUploaded = true;
    });
  },

  async markFailed(id: string): Promise<void> {
    await getDb().media.update(id, { syncStatus: 'failed' });
  },

  async remove(id: string): Promise<void> {
    await getDb().media.delete(id);
  },
};

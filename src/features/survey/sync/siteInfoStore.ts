// Dexie copy of a job's site information (the form's source of truth while offline).
// `baseHash` fingerprints what the server held when it was last downloaded or written, so the engine can tell whether
// the server record changed in the meantime.

import type { SiteInformationDto } from '@/api/surveyorApi';
import { metaRepo } from '@/data/repos/metaRepo';
import { fingerprint } from './conflicts';

export interface StoredSiteInfo {
  dto: SiteInformationDto;
  baseHash: string;
  savedAt: number;
}

const key = (jobId: string) => `siteinfo:${jobId}`;
// Under the `offline:` prefix so sign-out / user change clears it with the rest of the download state.
const progressKey = (userId: string, jobId: string) => `offline:progress:${userId}:${jobId}`;

export const siteInfoStore = {
  read(jobId: string): Promise<StoredSiteInfo | undefined> {
    return metaRepo.get<StoredSiteInfo>(key(jobId));
  },

  /** Stores what the server returned. A local edit that is still queued is kept on top of it. */
  async saveFromServer(jobId: string, server: SiteInformationDto, keepLocalEdits: boolean): Promise<StoredSiteInfo> {
    const existing = await siteInfoStore.read(jobId);
    const stored: StoredSiteInfo = {
      dto: keepLocalEdits && existing ? { ...server, ...existing.dto } : server,
      baseHash: fingerprint(server),
      savedAt: Date.now(),
    };
    await metaRepo.set(key(jobId), stored);
    return stored;
  },

  /** Applies a local edit on top of the stored copy; the base the server is compared with is unchanged. */
  async applyLocal(jobId: string, changes: Partial<SiteInformationDto>): Promise<StoredSiteInfo> {
    const existing = await siteInfoStore.read(jobId);
    const stored: StoredSiteInfo = {
      dto: { ...existing?.dto, ...changes },
      baseHash: existing?.baseHash ?? '',
      savedAt: Date.now(),
    };
    await metaRepo.set(key(jobId), stored);
    return stored;
  },

  async setBase(jobId: string, serverAfterWrite: SiteInformationDto): Promise<void> {
    const existing = await siteInfoStore.read(jobId);
    if (existing) await metaRepo.set(key(jobId), { ...existing, baseHash: fingerprint(serverAfterWrite) });
  },

  /** The last progress % the server confirmed for this user and job (dropped with the other download state on sign-out). */
  progressConfirmed(userId: string, jobId: string): Promise<number | undefined> {
    return metaRepo.get<number>(progressKey(userId, jobId));
  },
  async setProgressConfirmed(userId: string, jobId: string, percent: number): Promise<void> {
    await metaRepo.set(progressKey(userId, jobId), percent);
  },
};

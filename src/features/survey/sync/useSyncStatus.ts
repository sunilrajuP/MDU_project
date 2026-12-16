import { useEffect, useState, useSyncExternalStore } from 'react';
import { liveQuery } from 'dexie';
import type { OutboxRecord } from '@/data/db/schema';
import { metaRepo } from '@/data/repos/metaRepo';
import { outboxRepo } from '@/data/repos/outboxRepo';
import { selectAuth } from '@/features/auth/authSlice';
import { useAppSelector } from '@/store/hooks';
import { useBrowserOnlineStatus, useOnlineStatus } from '../useOnlineStatus';
import { READY_KEY, getPrefetchState, subscribePrefetch, type OfflineReadiness, type PrefetchState } from './offlineData';
import { LAST_SYNCED_KEY } from './syncRunner';
import { getPauseReason, subscribePause, type PauseReason } from './uploadPause';

/** `held`: the browser is online but sync is switched off (the dev network toggle). */
export type SyncState = 'online' | 'offline' | 'syncing' | 'failed' | 'paused' | 'held';

export interface SyncStatus {
  state: SyncState;
  online: boolean;
  /** Waiting to be sent (pending + syncing). */
  pending: number;
  failed: number;
  /** pending + failed: what has not reached the server. */
  unsynced: number;
  paused: PauseReason | null;
  lastSyncedAt?: number;
  readiness: PrefetchState;
  readinessInfo?: OfflineReadiness;
  records: OutboxRecord[];
}

/** Subscribes to a Dexie live query (cross-tab aware) and returns its latest value. */
function useLive<T>(query: () => Promise<T>, key: string, initial: T): T {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    const subscription = liveQuery(query).subscribe({ next: setValue, error: () => undefined });
    return () => subscription.unsubscribe();
    // `key` stands in for the query's inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return value;
}

const NO_RECORDS: OutboxRecord[] = [];

/** Everything the status pill, the sync sheet, and the badges need, derived from Dexie and the engine. */
export function useSyncStatus(): SyncStatus {
  const userId = useAppSelector(selectAuth).userId ?? '';
  // The pill reports the browser's connectivity (as ConnectionPill always has); the dev toggle only holds back sync.
  const online = useBrowserOnlineStatus();
  const syncAvailable = useOnlineStatus();
  const records = useLive(() => (userId ? outboxRepo.list(userId) : Promise.resolve(NO_RECORDS)), userId, NO_RECORDS);
  const lastSyncedAt = useLive(() => metaRepo.get<number>(LAST_SYNCED_KEY), 'last', undefined);
  const readinessInfo = useLive(() => metaRepo.get<OfflineReadiness>(READY_KEY), 'ready', undefined);
  const paused = useSyncExternalStore(subscribePause, getPauseReason, () => null);
  const readiness = useSyncExternalStore(subscribePrefetch, getPrefetchState, () => 'idle' as const);

  const failed = records.filter((record) => record.status === 'failed').length;
  const pending = records.filter((record) => record.status === 'pending' || record.status === 'syncing').length;
  let state: SyncState = 'online';
  if (!online) state = 'offline';
  else if (paused === 'auth') state = 'paused';
  else if (failed > 0) state = 'failed';
  else if (!syncAvailable && pending > 0) state = 'held';
  else if (pending > 0) state = 'syncing';

  return {
    state, online, pending, failed, unsynced: pending + failed, paused, lastSyncedAt,
    readiness, readinessInfo: readinessInfo?.userId === userId ? readinessInfo : undefined, records,
  };
}

/** Text for the pill; also what the live region announces. */
export function statusLabel(status: Pick<SyncStatus, 'state' | 'pending' | 'failed' | 'unsynced'>): string {
  switch (status.state) {
    case 'offline': return status.unsynced ? `Offline · ${status.unsynced} saved` : 'Offline';
    case 'held': return `Online · sync paused (${status.pending})`;
    case 'paused': return `Sign in to sync (${status.unsynced})`;
    case 'failed': return `Sync failed (${status.failed})`;
    case 'syncing': return `Syncing (${status.pending} left)`;
    default: return 'Online';
  }
}

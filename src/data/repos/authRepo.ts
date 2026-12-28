import { getDb } from '../db/getDb';
import type { AuthSessionRecord } from '../db/schema';
import { clearJobContext } from '@/app/jobContext';
import { clearRequestCache } from '@/api/requestCache';

/**
 * Per-user download bookkeeping (meta keys `offline:*`) is cache-like, so it goes when the session ends or the user
 * changes. Never call this inside a transaction that does not include `meta` (see replaceIfCurrent).
 */
async function clearDownloadState(): Promise<void> {
  await getDb().meta.where('key').startsWith('offline:').delete();
}

type Session = Omit<AuthSessionRecord, 'id'>;

export function isSameAuthSession(current: Session | undefined, expected: Session): boolean {
  return current?.userId === expected.userId
    && current.accessToken === expected.accessToken
    && current.refreshToken === expected.refreshToken;
}

function putSession(session: Session): Promise<unknown> {
  return getDb().authSession.put({
    id: 'current', ...session,
    refreshToken: session.refreshToken ?? null,
    expiry: session.expiry ?? null,
  });
}

export const authRepo = {
  get(): Promise<AuthSessionRecord | undefined> {
    return getDb().authSession.get('current');
  },

  async set(session: Session): Promise<void> {
    // A different user signing in must not inherit the previous user's cached answers or download state.
    const previous = await authRepo.get();
    if (previous && previous.userId !== session.userId) {
      clearRequestCache();
      await clearDownloadState();
    }
    await putSession(session);
  },

  async replaceIfCurrent(expected: Session, next: Session | null): Promise<boolean> {
    const db = getDb();
    const replaced = await db.transaction('rw', db.authSession, async () => {
      if (!isSameAuthSession(await authRepo.get(), expected)) return false;
      if (next) await putSession(next);
      else {
        clearJobContext();
        await db.authSession.delete('current');
      }
      return true;
    });
    // Outside the transaction (it only covers authSession): a ended session or a different user drops the caches.
    if (replaced && (!next || next.userId !== expected.userId)) {
      clearRequestCache();
      await clearDownloadState();
    }
    return replaced;
  },

  async clear(): Promise<void> {
    clearJobContext();
    clearRequestCache();
    await getDb().authSession.delete('current');
    await clearDownloadState();
  },
};

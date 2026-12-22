import { useEffect, useRef } from 'react';
import { clearApiCaches } from '@/pwa/clearApiCaches';
import { surveyorApi } from '@/api/surveyorApi';
import { useNotification } from '@/components/ui/notificationContext';
import { metaRepo } from '@/data/repos/metaRepo';
import { isNetworkAvailable, subscribeSimulatedNetwork } from '@/dev/devNetwork';
import { selectAuth } from '@/features/auth/authSlice';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { onSyncEvent } from './mediaSyncEvents';
import { prefetchOfflineData } from './offlineData';
import { kickSync } from './outboxClient';
import { requestPersistentStorage } from './storage';
import { resumeSync } from './uploadPause';

const PERIODIC_MS = 30_000;
const LAST_USER_KEY = 'cache:lastUserId';

const plural = (count: number) => `${count} change${count === 1 ? '' : 's'}`;

/**
 * Starts and keeps the surveyor's sync going. Triggers: app start / sign-in, the browser `online` event (which the dev
 * network toggle also fires), tab becoming visible, a periodic timer while online, and a wake-up message from the
 * service worker's Background Sync event. Tabs coordinate through a Web Lock (see syncLock). Renders nothing.
 */
export function MediaSyncLifecycle() {
  const { userId } = useAppSelector(selectAuth);
  const dispatch = useAppDispatch();
  const notification = useNotification();
  const notify = useRef(notification);
  useEffect(() => {
    notify.current = notification;
  });

  // Start, and (re)start after sign-in. A fresh session lifts an "expired session" pause; data was kept.
  useEffect(() => {
    if (!userId) return;
    let live = true;
    resumeSync('auth');
    void (async () => {
      // Cached API responses are per URL, not per user: a different user on this device starts with a clean cache.
      const previous = await metaRepo.get<string>(LAST_USER_KEY);
      if (previous && previous !== userId) await clearApiCaches();
      await metaRepo.set(LAST_USER_KEY, userId);
      if (!live) return;
      void requestPersistentStorage();
      kickSync();
      void prefetchOfflineData();
    })();
    return () => { live = false; };
  }, [userId]);

  useEffect(() => {
    const run = () => {
      if (!isNetworkAvailable()) return;
      kickSync();
      void prefetchOfflineData();
    };
    const onVisible = () => { if (document.visibilityState === 'visible') run(); };
    const onWorkerMessage = (event: MessageEvent<{ type?: string }>) => { if (event.data?.type === 'OUTBOX_SYNC') run(); };
    window.addEventListener('online', run);
    document.addEventListener('visibilitychange', onVisible);
    navigator.serviceWorker?.addEventListener('message', onWorkerMessage);
    const timer = window.setInterval(() => { if (isNetworkAvailable()) kickSync(); }, PERIODIC_MS);
    return () => {
      window.removeEventListener('online', run);
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker?.removeEventListener('message', onWorkerMessage);
      window.clearInterval(timer);
    };
  }, []);

  // Routine online autosaves stay silent; the "All set" toast is only for changes that waited out an offline spell.
  const wasOffline = useRef(!isNetworkAvailable());
  useEffect(() => {
    const markOffline = () => { if (!isNetworkAvailable()) wasOffline.current = true; };
    window.addEventListener('offline', markOffline);
    const unsubscribe = subscribeSimulatedNetwork(markOffline);
    return () => { window.removeEventListener('offline', markOffline); unsubscribe(); };
  }, []);

  useEffect(() => onSyncEvent((event) => {
    if (event.type !== 'drain-end' || (event.sent === 0 && event.failed === 0)) return;
    // Refresh job badges / site info now that the server has them.
    dispatch(surveyorApi.util.invalidateTags(['SurveyorJobs', 'SiteInfo']));
    if (event.failed > 0) {
      notify.current?.showNotification({ kind: 'error', message: `${plural(event.failed)} could not be synced. Open the status pill for details.` });
    } else if (wasOffline.current) {
      wasOffline.current = false;
      notify.current?.showNotification({ kind: 'success', message: `All set — ${plural(event.sent)} synced.` });
    }
  }), [dispatch]);

  return null;
}

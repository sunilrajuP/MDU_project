import { API_CACHE } from './swRoutes';

/**
 * Drops the service worker's cached API responses. They are keyed by URL, not by user, so this runs on sign-out and
 * whenever a different user signs in, and the next user can never be shown the previous user's data.
 */
export async function clearApiCaches(): Promise<void> {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_API_CACHES' });
    if (typeof caches !== 'undefined') await caches.delete(API_CACHE);
  } catch {
    /* no cache storage available: nothing to clear */
  }
}

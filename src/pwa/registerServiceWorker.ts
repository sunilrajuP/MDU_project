import { Workbox } from 'workbox-window';
import { SW_ENABLED, SW_URL } from '@/config/pwa';
import { setApplyUpdateHandler, setSwState } from './updateStore';

const UPDATE_CHECK_MS = 60 * 60 * 1000;

async function removeServiceWorkers(): Promise<void> {
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(registrations.map((registration) => registration.unregister()));
  if ('caches' in window) await Promise.all((await caches.keys()).map((key) => caches.delete(key)));
}

/**
 * Registers the service worker in production builds. A new version never reloads the page by itself:
 * it waits (`needRefresh`) until the surveyor chooses to update, so a survey in progress is not interrupted.
 */
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  if (!SW_ENABLED) {
    void removeServiceWorkers().catch(() => undefined);
    return;
  }

  const workbox = new Workbox(SW_URL, { scope: '/' });
  let updateRequested = false;

  workbox.addEventListener('waiting', () => {
    // First install has no previous controller; a waiting worker with one is a real update.
    setSwState({ needRefresh: true });
  });
  workbox.addEventListener('activated', (event) => {
    if (!event.isUpdate) setSwState({ offlineReady: true });
  });
  workbox.addEventListener('controlling', () => {
    if (updateRequested) window.location.reload();
  });

  setApplyUpdateHandler(() => {
    updateRequested = true;
    workbox.messageSkipWaiting();
  });

  void workbox.register().then((registration) => {
    if (registration) window.setInterval(() => void registration.update().catch(() => undefined), UPDATE_CHECK_MS);
  }).catch(() => undefined);
}

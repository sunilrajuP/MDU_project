/// <reference lib="webworker" />
// Custom service worker (vite-plugin-pwa `injectManifest`).
//   1. Precache the app shell and serve it for every navigation, so deep links load offline.
//   2. Cache map tiles (bounded, cache-first) so previously viewed areas still render.
//   3. Cache the surveyor's GET reference data (network-first with a timeout).
// Auth and every non-GET request are never cached. Dexie, not this cache, is the surveyor's source of truth.

import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';
import { API_CACHE, TILE_CACHE, isCacheableApiRequest, isTileRequest } from './pwa/swRoutes';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<string | { url: string; revision: string | null }> };

const DAY = 24 * 60 * 60;

// Workbox looks for the literal `self.__WB_MANIFEST` in the built file. Keeping a reference outside the branches means
// it is still found when the kill-switch build strips the offline worker.
const precacheManifest = self.__WB_MANIFEST;

/**
 * Kill switch. A build made with VITE_DISABLE_SW=true ships this self-destructing worker instead of the real one:
 * browsers fetch /sw.js on every navigation, so installed copies pick it up, delete every cache and unregister.
 */
function installKillSwitch(): void {
  self.addEventListener('install', () => void self.skipWaiting());
  self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
      await Promise.all((await caches.keys()).map((key) => caches.delete(key)));
      await self.registration.unregister();
      for (const client of await self.clients.matchAll({ type: 'window' })) void (client as WindowClient).navigate(client.url);
    })());
  });
}

function installOfflineWorker(): void {
  clientsClaim();
  cleanupOutdatedCaches();
  precacheAndRoute(precacheManifest);

  // Deep links (/surveyor/jobs/MDU-000001/runbook, ...) resolve to the cached shell. API and file requests are excluded.
  registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [/^\/api\//, /\/[^/?]+\.[a-z0-9]+$/i],
  }));

  registerRoute(
    ({ url, request }) => request.method === 'GET' && isTileRequest(url.hostname, url.pathname),
    new CacheFirst({
      cacheName: TILE_CACHE,
      plugins: [
        // Tile hosts send CORS headers and the map requests them with crossOrigin, so responses are 200 (not opaque).
        new CacheableResponsePlugin({ statuses: [200] }),
        new ExpirationPlugin({ maxEntries: 600, maxAgeSeconds: 30 * DAY, purgeOnQuotaError: true }),
      ],
    }),
  );

  registerRoute(
    ({ url, request }) => isCacheableApiRequest(request.method, url.pathname),
    new NetworkFirst({
      cacheName: API_CACHE,
      networkTimeoutSeconds: 5,
      plugins: [
        new CacheableResponsePlugin({ statuses: [200] }),
        new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: 7 * DAY, purgeOnQuotaError: true }),
      ],
    }),
  );

  type WorkerMessage = { type: 'SKIP_WAITING' } | { type: 'CLEAR_API_CACHES' };

  self.addEventListener('message', (event: ExtendableMessageEvent) => {
    const message = event.data as WorkerMessage | undefined;
    if (message?.type === 'SKIP_WAITING') void self.skipWaiting();
    // Responses are cached by URL, not by user: the page sends this on sign-out so the next user never sees them.
    if (message?.type === 'CLEAR_API_CACHES') event.waitUntil(caches.delete(API_CACHE));
  });
}

if (import.meta.env.VITE_DISABLE_SW === 'true') installKillSwitch();
else installOfflineWorker();

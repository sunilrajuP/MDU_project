// Pure request matchers shared by the service worker (src/sw.ts) and its unit tests.

export const TILE_CACHE = 'map-tiles-v1';
export const API_CACHE = 'surveyor-api-v1';

/**
 * GET endpoints that are safe to serve stale when offline. Deliberately NOT the shared `/api/jobs` list/detail or
 * `/api/user/*` (Manager and Team Lead use them; the surveyor reads those from Dexie), and never `/api/auth/*`.
 */
const CACHEABLE_API: RegExp[] = [
  /^\/api\/surveyor\//,
  /^\/api\/(buildings|lookups)(\/|$)/,
  /^\/api\/jobs\/[^/]+\/(questionnaire|site-information)$/,
  /^\/api\/jobs\/[^/]+\/survey-sessions\/[^/]+\/responses$/,
];

export function isCacheableApiRequest(method: string, pathname: string): boolean {
  if (method !== 'GET' || pathname.startsWith('/api/auth')) return false;
  return CACHEABLE_API.some((pattern) => pattern.test(pathname));
}

export function isTileRequest(hostname: string, pathname: string): boolean {
  return hostname.endsWith('.tile.opentopomap.org')
    || hostname.endsWith('.tile.openstreetmap.org')
    || (hostname === 'server.arcgisonline.com' && pathname.includes('/MapServer/tile/'));
}

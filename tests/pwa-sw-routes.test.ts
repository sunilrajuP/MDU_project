import { describe, expect, it } from 'vitest';
import { isCacheableApiRequest, isTileRequest } from '@/pwa/swRoutes';

describe('service worker request matchers', () => {
  it('caches surveyor reference-data GETs', () => {
    expect(isCacheableApiRequest('GET', '/api/surveyor/jobs')).toBe(true);
    expect(isCacheableApiRequest('GET', '/api/buildings')).toBe(true);
    expect(isCacheableApiRequest('GET', '/api/lookups/floors')).toBe(true);
    expect(isCacheableApiRequest('GET', '/api/jobs/12/questionnaire')).toBe(true);
    expect(isCacheableApiRequest('GET', '/api/jobs/12/site-information')).toBe(true);
    expect(isCacheableApiRequest('GET', '/api/jobs/12/survey-sessions/abc/responses')).toBe(true);
  });

  it('never caches auth, mutations, or the job/user endpoints shared with Manager and Team Lead', () => {
    expect(isCacheableApiRequest('GET', '/api/auth/refresh')).toBe(false);
    expect(isCacheableApiRequest('POST', '/api/surveyor/jobs/1/media')).toBe(false);
    expect(isCacheableApiRequest('PUT', '/api/jobs/12/site-information')).toBe(false);
    expect(isCacheableApiRequest('GET', '/api/jobs')).toBe(false);
    expect(isCacheableApiRequest('GET', '/api/jobs/12')).toBe(false);
    expect(isCacheableApiRequest('GET', '/api/user/team')).toBe(false);
    expect(isCacheableApiRequest('GET', '/api/jobs/12/survey-sessions/abc/media')).toBe(false);
  });

  it('recognises map tile hosts only', () => {
    expect(isTileRequest('a.tile.opentopomap.org', '/5/10/10.png')).toBe(true);
    expect(isTileRequest('server.arcgisonline.com', '/ArcGIS/rest/services/World_Imagery/MapServer/tile/5/10/10')).toBe(true);
    expect(isTileRequest('server.arcgisonline.com', '/arcgis/rest/services/other')).toBe(false);
    expect(isTileRequest('example.com', '/tile/1/2/3.png')).toBe(false);
  });
});

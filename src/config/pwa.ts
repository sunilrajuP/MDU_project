// Build-time switch for the service worker. `VITE_DISABLE_SW=true` stops registration and, on the next page load,
// unregisters any worker (and deletes its caches) left behind by an earlier build. Use it as a kill switch.
export const SW_ENABLED: boolean = import.meta.env.VITE_DISABLE_SW !== 'true';

/** The worker is only built for production; `vite dev` serves no /sw.js. */
export const SW_URL = '/sw.js';

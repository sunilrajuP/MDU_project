// Lets the background download wait until My Jobs has drawn its list, so the surveyor's own screen is never competing
// with ~60 background requests. It waits only while the surveyor is actually on My Jobs, and never longer than
// `timeoutMs`; anywhere else (a reload straight into a runbook, say) the download simply starts.

import { PATHS } from '@/app/paths';
import { onRequestCacheCleared } from '@/api/requestCache';

export const JOB_LIST_WAIT_MS = 4_000;

let rendered = false;
const waiters = new Set<() => void>();

export function markJobListRendered(): void {
  rendered = true;
  waiters.forEach((resolve) => resolve());
  waiters.clear();
}

// A new sign-in starts with a list that has not been drawn yet.
onRequestCacheCleared(() => { rendered = false; });

const onMyJobs = () => typeof window !== 'undefined' && window.location.pathname.replace(/\/+$/, '') === PATHS.SURVEYOR_ROOT;

export function waitForJobList(timeoutMs: number = JOB_LIST_WAIT_MS): Promise<void> {
  if (rendered || timeoutMs <= 0 || !onMyJobs()) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => { window.clearTimeout(timer); waiters.delete(done); resolve(); };
    const timer = window.setTimeout(done, timeoutMs);
    waiters.add(done);
  });
}

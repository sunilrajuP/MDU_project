import 'fake-indexeddb/auto';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { resetSyncRunner } from '@/features/survey/sync/syncRunner';
import { resumeSync } from '@/features/survey/sync/uploadPause';
import { clearRequestCache } from '@/api/requestCache';
import { setAutosaveDelay } from '@/features/survey/sync/autosave';

// Existing screen tests expect an edit to be sent at once; the debounce has its own tests (autosave.test.ts).
setAutosaveDelay(0);

// fake-indexeddb clones values with Node's structuredClone, which turns jsdom Blobs/Files into empty objects. Real
// browsers store and return genuine Blobs, so keep Blob references intact to let code read back what it stored.
const nativeClone = globalThis.structuredClone.bind(globalThis);
function cloneKeepingBlobs<T>(value: T, options?: StructuredSerializeOptions): T {
  const walk = (input: unknown): unknown => {
    if (input instanceof Blob) return input;
    if (Array.isArray(input)) return input.map(walk);
    if (input && typeof input === 'object' && Object.getPrototypeOf(input) === Object.prototype) {
      return Object.fromEntries(Object.entries(input).map(([key, entry]) => [key, walk(entry)]));
    }
    return nativeClone(input, options);
  };
  return walk(value) as T;
}
globalThis.structuredClone = cloneKeepingBlobs;

// A test that leaves a sync hanging (e.g. a gated fetch) must not starve the next test's engine.
afterEach(async () => {
  cleanup();
  clearRequestCache(); // answers cached by one test must never reach the next
  resetSyncRunner();
  resumeSync();
  // Writes a just-unmounted page still had in flight must land now, not inside the next test after its DB is cleared.
  await new Promise<void>((resolve) => { setTimeout(resolve, 40); });
});

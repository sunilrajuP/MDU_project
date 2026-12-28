// Shared plumbing between the capture modal (CaptureFlow) and the Photo Markup Editor page.
// The capture modal saves the original photo, then opens the editor as its own page; the editor page returns to
// the page that opened it. Nothing here touches React state, so both sides (and tests) can use it directly.

import type { NavigateFunction } from 'react-router-dom';
import type { useUploadSurveyMediaMutation } from '@/api/surveyorApi';
import { isStorageFullError, mediaItemKey, mediaRepo } from '@/data/repos/mediaRepo';
import { describeStorage, readStorageHealth } from '../sync/storage';
import type { MediaContext } from '@/types/surveyor';

export interface BackendUploadTarget {
  jobId: number | string;
  sessionId: number | string;
  itemId: number;
  floorId?: number | string;
  unitId?: string;
}

/** The page (with its history state) the editor returns to. */
export interface PhotoEditorReturn {
  pathname: string;
  search: string;
  state: unknown;
}

/** What the Photo Markup Editor page needs to edit one stored photo. */
export interface PhotoEditorTarget {
  jobRef: string;
  mediaId: string;
  context: MediaContext;
  /** Question text, shown under the editor title. */
  itemLabel: string;
  backendUpload?: BackendUploadTarget;
  localOnly?: boolean;
  returnTo: PhotoEditorReturn;
}

/** Router state of the editor page. */
export interface PhotoEditorState {
  photoEditor: PhotoEditorTarget;
}

export function readPhotoEditorState(state: unknown): PhotoEditorTarget | null {
  if (!state || typeof state !== 'object' || !('photoEditor' in state)) return null;
  const target = (state as PhotoEditorState).photoEditor;
  if (!target || typeof target.mediaId !== 'string' || typeof target.jobRef !== 'string' || !target.context ||
      !target.returnTo || typeof target.returnTo.pathname !== 'string') return null;
  return target;
}

// ── Returning to the page that opened the editor ────────────────────────────────────────────────────────────

/** The editor most recently opened in this session; it can simply step back in history to its opener. */
let openedEditor: string | null = null;

export function markEditorOpened(mediaId: string) {
  openedEditor = mediaId;
}

/**
 * Leaves the editor. Stepping back keeps browser history clean (no duplicate runbook entry); after a reload or a
 * deep link there is no opener entry, so the return page replaces the editor instead.
 */
export function leaveEditor(navigate: NavigateFunction, target: PhotoEditorTarget) {
  if (openedEditor === target.mediaId) {
    openedEditor = null;
    void navigate(-1);
    return;
  }
  void navigate(
    { pathname: target.returnTo.pathname, search: target.returnTo.search },
    { replace: true, state: target.returnTo.state },
  );
}

// ── Scrolling back to the question the photo belongs to ─────────────────────────────────────────────────────

let focusRequest: string | null = null;

export const evidenceKey = (jobRef: string, context: MediaContext) => `${jobRef}|${mediaItemKey(context)}`;

export function requestEvidenceFocus(key: string) {
  focusRequest = key;
}

/** True once for the evidence block the editor was opened from, when it mounts again. */
export function takeEvidenceFocus(key: string): boolean {
  if (focusRequest !== key) return false;
  focusRequest = null;
  return true;
}

// ── Original photos captured in this session ────────────────────────────────────────────────────────────────

// The capture keeps the original in memory: the editor shows it without re-reading IndexedDB and can retry its
// upload. Entries are dropped when the editor closes.
const capturedOriginals = new Map<string, Blob>();
// The original upload starts when the photo is confirmed; markup must wait for it instead of uploading it twice.
const originalUploads = new Map<string, Promise<void>>();

export function rememberCapturedOriginal(mediaId: string, blob: Blob) {
  capturedOriginals.set(mediaId, blob);
}

export function capturedOriginal(mediaId: string): Blob | undefined {
  return capturedOriginals.get(mediaId);
}

export function trackOriginalUpload(mediaId: string, upload: Promise<void>) {
  originalUploads.set(mediaId, upload);
  void upload.then(() => {
    if (originalUploads.get(mediaId) === upload) originalUploads.delete(mediaId);
  }, () => undefined);
}

/** The original upload still running (or failed) for this photo, if this session started one. */
export function pendingOriginalUpload(mediaId: string): Promise<void> | undefined {
  return originalUploads.get(mediaId);
}

export function forgetOriginalUpload(mediaId: string) {
  originalUploads.delete(mediaId);
}

export function forgetCapturedOriginal(mediaId: string) {
  capturedOriginals.delete(mediaId);
}

// ── Uploads ─────────────────────────────────────────────────────────────────────────────────────────────────

type UploadSurveyMedia = ReturnType<typeof useUploadSurveyMediaMutation>[0];

export const SAVE_ERROR = 'This could not be saved on the device. Free up storage and try again; your capture is still here.';
export const STORAGE_FULL_ERROR = 'This device is out of storage, so the photo could not be saved. Delete unused photos or apps, then tap Use again; your capture is still here.';
export const STORAGE_FULL_MARKUP_ERROR = 'The original photo is saved, but there is no storage left to save the markup. Free some space and save the markup again; your markup is still here.';
export const STORAGE_FULL_AFTER_SAVE_ERROR = 'The photo is saved on this device, but there is no storage left to finish setting it up. Free some space, then tap Use again; nothing has been lost.';

/** Error text for a failed save; for a storage failure it adds the browser's usage figures to help diagnose it. */
export async function failureMessage(failure: unknown, storageFullText: string): Promise<string> {
  if (!isStorageFullError(failure)) return SAVE_ERROR;
  try {
    return `${storageFullText} (${describeStorage(await readStorageHealth())})`;
  } catch {
    return storageFullText;
  }
}

export const uploadError = (reason: unknown) =>
  reason && typeof reason === 'object' && 'message' in reason && typeof reason.message === 'string'
    ? reason.message : 'Please try again.';

/** Uploads the untouched original to the survey-session media API and records that it is on the server. */
export async function uploadOriginalPhoto(
  upload: UploadSurveyMedia,
  target: BackendUploadTarget | undefined,
  photo: { id: string; file: Blob; capturedAt: string; context: MediaContext; width?: number; height?: number },
) {
  if (!target) throw new Error('The survey media upload target is missing.');
  await upload({ ...target, kind: 'PHOTO', file: photo.file, metadata: {
    capturedAt: photo.capturedAt, width: photo.width, height: photo.height,
    floorCode: photo.context.floorCode, unitId: target.unitId,
  } }).unwrap();
  await mediaRepo.markOriginalUploaded(photo.id);
}

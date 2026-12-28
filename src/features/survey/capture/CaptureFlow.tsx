import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Modal } from '@/components/ui/Modal';
import { useUploadMediaMutation } from '@/api/surveyorApi';
import { PATHS } from '@/app/paths';
import { mediaRepo } from '@/data/repos/mediaRepo';
import { kickSync, queueMediaUpload } from '../sync/outboxClient';
import { useAppSelector } from '@/store/hooks';
import { selectAuth } from '@/features/auth/authSlice';
import type { MediaAttachment, MediaContext, MediaKind } from '@/types/surveyor';
import { CameraStep } from './CameraStep';
import { PreviewStep } from './PreviewStep';
import { formatCaptureStamp } from './captureFormat';
import { FALLBACK_PALETTE } from './markup';
import { loadImage, makeThumbnail, renderMarkedBlob, type LoadedImage } from './imageUtils';
import {
  STORAGE_FULL_AFTER_SAVE_ERROR,
  STORAGE_FULL_ERROR,
  evidenceKey,
  failureMessage,
  markEditorOpened,
  rememberCapturedOriginal,
  requestEvidenceFocus,
  type BackendUploadTarget,
  type PhotoEditorState,
} from './photoEditorFlow';

export type { BackendUploadTarget } from './photoEditorFlow';

export interface CaptureFlowProps {
  jobRef: string;
  context: MediaContext;
  /** Question text, shown under the modal title. */
  itemLabel: string;
  kind: MediaKind;
  /** Open the Photo Markup Editor page for already stored evidence instead of capturing a new photo. */
  editMediaId?: string;
  /** When set, photos upload to the survey-session media API instead of the legacy runbook endpoint. */
  backendUpload?: BackendUploadTarget;
  localOnly?: boolean;
  onComplete: (attachment: MediaAttachment) => void;
  onClose: () => void;
}

type Step = 'capture' | 'preview';

interface Captured {
  blob: Blob;
  durationSec: number | null;
  capturedAt: string;
}

function stepTitle(step: Step, kind: MediaKind): string {
  const noun = kind === 'photo' ? 'photo' : 'video';
  if (step === 'preview') return `Review ${noun}`;
  return kind === 'photo' ? 'Photo Capture' : 'Video Capture';
}

/**
 * ONE reusable evidence flow used by every question:
 * capture -> preview (Retake / Use) -> Photo Markup Editor page -> back to the question with its thumbnail.
 * The original is persisted first and never modified; markup is stored as a separate copy by the editor page.
 */
export function CaptureFlow({ jobRef, context, itemLabel, kind, editMediaId, backendUpload, localOnly, onComplete, onClose }: Readonly<CaptureFlowProps>) {
  const navigate = useNavigate();
  const location = useLocation();
  const surveyorName = useAppSelector(selectAuth).name;
  const [uploadMedia] = useUploadMediaMutation();

  const [step, setStep] = useState<Step>('capture');
  const [captured, setCaptured] = useState<Captured | null>(null);
  const [mediaId, setMediaId] = useState<string | null>(null);
  const [capturedAt, setCapturedAt] = useState<string>(() => new Date().toISOString());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const openedForEdit = useRef<string | null>(null);
  // Set once the photo's upload is queued, so a retry after a later failure does not skip (or repeat) the queueing.
  const uploadQueued = useRef(false);

  const stamp = formatCaptureStamp(capturedAt, surveyorName);
  const attachment = (id: string, photoNumber?: number): MediaAttachment => ({ id, kind, capturedAt, hasMarkup: false, photoNumber });

  /** The editor is its own page; it returns here (same page, same history state) when it closes. */
  function openEditor(id: string) {
    const state: PhotoEditorState = {
      photoEditor: {
        jobRef, mediaId: id, context, itemLabel, backendUpload, localOnly,
        returnTo: { pathname: location.pathname, search: location.search, state: location.state },
      },
    };
    markEditorOpened(id);
    requestEvidenceFocus(evidenceKey(jobRef, context));
    void navigate(PATHS.SURVEYOR_PHOTO_EDITOR_ROUTE, { state });
  }

  // Editing stored evidence goes straight to the editor page (once, even when effects run twice).
  useEffect(() => {
    if (!editMediaId || openedForEdit.current === editMediaId) return;
    openedForEdit.current = editMediaId;
    openEditor(editMediaId);
    onClose();
    // Runs once per requested photo; the location it returns to is the one it was opened from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editMediaId]);

  function handleCaptured(blob: Blob, durationSec: number | null) {
    setCaptured({ blob, durationSec, capturedAt: new Date().toISOString() });
    setCapturedAt(new Date().toISOString());
    setError(undefined);
    setStep('preview');
  }

  async function handleUse() {
    if (!captured) return;
    setBusy(true);
    setError(undefined);
    const id = mediaId ?? crypto.randomUUID();
    let photoNumber: number | undefined;
    let savedOnDevice = !!mediaId;
    let loaded: LoadedImage | undefined;
    try {
      // Persist before confirming success; on failure the capture stays in memory for retry.
      if (!mediaId) {
        const stored = await mediaRepo.addOriginal({
          id,
          jobRef,
          kind,
          mimeType: captured.blob.type || (kind === 'photo' ? 'image/jpeg' : 'video/webm'),
          context,
          capturedAt,
          capturedBy: surveyorName ?? 'Surveyor',
          durationSec: captured.durationSec,
          originalBlob: captured.blob,
        });
        savedOnDevice = true;
        setMediaId(id);
        photoNumber = stored.photoNumber;
        if (kind === 'photo') {
          rememberCapturedOriginal(id, captured.blob);
          // Small preview for lists; failure here never loses the capture.
          void makeThumbnail(captured.blob).then((thumb) => mediaRepo.saveThumb(id, thumb)).catch(() => undefined);
        }
        if (!localOnly && !backendUpload) void uploadMedia({
          jobRef,
          file: captured.blob,
          meta: {
            clientMediaId: id,
            kind,
            mimeType: captured.blob.type,
            sizeBytes: captured.blob.size,
            capturedAt,
            capturedBy: surveyorName ?? 'Surveyor',
            context,
            durationSec: captured.durationSec,
          },
        })
          .unwrap()
          .then(() => mediaRepo.markSynced(id))
          .catch(() => undefined); // stays 'pending'; the sync queue retries when online
      }
      if (!localOnly && backendUpload && !uploadQueued.current) {
        // Saved on the device first; the outbox uploads it now if online, otherwise when connectivity returns.
        // Outside the `!mediaId` block: if queueing failed (e.g. out of space) the retry must queue it, not skip it.
        await queueMediaUpload({ id, jobRef }, backendUpload);
        uploadQueued.current = true;
        kickSync(jobRef);
      }
      if (kind === 'video') {
        onComplete(attachment(id, photoNumber));
        return;
      }
      // Second stored version: numbered copy without annotations. The original blob above is never touched;
      // a failure here must not lose the capture, and annotating later replaces this copy.
      if (!mediaId) {
        try {
          loaded = await loadImage(captured.blob);
          try {
            const numbered = await renderMarkedBlob(loaded, [], FALLBACK_PALETTE, { stamp, tag: context.tag, photoNumber });
            await mediaRepo.saveMarkedCopy(id, numbered);
          } finally {
            loaded.dispose();
            loaded = undefined;
          }
        } catch {
          /* the numbered copy is regenerated when the photo is next opened or marked up */
        }
      }
      // The photo is attached as soon as it is saved; markup is optional and happens on the editor page.
      onComplete(attachment(id, photoNumber));
      openEditor(id);
    } catch (failure) {
      loaded?.dispose(); // a failure after decoding must not leave its object URL alive
      setError(await failureMessage(failure, savedOnDevice ? STORAGE_FULL_AFTER_SAVE_ERROR : STORAGE_FULL_ERROR));
    } finally {
      setBusy(false);
    }
  }

  if (editMediaId) return null;

  return (
    <Modal
      flush
      title={stepTitle(step, kind)}
      subtitle={`${jobRef} · ${itemLabel}`}
      onClose={onClose}
    >
      {step === 'capture' && <CameraStep kind={kind} onCaptured={handleCaptured} />}
      {step === 'preview' && captured && (
        <PreviewStep
          blob={captured.blob}
          kind={kind}
          stamp={stamp}
          busy={busy}
          error={error}
          onRetake={() => {
            setCaptured(null);
            setStep('capture');
          }}
          onUse={() => void handleUse()}
        />
      )}
    </Modal>
  );
}

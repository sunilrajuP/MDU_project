import { useEffect, useRef, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { StatusChip } from '@/components/ui/StatusChip';
import { useUploadMediaMutation, useSaveMediaMarkupMutation } from '@/api/surveyorApi';
import { isStorageFullError, mediaRepo } from '@/data/repos/mediaRepo';
import { kickSync, queueMarkup, queueMediaUpload } from '../sync/outboxClient';
import { describeStorage, readStorageHealth } from '../sync/storage';
import { useAppSelector } from '@/store/hooks';
import { selectAuth } from '@/features/auth/authSlice';
import type { MarkupObject, MediaAttachment, MediaContext, MediaKind } from '@/types/surveyor';
import { CameraStep } from './CameraStep';
import { PreviewStep } from './PreviewStep';
import { MarkupEditor, type MarkupResult } from './MarkupEditor';
import { formatCaptureStamp } from './captureFormat';
import { FALLBACK_PALETTE } from './markup';
import { loadImage, makeThumbnail, renderMarkedBlob, type LoadedImage } from './imageUtils';

export interface CaptureFlowProps {
  jobRef: string;
  context: MediaContext;
  /** Question text, shown under the modal title. */
  itemLabel: string;
  kind: MediaKind;
  /** Re-open the markup editor for already stored evidence instead of capturing a new photo. */
  editMediaId?: string;
  /** When set, photos upload to the survey-session media API instead of the legacy runbook endpoint. */
  backendUpload?: BackendUploadTarget;
  localOnly?: boolean;
  onComplete: (attachment: MediaAttachment) => void;
  onClose: () => void;
}

export interface BackendUploadTarget {
  jobId: number | string;
  sessionId: number | string;
  itemId: number;
  floorId?: number | string;
  unitId?: string;
}

type Step = 'loading' | 'capture' | 'preview' | 'markup';

interface Captured {
  blob: Blob;
  durationSec: number | null;
  capturedAt: string;
}

function stepTitle(step: Step, kind: MediaKind): string {
  if (step === 'markup') return 'Photo Markup Editor';
  const noun = kind === 'photo' ? 'photo' : 'video';
  if (step === 'preview') return `Review ${noun}`;
  return kind === 'photo' ? 'Photo Capture' : 'Video Capture';
}

const SAVE_ERROR = 'This could not be saved on the device. Free up storage and try again; your capture is still here.';
const STORAGE_FULL_ERROR = 'This device is out of storage, so the photo could not be saved. Delete unused photos or apps, then tap Use again; your capture is still here.';
const STORAGE_FULL_MARKUP_ERROR = 'The original photo is saved, but there is no storage left to save the markup. Free some space and save the markup again; your markup is still here.';
const STORAGE_FULL_AFTER_SAVE_ERROR = 'The photo is saved on this device, but there is no storage left to finish setting it up. Free some space, then tap Use again; nothing has been lost.';

/** Error text for a failed save; for a storage failure it adds the browser's usage figures to help diagnose it. */
async function failureMessage(failure: unknown, storageFullText: string): Promise<string> {
  if (!isStorageFullError(failure)) return SAVE_ERROR;
  const base = storageFullText;
  try {
    return `${base} (${describeStorage(await readStorageHealth())})`;
  } catch {
    return base;
  }
}

/**
 * ONE reusable evidence flow used by every question:
 * capture -> preview (Retake / Use) -> markup editor -> attach thumbnail to the question.
 * The original is persisted first and never modified; markup is stored as a separate copy.
 */
export function CaptureFlow({ jobRef, context, itemLabel, kind, editMediaId, backendUpload, localOnly, onComplete, onClose }: Readonly<CaptureFlowProps>) {
  const surveyorName = useAppSelector(selectAuth).name;
  const [uploadMedia] = useUploadMediaMutation();
  const [saveMediaMarkup] = useSaveMediaMarkupMutation();

  const [step, setStep] = useState<Step>(editMediaId ? 'loading' : 'capture');
  const [captured, setCaptured] = useState<Captured | null>(null);
  const [mediaId, setMediaId] = useState<string | null>(editMediaId ?? null);
  const [photoNumber, setPhotoNumber] = useState<number>();
  const [capturedAt, setCapturedAt] = useState<string>(() => new Date().toISOString());
  const [image, setImage] = useState<LoadedImage | null>(null);
  const [initialMarkup, setInitialMarkup] = useState<{ objects: MarkupObject[]; note: string }>({ objects: [], note: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [savedMarkupAttachment, setSavedMarkupAttachment] = useState<MediaAttachment>();
  // Set once the photo's upload is queued, so a retry after a later failure does not skip (or repeat) the queueing.
  const uploadQueued = useRef(false);

  useEffect(() => () => image?.dispose(), [image]);

  // Edit mode: load the stored original and its vector markup, then jump straight to the editor.
  useEffect(() => {
    if (!editMediaId) return undefined;
    let cancelled = false;
    void (async () => {
      const record = await mediaRepo.get(editMediaId);
      if (cancelled) return;
      if (record?.kind !== 'photo') {
        onClose();
        return;
      }
      const loaded = await loadImage(record.originalBlob);
      if (cancelled) {
        loaded.dispose();
        return;
      }
      setPhotoNumber(record.photoNumber ?? await mediaRepo.ensurePhotoNumber(record.id));
      setCapturedAt(record.capturedAt);
      setInitialMarkup({ objects: record.markup?.objects ?? [], note: record.markup?.note ?? '' });
      setImage(loaded);
      setStep('markup');
    })().catch(() => {
      if (!cancelled) onClose();
    });
    return () => {
      cancelled = true;
    };
  }, [editMediaId, onClose]);

  const stamp = formatCaptureStamp(capturedAt, surveyorName);
  const attachment = (id: string, hasMarkup: boolean): MediaAttachment => ({ id, kind, capturedAt, hasMarkup, photoNumber });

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
    let newPhotoNumber: number | undefined;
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
        newPhotoNumber = stored.photoNumber;
        setPhotoNumber(newPhotoNumber);
        if (kind === 'photo') {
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
        onComplete(attachment(id, false));
        return;
      }
      loaded = await loadImage(captured.blob);
      // Second stored version: numbered copy without annotations. The original blob above is never touched;
      // a failure here must not lose the capture, and annotating later replaces this copy.
      if (!mediaId) {
        try {
          const numbered = await renderMarkedBlob(loaded, [], FALLBACK_PALETTE, { stamp, tag: context.tag, photoNumber: newPhotoNumber });
          await mediaRepo.saveMarkedCopy(id, numbered);
        } catch {
          /* the numbered copy is regenerated when the photo is next opened or marked up */
        }
      }
      setImage(loaded);
      loaded = undefined; // now owned by state; its effect cleanup disposes it
      setStep('markup');
    } catch (failure) {
      loaded?.dispose(); // a failure after decoding must not leave its object URL alive
      setError(await failureMessage(failure, savedOnDevice ? STORAGE_FULL_AFTER_SAVE_ERROR : STORAGE_FULL_ERROR));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveMarkup({ objects, note, palette }: MarkupResult) {
    if (!image || !mediaId) return;
    if (objects.length === 0 && !note.trim()) {
      handleCancelMarkup();
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const markedBlob = await renderMarkedBlob(image, objects, palette, { stamp, tag: context.tag, photoNumber });
      const markup = { objects, note, updatedAt: new Date().toISOString() };
      const original = await mediaRepo.get(mediaId);
      if (!original) throw new Error('The saved original photo could not be found.');
      await mediaRepo.saveMarkup(mediaId, markedBlob, markup);
      setSavedMarkupAttachment(attachment(mediaId, objects.length > 0));
      if (!localOnly && backendUpload) {
        // The media API has no markup endpoint: the marked-up copy is uploaded as its own photo, the original stays.
        await queueMarkup({ id: mediaId, jobRef }, backendUpload);
        kickSync(jobRef);
      } else if (!localOnly) {
        void saveMediaMarkup({ jobRef, mediaId, clientRequestId: crypto.randomUUID(), markup, markedFile: markedBlob })
          .unwrap()
          .then(() => mediaRepo.markSynced(mediaId))
          .catch(() => undefined);
      }
      onComplete(attachment(mediaId, objects.length > 0));
    } catch (failure) {
      setError(await failureMessage(failure, STORAGE_FULL_MARKUP_ERROR));
      setBusy(false);
    }
  }

  // Cancelling markup keeps the already-confirmed original (no markup); in edit mode it just closes.
  function handleCancelMarkup() {
    if (savedMarkupAttachment) {
      onComplete(savedMarkupAttachment);
      return;
    }
    if (editMediaId || !mediaId) {
      onClose();
      return;
    }
    onComplete(attachment(mediaId, false));
  }

  return (
    <Modal
      flush
      title={stepTitle(step, kind)}
      subtitle={`${jobRef} · ${itemLabel}`}
      headerAction={step === 'markup' ? <StatusChip tone="brand">Draft markup</StatusChip> : undefined}
      onClose={step === 'markup' ? handleCancelMarkup : onClose}
      closeLabel={step === 'markup' ? 'Close markup editor' : 'Close'}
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
      {step === 'markup' && image && (
        <MarkupEditor
          image={image}
          initialObjects={initialMarkup.objects}
          initialNote={initialMarkup.note}
          stamp={stamp}
          saving={busy}
          error={error}
          onSave={(result) => void handleSaveMarkup(result)}
          onCancel={handleCancelMarkup}
        />
      )}
    </Modal>
  );
}

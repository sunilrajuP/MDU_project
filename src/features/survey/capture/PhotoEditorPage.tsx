import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { X } from 'lucide-react';
import { useSaveMediaMarkupMutation, useUploadSurveyMediaMutation } from '@/api/surveyorApi';
import { PATHS } from '@/app/paths';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { StatusChip } from '@/components/ui/StatusChip';
import { mediaRepo } from '@/data/repos/mediaRepo';
import { selectAuth } from '@/features/auth/authSlice';
import { useAppSelector } from '@/store/hooks';
import type { MarkupObject } from '@/types/surveyor';
import { MarkupEditor, type MarkupResult } from './MarkupEditor';
import { formatCaptureStamp } from './captureFormat';
import { loadImage, renderMarkedBlob, type LoadedImage } from './imageUtils';
import {
  SAVE_ERROR,
  capturedOriginal,
  forgetCapturedOriginal,
  forgetOriginalUpload,
  leaveEditor,
  pendingOriginalUpload,
  readPhotoEditorState,
  uploadError,
  uploadOriginalPhoto,
  type PhotoEditorTarget,
} from './photoEditorFlow';
import styles from './PhotoEditorPage.module.scss';

/**
 * Photo Markup Editor as its own page. It is opened from a runbook photo (right after capture, or with the pencil
 * on an attached photo) and returns to that page when the markup is saved or cancelled.
 */
export function PhotoEditorPage() {
  const { state } = useLocation();
  const target = readPhotoEditorState(state);
  if (!target) return <Navigate to={PATHS.SURVEYOR_ROOT} replace />;
  return <PhotoEditor key={target.mediaId} target={target} />;
}

interface LoadedPhoto {
  image: LoadedImage;
  objects: MarkupObject[];
  note: string;
  capturedAt: string;
  photoNumber?: number;
}

function PhotoEditor({ target }: Readonly<{ target: PhotoEditorTarget }>) {
  const { jobRef, mediaId, context, itemLabel, backendUpload, localOnly } = target;
  const navigate = useNavigate();
  const surveyorName = useAppSelector(selectAuth).name;
  const [uploadSurveyMedia] = useUploadSurveyMediaMutation();
  const [saveMediaMarkup] = useSaveMediaMarkupMutation();
  const [photo, setPhoto] = useState<LoadedPhoto>();
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  // The stored original (or the in-memory capture) and any vector markup saved earlier.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const record = await mediaRepo.get(mediaId);
      if (record?.kind !== 'photo') throw new Error('This photo is no longer saved on this device.');
      const photoNumber = record.photoNumber ?? await mediaRepo.ensurePhotoNumber(record.id);
      const image = await loadImage(capturedOriginal(mediaId) ?? record.originalBlob);
      if (cancelled) {
        image.dispose();
        return;
      }
      setPhoto({
        image,
        objects: record.markup?.objects ?? [],
        note: record.markup?.note ?? '',
        capturedAt: record.capturedAt,
        photoNumber,
      });
    })().catch((reason: unknown) => {
      if (!cancelled) setLoadError(reason instanceof Error ? reason.message : 'The photo could not be opened.');
    });
    return () => {
      cancelled = true;
    };
  }, [mediaId]);

  useEffect(() => () => photo?.image.dispose(), [photo]);

  // An original upload started by the capture can still fail after the editor opened.
  useEffect(() => {
    let active = true;
    pendingOriginalUpload(mediaId)?.catch((reason: unknown) => {
      if (active) setError(`Original photo is saved on this device, but could not be uploaded. ${uploadError(reason)}`);
    });
    return () => {
      active = false;
    };
  }, [mediaId]);

  // Closing keeps the original (already attached to the question) and any markup already saved on the device.
  function close() {
    forgetCapturedOriginal(mediaId);
    leaveEditor(navigate, target);
  }

  async function handleSave({ objects, note, palette }: MarkupResult) {
    if (!photo) return;
    if (objects.length === 0 && !note.trim()) {
      close();
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const stamp = formatCaptureStamp(photo.capturedAt, surveyorName);
      const markedBlob = await renderMarkedBlob(photo.image, objects, palette, { stamp, tag: context.tag, photoNumber: photo.photoNumber });
      const markup = { objects, note, updatedAt: new Date().toISOString() };
      const original = await mediaRepo.get(mediaId);
      if (!original) throw new Error('The saved original photo could not be found.');
      await mediaRepo.saveMarkup(mediaId, markedBlob, markup);
      if (!localOnly && backendUpload) {
        // The media API has no markup endpoint: the marked-up copy is uploaded as its own photo, the original stays.
        try {
          if (!original.originalUploaded && original.syncStatus !== 'synced') {
            let uploaded = false;
            const inFlight = pendingOriginalUpload(mediaId);
            if (inFlight) {
              try {
                await inFlight;
                uploaded = true;
              } catch {
                forgetOriginalUpload(mediaId); // failed: upload it again below
              }
            }
            if (!uploaded) {
              await uploadOriginalPhoto(uploadSurveyMedia, backendUpload, {
                id: mediaId,
                file: capturedOriginal(mediaId) ?? original.originalBlob,
                capturedAt: original.capturedAt,
                context,
                width: photo.image.width,
                height: photo.image.height,
              });
            }
          }
          await uploadSurveyMedia({ ...backendUpload, kind: 'MARKUP', file: markedBlob, metadata: {
            capturedAt: markup.updatedAt, width: photo.image.width, height: photo.image.height,
            floorCode: context.floorCode, unitId: backendUpload.unitId,
          } }).unwrap();
        } catch (reason: unknown) {
          await mediaRepo.markFailed(mediaId);
          setError(`Markup is saved on this device, but could not be uploaded. ${uploadError(reason)}`);
          setBusy(false);
          return;
        }
        await mediaRepo.markSynced(mediaId);
      } else if (!localOnly) {
        void saveMediaMarkup({ jobRef, mediaId, clientRequestId: crypto.randomUUID(), markup, markedFile: markedBlob })
          .unwrap()
          .then(() => mediaRepo.markSynced(mediaId))
          .catch(() => undefined);
      }
      close();
    } catch {
      setError(SAVE_ERROR);
      setBusy(false);
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titles}>
          <h1 className={styles.title}>Photo Markup Editor</h1>
          <p className={styles.subtitle}>{jobRef} · {itemLabel}</p>
        </div>
        <button type="button" className={styles.close} onClick={close} aria-label="Close markup editor" disabled={busy}>
          <X size={18} aria-hidden="true" />
        </button>
        {/* <StatusChip tone="brand">Draft markup</StatusChip> */}
      </header>

      <main className={styles.main}>
        {loadError ? (
          <div className={styles.message}>
            <Callout tone="danger">This photo could not be opened: {loadError}</Callout>
            <Button type="button" variant="outline" onClick={close}>Back to the survey</Button>
          </div>
        ) : !photo ? (
          <p className={styles.message} role="status">Loading photo…</p>
        ) : (
          <MarkupEditor
            image={photo.image}
            initialObjects={photo.objects}
            initialNote={photo.note}
            stamp={formatCaptureStamp(photo.capturedAt, surveyorName)}
            saving={busy}
            error={error}
            onSave={(result) => void handleSave(result)}
            onCancel={close}
          />
        )}
      </main>
    </div>
  );
}

import { useEffect, useId, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { Callout } from '@/components/ui/Callout';
import { Modal } from '@/components/ui/Modal';
import { StatusChip, type ChipTone } from '@/components/ui/StatusChip';
import type { MediaRecord } from '@/data/db/schema';
import { mediaRepo } from '@/data/repos/mediaRepo';
import { useObjectUrl } from '../../capture/hooks';
import { RequiredIndicator } from '../shell/RequiredIndicator';
import { describeMarkup } from './previewAnswers';
import styles from './SurveyPreview.module.scss';

/** One question and the answer given, ready to show. */
export interface PreviewAnswer {
  key: string;
  prompt: string;
  /** Marks the question with a red asterisk. */
  required?: boolean;
  /** The answer as display lines (several for multi-field questions); empty when not answered yet. */
  lines: string[];
  note?: string;
  /** Where the question's photos are stored (mediaItemKey); the photos and their markup are shown under the answer. */
  mediaKey?: string;
  /** The answer is the photos themselves, so their "Photo attached" line gives way to the thumbnails. */
  photoAnswer?: boolean;
  /** Shown instead of "Not answered", e.g. "Not uploaded" for a floor plan. */
  emptyText?: string;
}

/** Questions shown together: the whole step, or one floor or unit of a step repeated per floor. */
export interface PreviewGroup {
  key: string;
  title?: string;
  answers: PreviewAnswer[];
}

export interface PreviewStep {
  key: string;
  number: number;
  title: string;
  status: string;
  tone: ChipTone;
  groups: PreviewGroup[];
  /** Pre-flight Validation lists the checks still open instead of questions. */
  checks?: { key: string; title: string; required?: boolean; detail: string }[];
  /** Shown when the step has nothing to list. */
  empty?: string;
}

interface SurveyPreviewProps {
  /** The job whose stored photos (and their markup) are shown. */
  jobRef: string;
  /** e.g. "MDU-000090 · Hyde Creek, Warburton VIC 3799". */
  subtitle: string;
  steps: PreviewStep[];
  /** Mandatory items still outstanding (from Pre-flight Validation); omitted while that step is hidden. */
  outstanding?: number;
  onClose: () => void;
}

type PhotoState =
  | { status: 'loading' }
  | { status: 'ready'; byKey: Map<string, MediaRecord[]> }
  | { status: 'error'; message: string };

const NO_PHOTOS: MediaRecord[] = [];

const hasMarkup = (record: MediaRecord) => !!record.markedBlob && (record.markup?.objects.length ?? 0) > 0;

/** The job's photos from this device, grouped by the question they belong to (in capture order). */
function useJobPhotos(jobRef: string): PhotoState {
  const [state, setState] = useState<PhotoState>({ status: 'loading' });
  useEffect(() => {
    let active = true;
    mediaRepo.forJob(jobRef).then((records) => {
      if (!active) return;
      const byKey = new Map<string, MediaRecord[]>();
      for (const record of records) {
        if (record.kind !== 'photo') continue;
        byKey.set(record.itemKey, [...(byKey.get(record.itemKey) ?? NO_PHOTOS), record]);
      }
      setState({ status: 'ready', byKey });
    }).catch((reason: unknown) => {
      if (active) setState({ status: 'error', message: reason instanceof Error ? reason.message : String(reason) });
    });
    return () => { active = false; };
  }, [jobRef]);
  return state;
}

/** One photo: the marked-up copy (the original when it has no markup) and a list of what was drawn on it. */
function PreviewPhoto({ record, name, question }: Readonly<{ record: MediaRecord; name: string; question: string }>) {
  const url = useObjectUrl(record.markedBlob ?? record.originalBlob);
  const [enlarged, setEnlarged] = useState(false);
  const annotations = describeMarkup(record.markup);
  const markedUp = hasMarkup(record);
  const note = record.markup?.note.trim();
  const ToggleIcon = enlarged ? Minimize2 : Maximize2;
  return (
    <li className={enlarged ? `${styles.photo} ${styles.photoEnlarged}` : styles.photo}>
      <figure className={styles.figure}>
        <button type="button" className={styles.thumb} aria-pressed={enlarged} onClick={() => setEnlarged((value) => !value)}
          aria-label={`Enlarge ${name} for ${question}`}>
          {url
            ? <img src={url} alt="" className={styles.image} />
            : <span className={styles.imagePending}>Loading photo…</span>}
          <span className={styles.toggleIcon} aria-hidden="true"><ToggleIcon size={14} /></span>
        </button>
        <figcaption className={styles.caption}>
          <span className={styles.captionHeader}>
            <span className={styles.photoName}>{name}</span>
            <StatusChip tone={markedUp ? 'brand' : 'neutral'}>{markedUp ? 'Marked up' : 'No markup'}</StatusChip>
          </span>
          {annotations.length > 0 && (
            <ul className={styles.annotations} aria-label={`Markup on ${name}`}>
              {annotations.map((annotation) => <li key={annotation}>{annotation}</li>)}
            </ul>
          )}
          {note && <span className={styles.markupNote}>Markup note: {note}</span>}
        </figcaption>
      </figure>
    </li>
  );
}

/** Read-only review of every survey step's questions, answers, photos and photo markup, as a full-screen overlay. */
export function SurveyPreview({ jobRef, subtitle, steps, outstanding, onClose }: Readonly<SurveyPreviewProps>) {
  const headingId = useId();
  const photos = useJobPhotos(jobRef);
  const photosFor = (answer: PreviewAnswer) =>
    (photos.status === 'ready' && answer.mediaKey && photos.byKey.get(answer.mediaKey)) || NO_PHOTOS;

  return (
    <Modal title="Survey preview" subtitle={subtitle} size="full" closeLabel="Close preview" onClose={onClose}>
      <div className={styles.preview}>
        <p className={styles.intro}>Check every answer and photo before you submit. Close the preview to change anything.</p>
        {outstanding !== undefined && (outstanding > 0
          ? <Callout tone="warning">{outstanding} mandatory item{outstanding === 1 ? ' is' : 's are'} still outstanding. See Pre-flight Validation below.</Callout>
          : <Callout tone="success">All mandatory checks pass.</Callout>)}
        {photos.status === 'error' && <Callout tone="danger">Photos could not be loaded: {photos.message}</Callout>}

        {steps.map((step) => {
          const stepPhotos = step.groups.flatMap((group) => group.answers.flatMap(photosFor));
          const markedUp = stepPhotos.filter(hasMarkup).length;
          return (
            <section key={step.key} className={styles.step} aria-labelledby={`${headingId}-${step.key}`}>
              <header className={styles.stepHeader}>
                <span className={styles.number} aria-hidden="true">{String(step.number).padStart(2, '0')}</span>
                <h3 id={`${headingId}-${step.key}`} className={styles.stepTitle}>{step.title}</h3>
                <StatusChip tone={step.tone}>{step.status}</StatusChip>
              </header>
              {stepPhotos.length > 0 && (
                <p className={styles.photoSummary}>
                  {stepPhotos.length} photo{stepPhotos.length === 1 ? '' : 's'} · {markedUp} marked up
                </p>
              )}

              {step.checks && step.checks.length > 0 && (
                <ul className={styles.checks}>
                  {step.checks.map((check) => (
                    <li key={check.key}>
                      <span className={styles.checkTitle}>{check.title}<RequiredIndicator required={!!check.required} /></span>
                      <span className={styles.checkDetail}>{check.detail}</span>
                    </li>
                  ))}
                </ul>
              )}

              {step.groups.map((group) => (
                <div key={group.key} className={styles.group}>
                  {group.title && <h4 className={styles.groupTitle}>{group.title}</h4>}
                  <dl className={styles.answers}>
                    {group.answers.map((answer) => {
                      const answerPhotos = photosFor(answer);
                      // A photo question is answered by its photos: count them rather than "Photo attached".
                      const photoCount = answer.photoAnswer && answerPhotos.length
                        ? `${answerPhotos.length} photo${answerPhotos.length === 1 ? '' : 's'}` : '';
                      const lines = photoCount ? [photoCount] : answer.lines;
                      return (
                        <div key={answer.key} className={styles.row}>
                          <dt className={styles.prompt}>{answer.prompt}<RequiredIndicator required={!!answer.required} /></dt>
                          <dd className={styles.answer}>
                            {lines.map((line, index) => <span key={index} className={styles.line}>{line}</span>)}
                            {!lines.length && <span className={styles.missing}>{answer.emptyText ?? 'Not answered'}</span>}
                            {answer.note && <span className={styles.note}>Note: {answer.note}</span>}
                          </dd>
                          {answerPhotos.length > 0 && (
                            <dd className={styles.photos}>
                              <ul className={styles.photoList} aria-label={`Photos for ${answer.prompt}`}>
                                {answerPhotos.map((record, index) => (
                                  <PreviewPhoto key={record.id} record={record} question={answer.prompt}
                                    name={`Photo ${record.photoNumber ?? index + 1}`} />
                                ))}
                              </ul>
                            </dd>
                          )}
                        </div>
                      );
                    })}
                  </dl>
                </div>
              ))}

              {step.empty && <p className={styles.empty}>{step.empty}</p>}
            </section>
          );
        })}
      </div>
    </Modal>
  );
}

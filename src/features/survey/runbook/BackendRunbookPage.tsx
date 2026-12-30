import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronUp, Eye, Settings } from 'lucide-react';
import { useJobRef } from '@/app/useJobRef';
import { surveyorApi, useGetBackendSurveyQuery, useSaveBackendSurveyAnswersMutation, useSaveFloorConfigurationMutation, useSaveSurveyProgressMutation, useSubmitBackendSurveyMutation } from '@/api/surveyorApi';
import { PATHS } from '@/app/paths';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { ChoiceGroup } from '@/components/ui/ChoiceGroup';
import { CountSelect } from '@/components/ui/CountSelect';
import { DatePicker } from '@/components/ui/DatePicker';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import inputStyles from '@/components/ui/Input.module.scss';
import { TimePicker } from '@/components/ui/TimePicker';
import { StatusChip } from '@/components/ui/StatusChip';
import { backendSurveyRepo, pendingAnswer, withCompletion, withLocalUnitDraft } from '@/data/repos/backendSurveyRepo';
import { jobsRepo } from '@/data/repos/jobsRepo';
import { runbookRepo } from '@/data/repos/runbookRepo';
import { mediaItemKey, mediaRepo } from '@/data/repos/mediaRepo';
import { isNetworkAvailable } from '@/dev/devNetwork';
import type { BackendSurveyRecord } from '@/data/db/schema';
import { selectAuth } from '@/features/auth/authSlice';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { isItemValueComplete, normalizeChoice, optionValues, type LocalSurveyUnit, type LocalUnitDraft, type SurveyAnswer, type SurveyCardAnswers, type SurveyItem, type SurveySection } from '@/types/backendSurvey';
import type { MediaAttachment, MediaContext, SectionKey } from '@/types/surveyor';
import { EvidenceCapture } from '../capture/EvidenceCapture';
import { useBrowserOnlineStatus, useOnlineStatus } from '../useOnlineStatus';
import { RunbookShell, StepsToggle } from './shell/RunbookShell';
import { StepsPanel, type StepItem } from './shell/StepsPanel';
import { RequiredIndicator } from './shell/RequiredIndicator';
import { RUNBOOK_MAIN_ID } from './shell/runbookLayout';
import { PreflightChecklist, type ChecklistItem } from './sections/preflight/PreflightChecklist';
import { SurveyPreview, type PreviewAnswer, type PreviewGroup, type PreviewStep } from './preview/SurveyPreview';
import { answerLines } from './preview/previewAnswers';
import { DEFAULT_FLOORS } from './config/internalConfig';
import { floorGroup, orderFloors, unitLabel } from './logic/internal';
import { emptyFloor } from './model/defaults';
import type { FloorDef, InternalData } from './model/types';
import { ConfigureFloorsDialog } from './sections/internal/ConfigureFloorsDialog';
import floorStyles from './sections/internal/FloorTabs.module.scss';
import unitStyles from './sections/internal/InternalPreview.module.scss';
import styles from './RunbookPage.module.scss';

const SECTION_KEYS: Record<string, SectionKey> = {
  WHS: 'whs',
  BFD_WIZARD: 'bfd',
  EXTERNAL_NETWORK: 'external',
  INTERNAL_NETWORK: 'internal',
  FLOOR_PLANS: 'floorPlans',
  NBN_DESIGN: 'nbnDesign',
  BOM: 'bom',
  PRE_FLIGHT: 'preflight',
  SIGN_OFF: 'signoff',
};

// Sections whose every question carries photo upload + markup.
const PHOTO_SECTIONS = new Set<SectionKey>(['external']);

// Only these sections collect a per-question note.
const NOTE_SECTIONS = new Set<SectionKey>(['whs', 'external', 'internal']);

// NBN Design Inputs' site counts (the number fields of the built-in NBN section). Its other questions
// (Fibre TV, MDU solution, design choices, notes, plans) are not counts.
const NBN_COUNT_PROMPTS = new Set(['floors (above ground)', 'basement levels', 'total eup (letterbox)', 'common areas', 'business / p2p']);

/** Text questions answered with a count: 1–5 from a list, or a number typed after choosing Other. */
const isCountQuestion = (key: SectionKey, item: SurveyItem) =>
  key === 'bfd' || (key === 'nbnDesign' && NBN_COUNT_PROMPTS.has(item.prompt.trim().replace(/\s+/g, ' ').toLowerCase()));

const answerKey =(sectionId: number, itemId: number) => `${sectionId}:${itemId}`;

/** The open step and floor tab live in the router state, so coming back from the photo editor reopens them. */
interface RunbookPlace {
  step?: SectionKey;
  floor?: string;
}

const STEP_KEYS = new Set<string>(Object.values(SECTION_KEYS));

function runbookPlace(state: unknown): RunbookPlace {
  if (!state || typeof state !== 'object') return {};
  const { step, floor } = state as Record<string, unknown>;
  return {
    step: typeof step === 'string' && STEP_KEYS.has(step) ? step as SectionKey : undefined,
    floor: typeof floor === 'string' ? floor : undefined,
  };
}

function RememberRunbookPlace({ step, floor }: Readonly<{ step: SectionKey; floor: string }>) {
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const state = location.state && typeof location.state === 'object' ? location.state as Record<string, unknown> : {};
    if (state.step === step && (state.floor ?? '') === floor) return;
    void navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: { ...state, step, floor } });
  }, [step, floor, location, navigate]);
  return null;
}

const PREFLIGHT_TITLE = 'Pre-flight Validation';
const STEP_TITLE_ID = 'runbook-step-title';
const PREVIEW_BUTTON_ID = 'runbook-preview';
const FLOOR_CONFIGURATION_ANSWER_ITEM_ID = 4;
const isReadOnly = (status: string) => ['submitted', 'approved'].includes(status.toLowerCase());
const retryableFailure = (status: unknown) => status === 0 || (typeof status === 'number' && status >= 500);
const message = (error: unknown) =>
  error instanceof Error ? error.message
    : typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'
      ? error.message : 'Please try again.';

function answerFor(record: BackendSurveyRecord, section: SurveySection, item: SurveyItem): SurveyAnswer {
  return pendingAnswer(record, section.id, item.id) ?? {
    itemId: item.id,
    value: item.responseValue ?? '',
    isFlagged: item.isFlagged,
    note: item.note ?? '',
  };
}

function cardsForSection(record: BackendSurveyRecord, sectionId: number): SurveyCardAnswers[] {
  const section = record.survey.sections.find((entry) => entry.id === sectionId);
  if (!section) throw new Error('The survey section could not be found.');
  const supported = (item: SurveyItem) =>
    item.answerType === 'TEXT' || item.answerType === 'YES_NO' || item.answerType === 'YES_NO_NA' ||
    item.answerType === 'DROPDOWN' || item.answerType === 'PHOTO';
  const ordered = (items: SurveyItem[]) => [...items].sort((left, right) => left.sortOrder - right.sortOrder);
  const localAnswer = (answer: SurveyAnswer | undefined, item: SurveyItem, scope: { floorCode: string; unitId?: string }): SurveyAnswer => ({
    ...(answer ?? { itemId: item.id, value: '', isFlagged: false, note: '' }),
    itemId: item.id,
    ...scope,
    ...(item.answerType === 'PHOTO' ? { photo: true } : {}),
  });
  const answers: SurveyAnswer[] = section.repeatPerFloor
    ? (() => {
        const floors = orderFloors(floorsFor(record, section));
        const floorItems = section.code === 'INTERNAL_NETWORK'
          ? section.floorItems ?? NO_ITEMS
          : section.floorItems ?? section.items;
        const unitItems = section.code === 'INTERNAL_NETWORK'
          ? section.unitItems ?? section.items
          : section.unitItems ?? NO_ITEMS;
        const configuredFloorCodes = new Set(floors.map((floor) => floor.code));
        const floorAnswers = floorAnswersFor(record, section);
        const floorScopedAnswers = floors.flatMap((floor) =>
          ordered(floorItems).filter(supported).map((item) =>
            localAnswer(floorAnswers[floor.code]?.[item.id], item, { floorCode: floor.code })));
        const unitScopedAnswers = localUnitsFor(record, section)
          .filter((unit) => configuredFloorCodes.has(unitFloor(unit)))
          .flatMap((unit) => ordered(unitItems).filter(supported).map((item) =>
            localAnswer(unit.answers[item.id], item, { floorCode: unitFloor(unit), unitId: unit.label })));
        // Blank floor/unit answers are only worth sending to clear a value the server already holds.
        const worthSending = (answer: SurveyAnswer) => answer.photo || answer.isFlagged ||
          !!answer.value.trim() || !!answer.note.trim() || !!section.savedAnswers?.some((saved) =>
            saved.itemId === answer.itemId && saved.floorCode === answer.floorCode && saved.unitId === answer.unitId &&
            (saved.isFlagged || !!saved.value.trim() || !!saved.note.trim()));
        // The server rejects an item that is not part of the section.
        const hasFloorConfigurationItem = section.items.some((item) => item.id === FLOOR_CONFIGURATION_ANSWER_ITEM_ID);
        return [
          ...(!hasFloorConfigurationItem ? [] : [{
            itemId: FLOOR_CONFIGURATION_ANSWER_ITEM_ID,
            value: JSON.stringify(floors),
            isFlagged: false,
            note: '',
          }]),
          ...floorScopedAnswers.filter(worthSending),
          ...unitScopedAnswers.filter(worthSending),
        ];
      })()
    : ordered(section.items)
      .filter(supported)
      .map((item): SurveyAnswer => item.answerType === 'PHOTO'
        ? { ...answerFor(record, section, item), photo: true }
        : answerFor(record, section, item));
  return [{ sectionId: section.id, answers }];
}

const isAnswered = (answer: SurveyAnswer | undefined) => !!answer?.value.trim();
const NO_ITEMS: SurveyItem[] = [];

const saveKey = (record: BackendSurveyRecord, section: SurveySection) => `${record.survey.sessionId}:${section.id}`;
/** A rejection the same answers would get again: only changed answers are worth sending in the background. */
const refusedSave = (status: unknown) => status === 400 || status === 422;

/** Whether a section has local changes not yet saved: edited answers, or a floor / unit draft changed since its last sync. */
function sectionChanges(record: BackendSurveyRecord, section: SurveySection, syncedDrafts: Map<string, string>) {
  const draft = section.repeatPerFloor ? localDraftFor(record, section) : undefined;
  const draftSnapshot = draft ? JSON.stringify(draft) : undefined;
  return {
    changed: section.items.some((item) => pendingAnswer(record, section.id, item.id) !== undefined) ||
      (draftSnapshot !== undefined && syncedDrafts.get(saveKey(record, section)) !== draftSnapshot),
    draftSnapshot,
  };
}

/**
 * Whether to send a section's answers, so the same answers never go to the server twice: not when exactly these were
 * last sent for it (accepted, or refused as invalid). Otherwise background sync sends local changes, and Next also saves
 * a step not sent yet. `lastSent` is forgotten when a photo changes, as the server may then accept refused answers.
 */
function shouldSend(changed: boolean, payload: string, lastSent: string | undefined, byNext: boolean): boolean {
  if (lastSent === payload) return false;
  return changed || (byNext && lastSent === undefined);
}

function FloorQuestionCount({ jobRef, sessionId, sectionKey, floorCode, items, answers, photoRevision }: Readonly<{
  jobRef: string;
  sessionId: string;
  sectionKey: SectionKey;
  floorCode: string;
  items: SurveyItem[];
  answers: Record<number, SurveyAnswer>;
  photoRevision: number;
}>) {
  const [photos, setPhotos] = useState<{ answered: number; error: string }>();

  useEffect(() => {
    let active = true;
    const photoItems = items.filter((item) => item.answerType === 'PHOTO');
    void Promise.all(photoItems.map((item) => mediaRepo.forItem(jobRef, {
      sectionKey,
      itemCode: `session-${sessionId}-item-${item.id}`,
      floorCode,
    }))).then((results) => {
      if (active) setPhotos({ answered: results.filter((records) => records.some((record) => record.kind === 'photo')).length, error: '' });
    }).catch((error: unknown) => {
      if (active) setPhotos({ answered: 0, error: message(error) });
    });
    return () => { active = false; };
  }, [jobRef, sessionId, sectionKey, floorCode, items, photoRevision]);

  const textAnswered = items.filter((item) => item.answerType !== 'PHOTO' && isAnswered(answers[item.id])).length;
  const countId = `backend-floor-count-${floorCode}`;
  if (!photos) return <span id={countId} className={floorStyles.count}>Loading</span>;
  if (photos.error) return <span id={countId} className={floorStyles.count} title={photos.error}>Photo count unavailable</span>;
  return <span id={countId} className={floorStyles.count}
    aria-label={`${textAnswered + photos.answered} of ${items.length} floor questions answered`}>
    {textAnswered + photos.answered}/{items.length}
  </span>;
}

interface PhotoTarget {
  jobRef: string;
  jobId: number;
  sessionId: string;
  sectionKey: SectionKey;
  disabled: boolean;
  hideCapture?: boolean;
  floorCode?: string;
  unitId?: string;
  unitLabel?: string;
  onLocalChange?: () => void;
  onPhotoCount?: (count: number) => void;
}

/** Photo capture (with markup) for one survey item. Uploads go to the survey-session media API. */
function ItemPhotos({ item, target }: Readonly<{ item: SurveyItem; target: PhotoTarget }>) {
  const context: MediaContext = {
    sectionKey: target.sectionKey,
    itemCode: target.floorCode ? `session-${target.sessionId}-item-${item.id}` : `item-${item.id}`,
    floorCode: target.floorCode,
    unitId: target.unitId,
    tag: `${target.sectionKey === 'internal' ? target.floorCode ?? 'Internal'
      : target.sectionKey === 'nbnDesign' ? 'NBN Design Inputs' : 'External'} · ${item.code}`,
  };
  const [media, setMedia] = useState<MediaAttachment[]>([]);
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    let active = true;
    void mediaRepo.forItem(target.jobRef, context).then((records) => {
      if (active) {
        const photos = records.filter((record) => record.kind === 'photo')
          .map((record) => mediaRepo.toAttachment(record));
        setMedia(photos);
        target.onPhotoCount?.(photos.length);
      }
    }).catch((reason: unknown) => { if (active) setLoadError(message(reason)); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.jobRef, target.sectionKey, target.sessionId, target.floorCode, target.unitId, item.id]);
  return (
    <>
    {loadError && <Callout tone="danger">Could not load photos: {loadError}</Callout>}
    <EvidenceCapture
      jobRef={target.jobRef}
      context={context}
      itemLabel={item.prompt}
      value={media}
      allowVideo={false}
      disabled={target.disabled}
      hideCapture={target.hideCapture}
      onChange={(next) => { setMedia(next); target.onPhotoCount?.(next.length); target.onLocalChange?.(); }}
      backendUpload={{ jobId: target.jobId, sessionId: target.sessionId, itemId: item.id,
        floorId: target.floorCode, unitId: target.unitLabel }}
    />
    </>
  );
}

function FloorPlanCapture({ jobRef, floorCode, floorName, disabled }: Readonly<{
  jobRef: string;
  floorCode: string;
  floorName: string;
  disabled: boolean;
}>) {
  const [media, setMedia] = useState<MediaAttachment[]>([]);
  const [loadError, setLoadError] = useState('');
  const context: MediaContext = {
    sectionKey: 'floorPlans',
    itemCode: 'floorPlan',
    floorCode,
    tag: `${floorCode} · floor plan`,
  };

  useEffect(() => {
    let active = true;
    void mediaRepo.forItem(jobRef, {
      sectionKey: 'floorPlans',
      itemCode: 'floorPlan',
      floorCode,
      tag: `${floorCode} · floor plan`,
    }).then((records) => {
      if (active) {
        setMedia(records.map((record) => mediaRepo.toAttachment(record)));
      }
    }).catch((reason: unknown) => {
      if (active) setLoadError(message(reason));
    });
    return () => { active = false; };
  }, [jobRef, floorCode]);

  return (
    <>
      {loadError && <Callout tone="danger">Could not load floor-plan photos: {loadError}</Callout>}
      <EvidenceCapture
        variant="plan"
        planLabel={floorCode}
        jobRef={jobRef}
        context={context}
        itemLabel={`${floorName} floor plan`}
        value={media}
        allowVideo={false}
        disabled={disabled}
        localOnly
        onChange={setMedia}
      />
    </>
  );
}

/** Sign-off text questions that are really a date / time: picked from the design-system pickers instead of typed. */
const pickerKind = (prompt: string): 'date' | 'time' | undefined =>
  /\bdate\b/i.test(prompt) ? 'date' : /\btime\b/i.test(prompt) ? 'time' : undefined;

/** Sign-off questions about who is surveying and when. */
const isSurveyorName = (prompt: string) => /\bsurveyor(?:'s)? name\b/i.test(prompt);
const isSurveyDate = (prompt: string) => /\bsurvey date\b/i.test(prompt);
const PAST_DATE_MESSAGE = 'Survey date cannot be in the past.';
const todayDate = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};
const isPastDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && value < todayDate();

function mandatoryItemComplete(item: SurveyItem, value: string): boolean {
  if (!item.options?.length) return isItemValueComplete(item, value);
  const values = optionValues(value);
  return item.options.every((option) => (values[option.key] ?? '').trim() !== '');
}

function Question({
  item, answer, showNote, photoTarget, onChange, idSuffix = '', disabled = false, picker,  validate = false, promptInHeader = false, asCount = false, fixedValue,
}: Readonly<{ item: SurveyItem; answer: SurveyAnswer; showNote: boolean; photoTarget?: PhotoTarget; onChange: (answer: SurveyAnswer) => void; idSuffix?: string; disabled?: boolean; picker?: 'date' | 'time'; validate?: boolean; promptInHeader?: boolean;
  /** Answer a plain text question with a count: 1–5 from a list, or a number typed after choosing Other. */
  asCount?: boolean;
  /** A value the app owns (the signed-in surveyor's name): shown read-only and saved over any earlier answer. */
  fixedValue?: string }>) {
  useEffect(() => {
    if (fixedValue && !disabled && answer.value !== fixedValue) onChange({ ...answer, value: fixedValue });
    // onChange is recreated on every render; the answer only needs correcting when it differs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixedValue, disabled, answer.value]);
  const minDate = isSurveyDate(item.prompt) ? todayDate() : undefined;
  const pastDate = !!minDate && !disabled && isPastDate(answer.value);
  const missing = validate && item.isRequired && !mandatoryItemComplete(item, answer.value);
  const errorId = `survey-error-${item.sectionId}-${item.id}${idSuffix}`;
  if (item.answerType === 'PHOTO') {
    if (photoTarget) {
      return (
        <div id={`survey-item-${item.sectionId}-${item.id}${idSuffix}`}
          className={promptInHeader ? styles.question : `${styles.question} ${styles.questionCard}`}>
          {!promptInHeader && <p className={styles.prompt}>{item.prompt}<RequiredIndicator required={item.isRequired} /></p>}
          {showNote && <Input id={`survey-note-${item.sectionId}-${item.id}${idSuffix}`} label="Note (Optional)"
            value={answer.note} disabled={disabled} onChange={(event) => onChange({ ...answer, note: event.target.value, photo: true })} />}
          <ItemPhotos item={item} target={{ ...photoTarget, disabled }} />
        </div>
      );
    }
    return <>
      <Callout tone="warning">{item.prompt}<RequiredIndicator required={item.isRequired} />: photo upload is not available yet.</Callout>
      {validate && item.isRequired && !item.isAnswered && <span className={inputStyles.error} role="alert">Please add a photo.</span>}
    </>;
  }
  if (item.answerType === 'DROPDOWN' && !item.choiceOptions?.length) {
    return <Callout tone="warning">{item.prompt}<RequiredIndicator required={item.isRequired} />: no options are configured for this field.</Callout>;
  }
  if (!['TEXT', 'YES_NO', 'YES_NO_NA', 'DROPDOWN'].includes(item.answerType)) {
    return <Callout tone="warning">{item.prompt}<RequiredIndicator required={item.isRequired} />: unsupported answer type {item.answerType}.</Callout>;
  }
  return (
    <div className={promptInHeader ? styles.question : `${styles.question} ${styles.questionCard}`}>
      {item.answerType === 'TEXT' && item.options?.length ? (
        <fieldset id={`survey-item-${item.sectionId}-${item.id}${idSuffix}`} className={styles.questions} disabled={disabled}
          aria-label={promptInHeader ? item.prompt : undefined}>
          {!promptInHeader && <legend>{item.prompt}<RequiredIndicator required={item.isRequired} /></legend>}
          {item.options.map((option, index) => {
            const values = optionValues(answer.value);
            const optionMissing = validate && item.isRequired && !(values[option.key] ?? '').trim();
            const optionErrorId = `${errorId}-${index}`;
            return (
              <Input
                key={option.key}
                id={`survey-item-${item.sectionId}-${item.id}${idSuffix}-${index}`}
                label={option.label}
                labelSuffix={<RequiredIndicator required={item.isRequired && !!option.required} />}
                aria-required={(item.isRequired && option.required) || undefined}
                aria-invalid={optionMissing || undefined}
                aria-describedby={optionMissing ? optionErrorId : undefined}
                error={optionMissing ? 'Please complete this field.' : undefined}
                errorId={optionErrorId}
                inputMode={option.type === 'NUMBER' ? 'numeric' : undefined}
                value={values[option.key] ?? ''}
                disabled={disabled}
                onChange={(event) => {
                  const next = { ...values, [option.key]: event.target.value };
                  const filled = Object.values(next).some((entry) => entry.trim() !== '');
                  onChange({ ...answer, value: filled ? JSON.stringify(next) : '' });
                }}
              />
            );
          })}
        </fieldset>
      ) : item.answerType === 'TEXT' && picker ? (
        <div className={inputStyles.field}>
          {!promptInHeader && <label htmlFor={`survey-item-${item.sectionId}-${item.id}${idSuffix}`} className={inputStyles.label}>
            {item.prompt}
            <RequiredIndicator required={item.isRequired} />
          </label>}
          {picker === 'date' ? (
            <DatePicker
              id={`survey-item-${item.sectionId}-${item.id}${idSuffix}`}
              label={item.prompt}
              value={answer.value}
              required={item.isRequired}
              disabled={disabled}
              min={minDate}
              onChange={(value) => onChange({ ...answer, value })}
            />
          ) : (
            <TimePicker
              id={`survey-item-${item.sectionId}-${item.id}${idSuffix}`}
              label={item.prompt}
              value={answer.value}
              required={item.isRequired}
              disabled={disabled}
              onChange={(value) => onChange({ ...answer, value })}
            />
          )}
          {pastDate && <span className={inputStyles.error} role="alert">{PAST_DATE_MESSAGE}</span>}
        </div>
      ) : item.answerType === 'TEXT' && asCount ? (
        <CountSelect
          id={`survey-item-${item.sectionId}-${item.id}${idSuffix}`}
          label={item.prompt}
          hideLabel={promptInHeader}
          labelSuffix={<RequiredIndicator required={item.isRequired} />}
          required={item.isRequired}
          error={missing ? 'Field is required.' : undefined}
          errorId={errorId}
          value={answer.value}
          disabled={disabled}
          onChange={(value) => onChange({ ...answer, value })}
        />
      ) : item.answerType === 'TEXT' ? (
        <Input
          id={`survey-item-${item.sectionId}-${item.id}${idSuffix}`}
          label={item.prompt}
          hideLabel={promptInHeader}
          labelSuffix={<RequiredIndicator required={item.isRequired} />}
          aria-required={item.isRequired || undefined}
          aria-invalid={missing || undefined}
          aria-describedby={missing ? errorId : undefined}
          error={missing ? 'Field is required.' : undefined}
          errorId={errorId}
          value={answer.value}
          disabled={disabled}
          readOnly={!!fixedValue}
          onChange={(event) => onChange({ ...answer, value: event.target.value })}
        />
      ) : item.answerType === 'YES_NO' || item.answerType === 'YES_NO_NA' ? (
        <>
          {/* Yes / No / N/A sits to the right of the question when there is room (Figma question card). */}
          <div className={styles.choiceRow}>
            {!promptInHeader && <p className={styles.prompt}>{item.prompt}<RequiredIndicator required={item.isRequired} /></p>}
            <ChoiceGroup
              label={item.prompt}
              required={item.isRequired}
              error={missing ? 'Field is required.' : undefined}
              errorId={errorId}
              options={item.answerType === 'YES_NO'
                ? [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]
                : [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }, { value: 'N/A', label: 'N/A' }]}
              value={normalizeChoice(answer.value) || null}
              disabled={disabled}
              onChange={(value) => onChange({ ...answer, value })}
            />
          </div>
          {missing && <span id={errorId} className={inputStyles.error} role="alert">Field is required.</span>}
        </>
      ) : (
        <>
          {!promptInHeader && <p className={styles.prompt}>{item.prompt}<RequiredIndicator required={item.isRequired} /></p>}
          <ChoiceGroup
            label={item.prompt}
            required={item.isRequired}
            error={missing ? 'Field is required.' : undefined}
            errorId={errorId}
            options={item.choiceOptions!.map(({ value, label }) => ({ value, label }))}
            value={answer.value || null}
            disabled={disabled}
            onChange={(value) => onChange({ ...answer, value })}
          />
          {missing && <span id={errorId} className={inputStyles.error} role="alert">Field is required.</span>}
        </>
      )}
      
      {/* <label>
        <input type="checkbox" checked={answer.isFlagged} onChange={(event) => onChange({ ...answer, isFlagged: event.target.checked })} />
        {' '}Flag this answer
      </label> */}
      {photoTarget && <ItemPhotos item={item} target={{ ...photoTarget, disabled }} />}
      {!photoTarget && item.minPhotos > 0 && <Callout tone="warning">This item also requires photos. Photo upload is not available yet.</Callout>}
    {showNote && (
        <Input
          id={`survey-note-${item.sectionId}-${item.id}${idSuffix}`}
          label="Note (Optional)"
          value={answer.note}
          disabled={disabled}
          onChange={(event) => onChange({ ...answer, note: event.target.value })}
        />
      )}
    </div>
  );
}

function InternalQuestion(props: Readonly<{
  item: SurveyItem;
  answer: SurveyAnswer;
  onChange: (answer: SurveyAnswer) => void;
  idSuffix?: string;
  local?: boolean;
  photoTarget?: PhotoTarget;
  disabled?: boolean;
}>) {
  const [expanded, setExpanded] = useState(true);
  const [photoCount, setPhotoCount] = useState(0);
  const headerId = useId();
  const bodyId = `${headerId}-body`;
  const answered = props.item.answerType === 'PHOTO' ? photoCount > 0 || (!props.local && props.item.isAnswered) : props.answer.value.trim() !== '';
  return (
    <section className={styles.internalQuestion} aria-label={props.item.prompt}>
      <h3 className={styles.internalQuestionHeading} aria-labelledby={`${headerId}-title`}>
        <button
          type="button"
          id={headerId}
          className={styles.internalQuestionHeader}
          aria-expanded={expanded}
          aria-controls={bodyId}
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${props.item.prompt}`}
          onClick={() => setExpanded((open) => !open)}
        >
          <span className={[styles.internalQuestionIcon, answered ? styles.answered : ''].filter(Boolean).join(' ')} aria-hidden="true">
            {answered ? <Check size={14} /> : '!'}
          </span>
          <span id={`${headerId}-title`} className={styles.internalQuestionTitle}>{props.item.prompt}<RequiredIndicator required={props.item.isRequired} /></span>
          <StatusChip tone={answered ? 'success' : 'warning'}>{answered ? 'Captured' : props.item.isRequired ? 'Missing' : 'Pending'}</StatusChip>
          <span className={styles.internalQuestionToggle} aria-hidden="true">
            {expanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </span>
        </button>
      </h3>
      {expanded && <div id={bodyId} aria-labelledby={headerId} className={styles.internalQuestionBody}><Question {...props}
        photoTarget={props.photoTarget && { ...props.photoTarget, disabled: props.disabled ?? props.photoTarget.disabled, onPhotoCount: setPhotoCount }} showNote promptInHeader /></div>}
    </section>
  );
}

function localUnitsFor(record: BackendSurveyRecord, section: SurveySection): LocalSurveyUnit[] {
  return localDraftFor(record, section)?.units ?? [];
}

const unitFloor = (unit: LocalSurveyUnit) => unit.floorCode ?? DEFAULT_FLOORS[0].code;

function localDraftFor(record: BackendSurveyRecord, section: SurveySection): LocalUnitDraft | undefined {
  const draft = record.localUnitDraft;
  if (draft?.sessionId === record.survey.sessionId && draft.sectionId === section.id) return draft;
  return record.archivedUnitDrafts?.find((entry) =>
    entry.sessionId === record.survey.sessionId && entry.sectionId === section.id);
}

function floorsFor(record: BackendSurveyRecord, section: SurveySection): FloorDef[] {
  const draft = record.localUnitDraft;
  const matching = draft?.sessionId === record.survey.sessionId && draft.sectionId === section.id
    ? draft
    : record.archivedUnitDrafts?.find((entry) =>
      entry.sessionId === record.survey.sessionId && entry.sectionId === section.id);
  const shared = matching?.floors?.length ? matching
    : draft?.sessionId === record.survey.sessionId ? draft
      : record.archivedUnitDrafts?.find((entry) => entry.sessionId === record.survey.sessionId);
  if (shared?.floors) return shared.floors;
  if (shared?.units.length) return [...new Set(shared.units.map(unitFloor))].map((code) =>
    DEFAULT_FLOORS.find((floor) => floor.code === code) ??
    { code, name: code, kind: code.startsWith('B') ? 'basement' : 'above' });
  return [];
}

function floorAnswersFor(record: BackendSurveyRecord, section: SurveySection): Record<string, Record<number, SurveyAnswer>> {
  return localDraftFor(record, section)?.floorAnswers ?? {};
}

/** Whether a section-level question (not repeated per floor or unit) is answered: the local edit if any, else the server's answer. */
function itemAnswered(record: BackendSurveyRecord, section: SurveySection, item: SurveyItem, photoKeys: Set<string>): boolean {
  const key = SECTION_KEYS[section.code];
  if (key === 'nbnDesign' && item.answerType === 'PHOTO') return item.isAnswered || photoKeys.has(`${section.id}:${item.id}::`);
  // WHS and BFD need every sub-field of a multi-value question, not only the required ones.
  const mandatoryCard = key === 'whs' || key === 'bfd';
  const draft = pendingAnswer(record, section.id, item.id);
  const completeValue = mandatoryCard ? mandatoryItemComplete : isItemValueComplete;
  return draft ? completeValue(item, draft.value)
    : item.options?.length || (mandatoryCard && item.answerType !== 'PHOTO')
      ? completeValue(item, item.responseValue ?? '') : item.isAnswered;
}

/** One mandatory question (per floor and per unit in repeated sections) and whether it is answered on this device. */
interface MandatoryCheck {
  section: SurveySection;
  key: SectionKey;
  /** The row title, e.g. "L1: Riser photo" or "Unit L1-01: Entry photo". */
  title: string;
  prompt: string;
  detail: string;
  /** Field ids to scroll to when fixing it, best match first. */
  targetIds: string[];
  floorCode?: string;
  done: boolean;
}

/**
 * Every mandatory question of the survey, step by step. Pre-flight Validation lists the unanswered ones of the steps
 * before Sign-off; Submit is blocked while any one is unanswered. A photo counts once it is captured on this device.
 */
function mandatoryChecks(record: BackendSurveyRecord, photoKeys: Set<string>): MandatoryCheck[] {
  const hasPhoto = (sectionId: number, itemId: number, floorCode?: string, unitId?: string) =>
    photoKeys.has(`${sectionId}:${itemId}:${floorCode ?? ''}:${unitId ?? ''}`);
  const required = (items: SurveyItem[]) => items.filter((item) => item.isRequired).sort((x, y) => x.sortOrder - y.sortOrder);
  const sections = [...record.survey.sections]
    .filter((section) => SECTION_KEYS[section.code] && SECTION_KEYS[section.code] !== 'preflight')
    .sort((a, b) => a.sortOrder - b.sortOrder);
  return sections.flatMap((section) => {
    const key = SECTION_KEYS[section.code];
    const detail = (item: SurveyItem, where = '') =>
      `${section.title}${where}${item.answerType === 'PHOTO' ? ' · Photo' : ''} · MANDATORY`;
    if (!section.repeatPerFloor) {
      return required(section.items).map((item): MandatoryCheck => ({
        section, key, title: item.prompt, prompt: item.prompt, detail: detail(item),
        targetIds: [`survey-item-${section.id}-${item.id}`, `survey-note-${section.id}-${item.id}`],
        done: item.answerType === 'PHOTO'
          ? item.isAnswered || hasPhoto(section.id, item.id)
          : itemAnswered(record, section, item, photoKeys),
      }));
    }
    const checks: MandatoryCheck[] = [];
    const floors = orderFloors(floorsFor(record, section));
    if (key === 'internal') {
      const units = localUnitsFor(record, section).filter((unit) => floors.some((floor) => floor.code === unitFloor(unit)));
      for (const unit of units) {
        for (const item of required(section.unitItems ?? section.items)) {
          checks.push({
            section, key, title: `Unit ${unit.label}: ${item.prompt}`, prompt: item.prompt,
            detail: detail(item, ` · Floor ${unitFloor(unit)}`),
            targetIds: [`survey-item-${item.sectionId}-${item.id}-${unit.id}`], floorCode: unitFloor(unit),
            done: item.answerType === 'PHOTO'
              ? hasPhoto(section.id, item.id, unitFloor(unit), unit.id)
              : isItemValueComplete(item, unit.answers[item.id]?.value ?? ''),
          });
        }
      }
    }
    const floorItems = (key === 'floorPlans' ? section.floorItems?.length ? section.floorItems : section.items
      : section.floorItems) ?? NO_ITEMS;
    const answers = floorAnswersFor(record, section);
    const suffix = (floorCode: string) => key === 'internal' ? `-${floorCode}` : `-${section.id}-${floorCode}`;
    for (const floor of floors) {
      for (const item of required(floorItems)) {
        checks.push({
          section, key, title: `${floor.code}: ${item.prompt}`, prompt: item.prompt, detail: detail(item, ` · ${floor.name}`),
          targetIds: [`survey-item-${item.sectionId}-${item.id}${suffix(floor.code)}`], floorCode: floor.code,
          done: item.answerType === 'PHOTO'
            ? hasPhoto(section.id, item.id, floor.code)
            : isItemValueComplete(item, answers[floor.code]?.[item.id]?.value ?? ''),
        });
      }
    }
    return checks;
  });
}

function sectionProgress(record: BackendSurveyRecord, section: SurveySection, photoKeys: Set<string>) {
  const key = SECTION_KEYS[section.code];
  const photoAnswered = (item: SurveyItem, floorCode?: string, unitId?: string) =>
    photoKeys.has(`${section.id}:${item.id}:${floorCode ?? ''}:${unitId ?? ''}`);
  const progressItems = section.items;
  const serverAnswered = (item: SurveyItem) => itemAnswered(record, section, item, photoKeys);
  const serverCount = progressItems.filter(serverAnswered).length;
  const floors = section.repeatPerFloor ? floorsFor(record, section) : [];
  const units = key === 'internal'
    ? localUnitsFor(record, section).filter((unit) => floors.some((floor) => floor.code === unitFloor(unit)))
    : [];
  const unitItems = key === 'internal' ? section.unitItems ?? section.items : [];
  const floorItems = section.repeatPerFloor
    ? key === 'floorPlans' ? section.floorItems?.length ? section.floorItems : section.items
      : section.floorItems ?? NO_ITEMS
    : NO_ITEMS;
  const floorAnswers = floorAnswersFor(record, section);
  const localAnswered = (item: SurveyItem, answer: SurveyAnswer | undefined, floorCode: string, unitId?: string) =>
    item.answerType === 'PHOTO' ? photoAnswered(item, floorCode, unitId) : isItemValueComplete(item, answer?.value ?? '');
  const count = (section.repeatPerFloor ? 0 : serverCount) +
    floors.reduce((sum, floor) => sum + floorItems.filter((item) =>
      localAnswered(item, floorAnswers[floor.code]?.[item.id], floor.code)).length, 0) +
    units.reduce((sum, unit) => sum + unitItems.filter((item) =>
      localAnswered(item, unit.answers[item.id], unitFloor(unit), unit.id)).length, 0);
  const total = (section.repeatPerFloor ? 0 : progressItems.length) +
    floorItems.length * floors.length + unitItems.length * units.length;
  return {
    count,
    total,
    /** The step is shown as completed only when the backend says so. */
    done: section.isCompleted,
  };
}

/** A step's questions and the answers given, grouped the way the step shows them (floors, then units), for the preview. */
function previewGroups(record: BackendSurveyRecord, section: SurveySection, photoKeys: Set<string>): PreviewGroup[] {
  const key = SECTION_KEYS[section.code];
  const byOrder = (items: SurveyItem[]) => [...items].sort((a, b) => a.sortOrder - b.sortOrder);
  const hasPhoto = (item: SurveyItem, floorCode = '', unitId = '') => photoKeys.has(`${section.id}:${item.id}:${floorCode}:${unitId}`);
  // Photos are stored under the same context ItemPhotos captures them with: per session item on floors and units.
  const row = (item: SurveyItem, answer: SurveyAnswer | undefined, scope: string, photo: boolean, floorCode?: string, unitId?: string): PreviewAnswer => ({
    key: `${item.id}${scope}`,
    prompt: item.prompt,
    required: item.isRequired,
    lines: answerLines(item, answer?.value ?? '', { photo, picker: key === 'signoff' ? pickerKind(item.prompt) : undefined }),
    note: answer?.note?.trim() || undefined,
    mediaKey: mediaItemKey({
      sectionKey: key,
      itemCode: floorCode ? `session-${record.survey.sessionId}-item-${item.id}` : `item-${item.id}`,
      floorCode,
      unitId,
    }),
    photoAnswer: item.answerType === 'PHOTO',
  });
  const floorPlanRow = (floorCode: string): PreviewAnswer => ({
    key: `floor-plan-${floorCode}`,
    prompt: 'Floor plan',
    lines: [],
    mediaKey: mediaItemKey({ sectionKey: 'floorPlans', itemCode: 'floorPlan', floorCode }),
    photoAnswer: true,
    emptyText: 'Not uploaded',
  });

  if (!section.repeatPerFloor) {
    const items = byOrder(section.items);
    return items.length ? [{
      key: 'questions',
      answers: items.map((item) => row(item, answerFor(record, section, item), '', item.isAnswered || hasPhoto(item))),
    }] : [];
  }
  const floorItems = byOrder(key === 'floorPlans'
    ? section.floorItems?.length ? section.floorItems : section.items
    : section.floorItems ?? NO_ITEMS);
  const unitItems = key === 'internal' ? byOrder(section.unitItems ?? section.items) : NO_ITEMS;
  const floorAnswers = floorAnswersFor(record, section);
  const units = key === 'internal' ? localUnitsFor(record, section) : [];
  return orderFloors(floorsFor(record, section)).flatMap((floor): PreviewGroup[] => [
    ...(unitItems.length ? units.filter((unit) => unitFloor(unit) === floor.code).map((unit) => ({
      key: `unit-${unit.id}`,
      title: `Unit ${unit.label}`,
      answers: unitItems.map((item) => row(item, unit.answers[item.id], `-${unit.id}`, hasPhoto(item, floor.code, unit.id), floor.code, unit.id)),
    })) : []),
    ...(floorItems.length || key === 'floorPlans' ? [{
      key: `floor-${floor.code}`,
      title: `${floor.code} · ${floor.name}`,
      answers: [
        ...(key === 'floorPlans' ? [floorPlanRow(floor.code)] : []),
        ...floorItems.map((item) => row(item, floorAnswers[floor.code]?.[item.id], `-${floor.code}`, hasPhoto(item, floor.code), floor.code)),
      ],
    }] : []),
  ]);
}

export function BackendRunbookPage() {
  const jobRef = useJobRef();
  const { userId, name } = useAppSelector(selectAuth);
  if (!userId || !jobRef) return <RunbookShell jobRef={jobRef}><p role="status">Loading survey…</p></RunbookShell>;
  return <BackendRunbook key={JSON.stringify([userId, jobRef])} userId={userId} userName={name ?? ''} jobRef={jobRef} />;
}

function BackendRunbook({ userId, userName, jobRef }: Readonly<{ userId: string; userName: string; jobRef: string }>) {
  const dispatch = useAppDispatch();
  const online = useOnlineStatus();
  const browserOnline = useBrowserOnlineStatus();
  // Loading the survey also calls survey-start, so the session is resumed or opened as part of the query.
  const query = useGetBackendSurveyQuery({ jobRef, userId }, { refetchOnMountOrArgChange: true });
  const [saveAnswers] = useSaveBackendSurveyAnswersMutation();
  const [submitSurvey, { isLoading: submitting }] = useSubmitBackendSurveyMutation();
  const [saveProgress] = useSaveSurveyProgressMutation();
  const [saveFloorConfiguration] = useSaveFloorConfigurationMutation();
  const floorRetryDelay = useRef(2000);
  const [retryFloors, setRetryFloors] = useState(false);
  const sentProgress = useRef<number | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const [place] = useState(() => runbookPlace(location.state));
  const [submitError, setSubmitError] = useState('');
  /** Steps with unanswered mandatory questions, shown when Submit is pressed too early. */
  const [incompleteSections, setIncompleteSections] = useState<{ key: SectionKey; title: string; missing: number }[]>([]);
  /** Steps whose unanswered mandatory questions show an inline error (after a Pre-flight Fix or a blocked Submit). */
  const [validatedCards, setValidatedCards] = useState<number[]>([]);
  const showMissing = useCallback((sectionIds: number[]) =>
    setValidatedCards((cards) => [...new Set([...cards, ...sectionIds])]), []);
  const [record, setRecord] = useState<BackendSurveyRecord>();
  const [error, setError] = useState('');
  const [siteName, setSiteName] = useState(jobRef);
  const [siteNameError, setSiteNameError] = useState('');
  const [siteAddress, setSiteAddress] = useState('');
  const [syncError, setSyncError] = useState('');
  const [storageError, setStorageError] = useState('');
  const [legacyDrafts, setLegacyDrafts] = useState(false);
  const [discardedPending, setDiscardedPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preparingSubmit, setPreparingSubmit] = useState(false);
  const [writing, setWriting] = useState(false);
  const [hasUnsyncedLocalDraft, setHasUnsyncedLocalDraft] = useState(false);
  const [selectedKey, setSelectedKey] = useState<SectionKey | null>(place.step ?? null);
  const [preflightOpen, setPreflightOpen] = useState<Record<string, boolean>>({});
  const [selectedFloor, setSelectedFloor] = useState(place.floor ?? '');
  const [configuringFloors, setConfiguringFloors] = useState<SurveySection['id'] | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [floorPhotoRevision, setFloorPhotoRevision] = useState(0);
  const recordRef = useRef<BackendSurveyRecord | undefined>(undefined);
  const writes = useRef<Promise<void>>(Promise.resolve());
  const writeCount = useRef(0);
  const saving = useRef(false);
  const syncedLocalDrafts = useRef(new Map<string, string>());
  /** Per section (see saveKey): the answers last sent, so neither Next nor background sync sends them twice. */
  const lastSaves = useRef(new Map<string, string>());
  /** The survey state a background sync last ran for without sending anything: not synced again until it changes. */
  const idleRecord = useRef<BackendSurveyRecord | undefined>(undefined);
  const active = useRef(true);

  const setCurrent = useCallback((next: BackendSurveyRecord) => {
    recordRef.current = next;
    setRecord(next);
    setHasUnsyncedLocalDraft(next.survey.sections.some((section) => {
      if (!section.repeatPerFloor) return false;
      const draft = localDraftFor(next, section);
      return !!draft && syncedLocalDrafts.current.get(`${next.survey.sessionId}:${section.id}`) !== JSON.stringify(draft);
    }));
  }, []);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void jobsRepo.getAll().then((jobs) => {
      if (!active) return;
      const job = jobs.find((entry) => entry.jobRef === jobRef);
      if (job) { setSiteName(job.siteName); setSiteAddress(job.address ?? ''); }
      else setSiteNameError('The site name is not available in the local job record.');
    }).catch((loadError: unknown) => {
      if (active) setSiteNameError(message(loadError));
    });
    return () => { active = false; };
  }, [jobRef]);

  useEffect(() => {
    if (!userId || !jobRef) return;
    let active = true;
    async function load() {
      try {
        const oldDrafts = await runbookRepo.forJob(jobRef);
        if (active) setLegacyDrafts(oldDrafts.length > 0);
        if (query.data) {
          const next = await backendSurveyRepo.receive(userId!, jobRef, query.data);
          dispatch(surveyorApi.util.invalidateTags(['SurveyorJobs', { type: 'SurveyorJob', id: jobRef }]));
          for (const draft of next.restoredDrafts) {
            syncedLocalDrafts.current.set(`${draft.sessionId}:${draft.sectionId}`, JSON.stringify(draft));
          }
          if (active) {
            setCurrent(next.record);
            if (next.record.pendingFloorConfiguration?.failure) {
              setSyncError(next.record.pendingFloorConfiguration.failure.message);
              setRetryFloors(retryableFailure(next.record.pendingFloorConfiguration.failure.status));
            }
            if (next.discardedPending) setDiscardedPending(true);
          }
        } else if (query.isError) {
          const status = 'status' in query.error ? query.error.status : undefined;
          if (status === 0) {
            const cached = await backendSurveyRepo.get(userId!, jobRef);
            if (cached) {
              if (active) {
                setCurrent(cached);
                if (cached.pendingFloorConfiguration?.failure) {
                  setSyncError(cached.pendingFloorConfiguration.failure.message);
                  setRetryFloors(retryableFailure(cached.pendingFloorConfiguration.failure.status));
                }
              }
              return;
            }
          }
          if (active) setError(message(query.error));
        }
      } catch (reason) {
        if (active) setError(message(reason));
      }
    }
    void load();
    return () => { active = false; };
  }, [dispatch, jobRef, userId, query.data, query.isError, query.error, setCurrent]);

  const edit = (sectionId: number, answer: SurveyAnswer) => {
    const current = recordRef.current;
    if (!current || !userId) return;
    setCurrent({ ...current, pending: { ...current.pending, [answerKey(sectionId, answer.itemId)]: answer } });
    writeCount.current += 1;
    setWriting(true);
    writes.current = writes.current.then(async () => {
      await backendSurveyRepo.edit(userId, jobRef, sectionId, answer);
    });
    void writes.current.catch((reason: unknown) => setStorageError(message(reason))).finally(() => {
      writeCount.current -= 1;
      if (active.current && writeCount.current === 0) setWriting(false);
    });
  };

  const updateLocalDraft = (
    section: SurveySection, update: (draft: LocalUnitDraft) => LocalUnitDraft, configureFloors = false,
  ) => {
    const current = recordRef.current;
    if (!current) return;
    const existing = current.localUnitDraft?.sessionId === current.survey.sessionId &&
      current.localUnitDraft.sectionId === section.id
      ? current.localUnitDraft
      : current.archivedUnitDrafts?.find((entry) =>
        entry.sessionId === current.survey.sessionId && entry.sectionId === section.id);
    const draft = update({
      sessionId: current.survey.sessionId,
      sectionId: section.id,
      units: existing?.units ?? localUnitsFor(current, section),
      floors: existing?.floors ?? floorsFor(current, section),
      floorAnswers: existing?.floorAnswers ?? floorAnswersFor(current, section),
    });
    const pendingFloorConfiguration = configureFloors ? {
      revision: crypto.randomUUID(),
      request: {
        jobid: current.survey.jobId,
        basementLevels: (draft.floors ?? []).filter((floor) => floorGroup(floor.code) === 'basement').length,
        floorsAboveGround: (draft.floors ?? []).filter((floor) => floorGroup(floor.code) === 'level').length,
      },
    } : undefined;
    if (configureFloors) setSyncError('');
    setCurrent({
      ...withLocalUnitDraft(current, draft),
      ...(pendingFloorConfiguration ? { pendingFloorConfiguration } : {}),
    });
    writeCount.current += 1;
    setWriting(true);
    writes.current = writes.current.then(async () => {
      await backendSurveyRepo.saveLocalUnits(userId, jobRef, draft, pendingFloorConfiguration);
    });
    void writes.current.catch((reason: unknown) => setStorageError(message(reason))).finally(() => {
      writeCount.current -= 1;
      if (active.current && writeCount.current === 0) setWriting(false);
    });
  };

  /** A photo added or removed can change what the server accepts, so the section's answers may be sent again. */
  const photoChanged = (section: SurveySection) => {
    const current = recordRef.current;
    if (current) lastSaves.current.delete(saveKey(current, section));
  };

  const updateLocalUnits = (section: SurveySection, update: (units: LocalSurveyUnit[]) => LocalSurveyUnit[]) =>
    updateLocalDraft(section, (draft) => ({ ...draft, units: update(draft.units) }));

  const updateFloorAnswer = (section: SurveySection, floorCode: string, answer: SurveyAnswer) =>
    updateLocalDraft(section, (draft) => ({
      ...draft,
      floorAnswers: {
        ...draft.floorAnswers,
        [floorCode]: { ...draft.floorAnswers?.[floorCode], [answer.itemId]: answer },
      },
    }));

  const retryStorage = async () => {
    const current = recordRef.current;
    if (!current || !userId) return;
    setBusy(true);
    const recovery = (async () => {
      for (const [key, answer] of Object.entries(current.pending)) {
        await backendSurveyRepo.edit(userId, jobRef, Number(key.split(':')[0]), answer);
      }
      if (current.localUnitDraft) {
        await backendSurveyRepo.saveLocalUnits(userId, jobRef, current.localUnitDraft, current.pendingFloorConfiguration);
      }
    })();
    writes.current = recovery;
    try {
      await recovery;
      setStorageError('');
    } catch (reason) {
      setStorageError(message(reason));
    } finally {
      setBusy(false);
    }
  };

  const sync = useCallback(async (requestedSectionId?: number) => {
    if (saving.current || !userId || !recordRef.current || isReadOnly(recordRef.current.survey.status) ||
        !isNetworkAvailable() || storageError) return false;
    saving.current = true;
    setBusy(true);
    setSyncError('');
    const started = recordRef.current;
    let sent = false;
    try {
      await writes.current;
      let current = await backendSurveyRepo.get(userId, jobRef);
      if (!current) throw new Error('The local survey could not be found.');
      while (current.pendingFloorConfiguration) {
        const floorConfiguration = current.pendingFloorConfiguration;
        try {
          await saveFloorConfiguration({
            jobRef, userId, configuration: floorConfiguration.request,
          }).unwrap();
          floorRetryDelay.current = 2000;
          setRetryFloors(false);
        } catch (reason) {
          const status = reason && typeof reason === 'object' && 'status' in reason ? reason.status : undefined;
          setRetryFloors(retryableFailure(status));
          if (typeof status === 'number') {
            const failure = { status, message: message(reason) };
            await backendSurveyRepo.failFloorConfiguration(userId, jobRef, floorConfiguration.revision, failure);
            const visible = recordRef.current;
            if (active.current && visible?.pendingFloorConfiguration?.revision === floorConfiguration.revision) {
              setCurrent({ ...visible, pendingFloorConfiguration: { ...visible.pendingFloorConfiguration, failure } });
            }
          }
          throw reason;
        }
        current = await backendSurveyRepo.acknowledgeFloorConfiguration(userId, jobRef, floorConfiguration.revision);
        if (active.current) {
          const visible = recordRef.current;
          setCurrent({
            ...current, pending: visible?.pending ?? current.pending,
            localUnitDraft: visible?.localUnitDraft ?? current.localUnitDraft,
            archivedUnitDrafts: visible?.archivedUnitDrafts ?? current.archivedUnitDrafts,
            pendingFloorConfiguration: visible?.pendingFloorConfiguration?.revision === floorConfiguration.revision
              ? current.pendingFloorConfiguration : visible?.pendingFloorConfiguration ?? current.pendingFloorConfiguration,
          });
        }
      }
      const sections = [...current.survey.sections].sort((a, b) => a.sortOrder - b.sortOrder);
      for (const section of sections) {
        if (requestedSectionId !== undefined && section.id !== requestedSectionId) continue;
        const { changed, draftSnapshot: localDraftSnapshot } = sectionChanges(current, section, syncedLocalDrafts.current);
        if (!changed && requestedSectionId === undefined) continue;
        const cards = cardsForSection(current, section.id);
        const payload = JSON.stringify(cards);
        const key = saveKey(current, section);
        if (!shouldSend(changed, payload, lastSaves.current.get(key), requestedSectionId !== undefined)) continue;
        sent = true;
        const response = await saveAnswers({
          jobId: current.survey.jobId,
          userId,
          sessionId: current.survey.sessionId,
          sectionId: section.id,
          cards,
        }).unwrap().catch(async (reason: unknown) => {
          const { completion, status } = reason as { completion?: Record<number, boolean>; status?: unknown };
          // Refused answers are not sent again until they (or the step's photos) change; other failures are retried.
          if (refusedSave(status)) lastSaves.current.set(key, payload);
          else lastSaves.current.delete(key);
          if (completion) {
            await backendSurveyRepo.setCompletion(userId, jobRef, current!.survey.sessionId, completion);
            const visible = recordRef.current;
            if (active.current && visible) setCurrent({ ...visible, survey: withCompletion(visible.survey, completion) });
          }
          throw reason;
        });
        lastSaves.current.set(key, payload);
        if (localDraftSnapshot !== undefined) syncedLocalDrafts.current.set(key, localDraftSnapshot);
        for (const card of cards) {
          current = await backendSurveyRepo.acknowledge(userId, jobRef, response, card.sectionId, card.answers);
        }
        if (active.current) {
          const visible = recordRef.current;
          const pending = { ...current.pending };
          const sentAnswers = new Map(cards.flatMap((card) =>
            card.answers.filter((answer) => {
              const section = current!.survey.sections.find((entry) => entry.id === card.sectionId);
              return !answer.floorCode && !answer.unitId &&
                (!section?.repeatPerFloor || section.items.some((item) => item.id === answer.itemId));
            })
              .map((answer) => [answerKey(card.sectionId, answer.itemId), answer] as const)));
          for (const [key, answer] of Object.entries(visible?.pending ?? {})) {
            const sent = sentAnswers.get(key);
            if (!sent || JSON.stringify(sent) !== JSON.stringify(answer)) pending[key] = answer;
          }
          setCurrent({ ...current, pending, localUnitDraft: visible?.localUnitDraft ?? current.localUnitDraft,
            archivedUnitDrafts: visible?.archivedUnitDrafts ?? current.archivedUnitDrafts,
            pendingFloorConfiguration: visible?.pendingFloorConfiguration ?? current.pendingFloorConfiguration });
        }
      }
      if (Object.keys(current.pending).some((key) => {
        const [sectionId, itemId] = key.split(':').map(Number);
        if (requestedSectionId !== undefined && sectionId !== requestedSectionId) return false;
        const section = current!.survey.sections.find((entry) => entry.id === sectionId);
        return !section || section.repeatPerFloor || !section.items.some((item) => item.id === itemId);
      })) {
        throw new Error('Some local answers no longer match the server survey. They remain saved on this device.');
      }
      if (!sent && requestedSectionId === undefined) idleRecord.current = started;
      return true;
    } catch (reason) {
      if (active.current) setSyncError(message(reason));
      return false;
    } finally {
      saving.current = false;
      if (active.current) setBusy(false);
    }
  }, [jobRef, saveAnswers, saveFloorConfiguration, setCurrent, storageError, userId]);

  // Background saves do not disable Submit; wait for local writes after checking every mandatory question.
  const submit = async () => {
    const current = recordRef.current;
    if (!current || !userId || submitting || preparingSubmit) return;
    const missing = mandatoryChecks(current, photoKeys).filter((check) => !check.done);
    if (missing.length) {
      const bySection = new Map<number, { key: SectionKey; title: string; missing: number }>();
      for (const check of missing) {
        const entry = bySection.get(check.section.id) ?? { key: check.key, title: check.section.title, missing: 0 };
        bySection.set(check.section.id, { ...entry, missing: entry.missing + 1 });
      }
      setSubmitError('');
      showMissing([...bySection.keys()]);
      setIncompleteSections([...bySection.values()]);
      return;
    }
    const pastSurveyDate = current.survey.sections.some((section) => section.code === 'SIGN_OFF' &&
      section.items.some((item) => isSurveyDate(item.prompt) && isPastDate(answerFor(current, section, item).value)));
    if (pastSurveyDate) {
      setSubmitError(PAST_DATE_MESSAGE);
      return;
    }
    setPreparingSubmit(true);
    setSubmitError('');
    try {
      await writes.current;
      await submitSurvey({
        jobId: current.survey.jobId,
        sessionId: current.survey.sessionId,
        userId,
        jobRef,
      }).unwrap();
      navigate(PATHS.SURVEYOR_ROOT);
    } catch (reason) {
      if (active.current) setSubmitError(message(reason));
    } finally {
      if (active.current) setPreparingSubmit(false);
    }
  };

  // Background sync: only when there is something it would actually send (see shouldSend), so answers the server
  // refused are not sent again after every Next, and a sync that sends nothing does not start another one.
  useEffect(() => {
    if (!record || isReadOnly(record.survey.status) || !online || busy || syncError || storageError) return;
    if (record === idleRecord.current) return;
    const unsent = record.survey.sections.some((section) => {
      const { changed } = sectionChanges(record, section, syncedLocalDrafts.current);
      return changed && shouldSend(changed, JSON.stringify(cardsForSection(record, section.id)),
        lastSaves.current.get(saveKey(record, section)), false);
    });
    if (!unsent && !record.pendingFloorConfiguration) return;
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) void sync(); });
    return () => { cancelled = true; };
  }, [record, online, busy, sync, syncError, storageError]);

  useEffect(() => {
    const retry = () => {
      const failure = recordRef.current?.pendingFloorConfiguration?.failure;
      if (!failure || retryableFailure(failure.status)) setSyncError('');
    };
    window.addEventListener('online', retry);
    const visible = () => {
      if (document.visibilityState === 'visible' && recordRef.current?.pendingFloorConfiguration) retry();
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);

  useEffect(() => {
    if (!retryFloors || !syncError || !online || !record?.pendingFloorConfiguration) return;
    const timer = window.setTimeout(() => {
      floorRetryDelay.current = Math.min(floorRetryDelay.current * 5, 60000);
      setSyncError('');
    }, floorRetryDelay.current);
    return () => window.clearTimeout(timer);
  }, [retryFloors, syncError, online, record?.pendingFloorConfiguration]);

  // Which photo questions already have a captured photo (stored locally), so Pre-flight does not flag them.
  const [photoKeys, setPhotoKeys] = useState<Set<string>>(() => new Set());
  // Floors that already hold an uploaded floor plan; loaded when Configure floors opens so removal can warn.
  const [floorsWithPlans, setFloorsWithPlans] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (configuringFloors === null || !record) return;
    let live = true;
    const codes = new Set<string>();
    for (const section of record.survey.sections) {
      if (SECTION_KEYS[section.code] === 'floorPlans') floorsFor(record, section).forEach((floor) => codes.add(floor.code));
    }
    void Promise.all([...codes].map((floorCode) =>
      mediaRepo.forItem(jobRef, { sectionKey: 'floorPlans', itemCode: 'floorPlan', floorCode, tag: `${floorCode} · floor plan` })
        .then((records) => (records.length > 0 ? floorCode : null)).catch(() => null)))
      .then((found) => { if (live) setFloorsWithPlans(new Set(found.filter((code): code is string => !!code))); });
    return () => { live = false; };
  }, [configuringFloors, record, jobRef]);
  useEffect(() => {
    if (!record) return;
    let live = true;
    const checks: Promise<string | null>[] = [];
    const probe = (section: SurveySection, item: SurveyItem, local: boolean, floorCode?: string, unitId?: string) => {
      const key = SECTION_KEYS[section.code];
      checks.push(mediaRepo.forItem(jobRef, {
        sectionKey: key,
        itemCode: local ? `session-${record.survey.sessionId}-item-${item.id}` : `item-${item.id}`,
        floorCode,
        unitId,
      }).then((records) => records.some((entry) => entry.kind === 'photo') ? `${section.id}:${item.id}:${floorCode ?? ''}:${unitId ?? ''}` : null)
        .catch(() => null));
    };
    for (const section of record.survey.sections) {
      const key = SECTION_KEYS[section.code];
      if (!section.repeatPerFloor) section.items.filter((item) => item.answerType === 'PHOTO').forEach((item) => probe(section, item, false));
      if (!section.repeatPerFloor && key !== 'internal') continue;
      const floors = floorsFor(record, section);
      const floorItems = key === 'floorPlans' ? (section.floorItems?.length ? section.floorItems : section.items) : section.floorItems ?? [];
      for (const floor of floors) floorItems.filter((item) => item.answerType === 'PHOTO').forEach((item) => probe(section, item, true, floor.code));
      if (key === 'internal') {
        for (const unit of localUnitsFor(record, section)) {
          (section.unitItems ?? section.items).filter((item) => item.answerType === 'PHOTO')
            .forEach((item) => probe(section, item, true, unitFloor(unit), unit.id));
        }
      }
    }
    void Promise.all(checks).then((found) => { if (live) setPhotoKeys(new Set(found.filter((entry): entry is string => !!entry))); });
    return () => { live = false; };
  }, [record, jobRef, floorPhotoRevision, selectedKey]);

  // Push the survey progress (%) to the backend whenever it changes (best effort, never blocks the survey).
  const progressPercent = record && record.survey.sections.length
    ? Math.round(100 * record.survey.sections.filter((section) =>
      sectionProgress(record, section, photoKeys).done).length
      / record.survey.sections.length)
    : null;
  useEffect(() => {
    if (progressPercent === null || !online || sentProgress.current === progressPercent) return;
    sentProgress.current = progressPercent;
    saveProgress({ jobRef, percent: progressPercent }).unwrap().catch(() => { sentProgress.current = null; });
  }, [progressPercent, online, jobRef, saveProgress]);

  if (error) {
    return (
      <RunbookShell jobRef={jobRef}>
        <Callout tone="danger">This survey could not be loaded: {error} <Link to={PATHS.SURVEYOR_ROOT}>Back to My Jobs</Link></Callout>
      </RunbookShell>
    );
  }
  if (!record) return <RunbookShell jobRef={jobRef}><p role="status">Loading survey…</p></RunbookShell>;

  // Section 8 (Pre-flight) is built in the UI from the other sections' answers, so any server-supplied copy is ignored.
  const sections = [...record.survey.sections]
    .filter((section) => SECTION_KEYS[section.code] !== 'preflight')
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const unknownSection = sections.find((section) => !SECTION_KEYS[section.code]);
  if (unknownSection) {
    return <RunbookShell jobRef={jobRef}><Callout tone="danger">Unsupported survey section: {unknownSection.code}.</Callout></RunbookShell>;
  }
  const complete = (section: SurveySection) => sectionProgress(record, section, photoKeys).done;
  const completeCount = sections.filter(complete).length;
  const next = sections.find((section) => !complete(section));
  /** Shows a step: the content scrolls back to the top and focus moves to the step title. */
  const selectStep = (key: SectionKey) => {
    setSelectedKey(key);
    window.requestAnimationFrame(() => {
      const main = document.getElementById(RUNBOOK_MAIN_ID);
      if (main) main.scrollTop = 0;
      document.getElementById(STEP_TITLE_ID)?.focus({ preventScroll: true });
    });
  };
  const openNext = () => { if (next) selectStep(SECTION_KEYS[next.code]); };
  const pendingCount = Object.keys(record.pending).length + (record.pendingFloorConfiguration ? 1 : 0) +
    (hasUnsyncedLocalDraft ? 1 : 0);
  const readOnly = isReadOnly(record.survey.status);

  /** Opens the owning section (and floor), then scrolls to and focuses the field that needs attention. */
  const goTo = (key: SectionKey, prompt: string, targetIds: string[], floorCode?: string) => {
    setSelectedKey(key);
    if (floorCode) setSelectedFloor(floorCode);
    window.setTimeout(() => {
      const root = document.getElementById(`runbook-${key}`);
      let target = targetIds.map((id) => document.getElementById(id)).find(Boolean) ?? null;
      if (!target && root) {
        target = Array.from(root.querySelectorAll<HTMLElement>('p, label, h4'))
          .find((el) => (el.textContent ?? '').replace(/\s*(?:\*|· Required)$/, '').trim() === prompt) ?? null;
      }
      (target ?? root)?.scrollIntoView?.({ behavior: 'smooth', block: target ? 'center' : 'start' });
      const field = target?.matches('input, textarea, button')
        ? target : target?.closest('div')?.querySelector<HTMLElement>('input, textarea, button');
      field?.focus({ preventScroll: true });
    }, 350);
  };

  // The steps, in order: the server sections with Pre-flight Validation (built here) just before Sign-off.
  const signoffIndex = sections.findIndex((section) => SECTION_KEYS[section.code] === 'signoff');
  const stepSections: (SurveySection | null)[] = [...sections]; // null = Pre-flight Validation
  stepSections.splice(signoffIndex < 0 ? stepSections.length : signoffIndex, 0, null);

  // Pre-flight Validation: the unanswered mandatory questions of every step before Sign-off, grouped by step.
  const preflightChecks = mandatoryChecks(record, photoKeys).filter((check) => check.key !== 'signoff');
  const outstanding: ChecklistItem[] = preflightChecks.filter((check) => !check.done).map((check) => ({
    groupId: check.key,
    groupNo: String(stepSections.indexOf(check.section) + 1).padStart(2, '0'),
    groupTitle: check.section.title,
    title: check.title,
    required: true,
    detail: check.detail,
    onFix: () => {
      showMissing([check.section.id]);
      goTo(check.key, check.prompt, check.targetIds, check.floorCode);
    },
  }));
  const preflightPercent = preflightChecks.length === 0 ? 100
    : Math.round(100 * (preflightChecks.length - outstanding.length) / preflightChecks.length);
  const preflightDone = outstanding.length === 0;

  const stepKey = (section: SurveySection | null): SectionKey => (section ? SECTION_KEYS[section.code] : 'preflight');
  const selected: SectionKey = selectedKey && stepSections.some((section) => stepKey(section) === selectedKey)
    ? selectedKey : next ? SECTION_KEYS[next.code] : stepKey(stepSections[0]);
  const selectedIndex = stepSections.findIndex((section) => stepKey(section) === selected);
  const selectedSection = stepSections[selectedIndex];
  const isLastStep = selectedIndex === stepSections.length - 1;
  /** undefined on the last step (it submits); null when the next step is Pre-flight Validation. */
  const followingSection = isLastStep ? undefined : stepSections[selectedIndex + 1];
  const stepsComplete = completeCount + (preflightDone ? 1 : 0);
  const headerSubtitle = [jobRef, siteAddress || (siteName !== jobRef ? siteName : '')].filter(Boolean).join(' · ');

  // Survey preview (last step): every step in order with its questions and answers; Pre-flight lists open checks.
  const outstandingLabel = `${outstanding.length} item${outstanding.length === 1 ? '' : 's'} outstanding`;
  const previewSteps: PreviewStep[] = previewOpen ? stepSections.map((section, index): PreviewStep => {
    if (!section) {
      return {
        key: 'preflight', number: index + 1, title: PREFLIGHT_TITLE,
        status: preflightDone ? 'Ready' : outstandingLabel, tone: preflightDone ? 'success' : 'warning', groups: [],
        checks: outstanding.map((item, position) => ({ key: String(position), title: item.title, required: item.required, detail: item.detail })),
        empty: preflightDone ? 'All mandatory checks pass.' : undefined,
      };
    }
    const { count, total, done } = sectionProgress(record, section, photoKeys);
    const groups = previewGroups(record, section, photoKeys);
    return {
      key: SECTION_KEYS[section.code], number: index + 1, title: section.title,
      status: done ? 'Completed' : total ? `${count} of ${total} answered` : 'Not started',
      tone: done ? 'success' : 'neutral', groups,
      empty: groups.length ? undefined : section.repeatPerFloor ? 'No floors configured yet.' : 'No questions in this step.',
    };
  }) : [];

  const stepItems: StepItem[] = stepSections.map((section) => {
    if (!section) {
      return {
        key: 'preflight', title: PREFLIGHT_TITLE, status: preflightDone ? 'Ready' : outstandingLabel,
        tone: preflightDone ? 'success' : 'warning', marker: preflightDone ? 'done' : 'number',
      };
    }
    const { count, total, done } = sectionProgress(record, section, photoKeys);
    const isNext = next?.id === section.id;
    return {
      key: SECTION_KEYS[section.code],
      title: section.title,
      status: done ? 'Completed' : `${isNext ? 'Current' : 'Draft'}${total ? ` · ${count}/${total}` : ''}`,
      tone: done ? 'success' : 'neutral',
      marker: done ? 'done' : isNext ? 'current' : 'number',
    };
  });

  /**
   * Next: the step is synced and the following step opens, whether or not its mandatory questions are answered.
   * Missing answers are collected in Pre-flight Validation and checked again on Submit.
   */
  const goNext = () => {
    if (followingSection === undefined) return;
    if (selectedSection && !readOnly) void sync(selectedSection.id);
    selectStep(stepKey(followingSection));
  };

  const goPrevious = () => selectStep(stepKey(stepSections[selectedIndex - 1]));

  // The selected section's floor tabs (sections repeated per floor) and its questions. Built inline in the render
  // (not in a helper function) so the React Compiler can tell the handlers below only run on events.
  let stepView: { action: ReactNode; body: ReactNode } | null = null;
  if (selectedSection) {
    const section = selectedSection;
    const key = SECTION_KEYS[section.code];
    const repeatFloorSection = section.repeatPerFloor;
    const localUnits = key === 'internal' ? localUnitsFor(record, section) : [];
    const floors = repeatFloorSection ? orderFloors(floorsFor(record, section)) : [];
    const floorCode = floors.some((floor) => floor.code === selectedFloor) ? selectedFloor : floors[0]?.code;
    const unitItems = key === 'internal' ? section.unitItems ?? section.items : [];
    const floorItems = repeatFloorSection
      ? key === 'floorPlans'
        ? section.floorItems?.length ? section.floorItems : section.items
        : section.floorItems ?? NO_ITEMS
      : NO_ITEMS;
    const allFloorAnswers = floorAnswersFor(record, section);
    const floorAnswers = floorCode ? allFloorAnswers[floorCode] ?? {} : {};
    const dialogData: InternalData = {
      floors,
      building: {},
      buildingConfirmed: false,
      siteNotes: '',
      byFloor: Object.fromEntries(floors.map((floor) => [floor.code, {
        ...emptyFloor(),
        units: [
          ...localUnits.filter((unit) => unitFloor(unit) === floor.code).map((unit) => ({
            id: unit.id, label: unit.label, items: {}, completed: false,
          })),
        ],
      }])),
    };

    const action = repeatFloorSection && (
      <>
        <div className={floorStyles.wrap}>
          <div className={floorStyles.heading}>
            <h3 className={floorStyles.title}>Floors</h3>
            <button type="button" className={floorStyles.configure}
              onClick={() => setConfiguringFloors(section.id)}><Settings size={14} aria-hidden="true" /> Configure floors</button>
          </div>
          {floors.length > 0 && <div className={floorStyles.strip} role="tablist" aria-label="Floors">
            {floors.map((floor, index) => (
              <button key={floor.code} type="button" role="tab" id={`backend-floor-tab-${floor.code}`} title={floor.name}
                aria-label={`${floor.code} ${floor.name}`} aria-describedby={`backend-floor-count-${floor.code}`}
                aria-selected={floor.code === floorCode} aria-controls="backend-floor-panel"
                tabIndex={floor.code === floorCode ? 0 : -1}
                className={[floorStyles.tab, floor.code === floorCode ? floorStyles.active : ''].filter(Boolean).join(' ')}
                onClick={() => setSelectedFloor(floor.code)}
                onKeyDown={(event) => {
                  let next: number;
                  if (event.key === 'ArrowRight') next = (index + 1) % floors.length;
                  else if (event.key === 'ArrowLeft') next = (index + floors.length - 1) % floors.length;
                  else if (event.key === 'Home') next = 0;
                  else if (event.key === 'End') next = floors.length - 1;
                  else return;
                  event.preventDefault();
                  setSelectedFloor(floors[next].code);
                  document.getElementById(`backend-floor-tab-${floors[next].code}`)?.focus();
                }}>
                <span className={floorStyles.code}>{floor.code}</span>
                <FloorQuestionCount jobRef={jobRef} sessionId={record.survey.sessionId} floorCode={floor.code}
                  sectionKey={key} items={floorItems} answers={allFloorAnswers[floor.code] ?? {}}
                  photoRevision={floorPhotoRevision} />
              </button>
            ))}
          </div>}
        </div>
        {configuringFloors === section.id && (
          <ConfigureFloorsDialog data={dialogData} allowEmpty
            floorHasData={key === 'floorPlans'
              ? (code) => floorsWithPlans.has(code) || Object.keys(allFloorAnswers[code] ?? {}).length > 0
              : undefined}
            onClose={() => setConfiguringFloors(null)}
            onSave={(nextFloors: FloorDef[]) => {
              updateLocalDraft(section, (draft) => ({
                ...draft,
                floors: nextFloors,
                units: [...draft.units, ...nextFloors
                  .filter((floor) => !draft.units.some((unit) => unitFloor(unit) === floor.code))
                  .map((floor) => ({ id: crypto.randomUUID(), floorCode: floor.code, label: unitLabel(floor.code, 1), answers: {} }))],
              }), true);
              if (!nextFloors.some((floor) => floor.code === floorCode)) setSelectedFloor(nextFloors[0]?.code ?? '');
              setConfiguringFloors(null);
            }} />
        )}
      </>
    );

    const body = key === 'internal' ? (
      <div className={unitStyles.preview}>
        {!section.repeatPerFloor && (
          <section className={unitStyles.unit} aria-label="Internal Network questions">
            <div className={unitStyles.unitHeading}><h4>Internal Network questions</h4></div>
            {[...section.items].sort((a, b) => a.sortOrder - b.sortOrder).map((item) => (
              <InternalQuestion key={item.id} item={item} answer={answerFor(record, section, item)}
                photoTarget={{ jobRef, jobId: record.survey.jobId, sessionId: record.survey.sessionId, sectionKey: key, disabled: readOnly,
                  onLocalChange: () => photoChanged(section) }}
                disabled={readOnly}
                onChange={(answer) => edit(section.id, answer)} />
            ))}
          </section>
        )}
        {!floorCode && <Callout tone="info">No floors configured. Select Configure floors to add floors.</Callout>}
        {floorCode && (
        <div id="backend-floor-panel" role="tabpanel" aria-labelledby={`backend-floor-tab-${floorCode}`} className={unitStyles.preview}>
            {localUnits.filter((unit) => unitFloor(unit) === floorCode).map((unit) => (
              <section key={unit.id} className={unitStyles.unit} aria-label={`Unit ${unit.label}`}>
                <div className={unitStyles.unitHeading}><h4>Unit {unit.label}</h4></div>
                {[...unitItems].sort((a, b) => a.sortOrder - b.sortOrder).map((item) => (
                  <InternalQuestion key={item.id} item={item} local idSuffix={`-${unit.id}`}
                    disabled={readOnly}
                    photoTarget={{ jobRef, jobId: record.survey.jobId, sessionId: record.survey.sessionId, sectionKey: key,
                      disabled: readOnly, floorCode, unitId: unit.id, unitLabel: unit.label,
                      onLocalChange: () => {
                        photoChanged(section);
                        updateLocalUnits(section, (units) => units);
                      } }}
                    answer={unit.answers[item.id] ?? { itemId: item.id, value: '', isFlagged: false, note: '' }}
                    onChange={(answer) => updateLocalUnits(section, (units) => units.map((entry) =>
                      entry.id === unit.id ? { ...entry, answers: { ...entry.answers, [item.id]: answer } } : entry))} />
                ))}
              </section>
            ))}
            <Button type="button" variant="outline" onClick={() => updateLocalUnits(section, (units) => [
              ...units,
              { id: crypto.randomUUID(), floorCode, label: unitLabel(floorCode,
                units.filter((unit) => unitFloor(unit) === floorCode).length + 1), answers: {} },
            ])}>+ Add Unit</Button>
        </div>
        )}
        {floorCode && floorItems.length > 0 && (
          <section className={unitStyles.unit} aria-label={`Floor ${floorCode} questions`}>
            <div className={unitStyles.unitHeading}><h4>{floorCode} floor questions</h4></div>
            {[...floorItems].sort((a, b) => a.sortOrder - b.sortOrder).map((item) => (
              <InternalQuestion key={item.id} item={item} local idSuffix={`-${floorCode}`}
                disabled={readOnly}
                photoTarget={{ jobRef, jobId: record.survey.jobId, sessionId: record.survey.sessionId, sectionKey: key,
                  disabled: readOnly, floorCode,
                  onLocalChange: () => {
                    photoChanged(section);
                    setFloorPhotoRevision((revision) => revision + 1);
                    updateLocalDraft(section, (draft) => draft);
                  } }}
                answer={floorAnswers[item.id] ?? { itemId: item.id, value: '', isFlagged: false, note: '' }}
                onChange={(answer) => updateFloorAnswer(section, floorCode, answer)} />
            ))}
          </section>
        )}
      </div>
    ) : (
      <>
        {key === 'floorPlans' && floorCode && (
          <FloorPlanCapture
            key={floorCode}
            jobRef={jobRef}
            floorCode={floorCode}
            floorName={floors.find((floor) => floor.code === floorCode)?.name ?? floorCode}
            disabled={readOnly}
          />
        )}
        {section.repeatPerFloor ? (
          <div className={unitStyles.preview}>
            {!floorCode && <Callout tone="info">No floors configured. Select Configure floors to add floors.</Callout>}
            {floorCode && floorItems.length > 0 && (
              <section className={unitStyles.unit} aria-label={`Floor ${floorCode} questions`}>
                <div className={unitStyles.unitHeading}><h4>{floorCode} floor questions</h4></div>
                {[...floorItems].sort((a, b) => a.sortOrder - b.sortOrder).map((item) => (
                  <InternalQuestion key={item.id} item={item} local idSuffix={`-${section.id}-${floorCode}`}
                    disabled={readOnly}
                    photoTarget={{ jobRef, jobId: record.survey.jobId, sessionId: record.survey.sessionId, sectionKey: key,
                      disabled: readOnly, floorCode, hideCapture: key === 'floorPlans',
                      onLocalChange: () => {
                        photoChanged(section);
                        setFloorPhotoRevision((revision) => revision + 1);
                        updateLocalDraft(section, (draft) => draft);
                      } }}
                    answer={floorAnswers[item.id] ?? { itemId: item.id, value: '', isFlagged: false, note: '' }}
                    onChange={(answer) => updateFloorAnswer(section, floorCode, answer)} />
                ))}
              </section>
            )}
          </div>
        ) : (
          <fieldset className={styles.questions}>
            {[...section.items].sort((a, b) => a.sortOrder - b.sortOrder).map((item) => (
              <Question
                key={item.id}
                item={item}
                validate={validatedCards.includes(section.id)}
                asCount={isCountQuestion(key, item)}
                showNote={NOTE_SECTIONS.has(key)}
                photoTarget={PHOTO_SECTIONS.has(key) || (key === 'nbnDesign' && item.answerType === 'PHOTO')
                  ? { jobRef, jobId: record.survey.jobId, sessionId: record.survey.sessionId, sectionKey: key,
                      disabled: readOnly, onLocalChange: () => {
                        photoChanged(section);
                        if (key === 'nbnDesign') setFloorPhotoRevision((revision) => revision + 1);
                      } }
                  : undefined}
                disabled={readOnly}
                picker={key === 'signoff' ? pickerKind(item.prompt) : undefined}
                fixedValue={key === 'signoff' && isSurveyorName(item.prompt) ? userName : undefined}
                answer={answerFor(record, section, item)} onChange={(answer) => edit(section.id, answer)} />
            ))}
          </fieldset>
        )}
      </>
    );
    stepView = { action, body };
  }

  const stepProgress = selectedSection ? sectionProgress(record, selectedSection, photoKeys) : null;
  const stepTitle = selectedSection?.title ?? PREFLIGHT_TITLE;
  const stepSubtitle = !stepProgress
    ? outstanding.length ? `${outstanding.length} item${outstanding.length === 1 ? '' : 's'} outstanding` : 'All mandatory checks pass'
    : stepProgress.total ? `${stepProgress.count} of ${stepProgress.total} answered`
      : selectedSection?.repeatPerFloor ? 'Configure floors to start this step.' : 'No questions in this step yet.';

  return (
    <RunbookShell
      jobRef={jobRef}
      subtitle={headerSubtitle}
      steps={(
        <StepsPanel
          guide={{
            percent: stepSections.length ? Math.round(100 * stepsComplete / stepSections.length) : 0,
            completeCount: stepsComplete,
            total: stepSections.length,
            nextTitle: next?.title ?? null,
            onContinue: openNext,
          }}
          steps={stepItems}
          selectedKey={selected}
          onSelect={(key) => selectStep(key as SectionKey)}
        />
      )}
      footer={(
        <>
          {selectedIndex > 0 && (
            <Button type="button" variant="outline" className={styles.previous} onClick={goPrevious}>
              <ArrowLeft size={18} aria-hidden="true" />
              Previous
            </Button>
          )}
          {isLastStep ? (
            <>
              <Button type="button" id={PREVIEW_BUTTON_ID} variant="outline" className={styles.previewButton} onClick={() => setPreviewOpen(true)}>
                <Eye size={18} aria-hidden="true" />
                Preview
              </Button>
              <Button
                type="button"
                className={styles.submit}
                onClick={() => void submit()}
                disabled={readOnly || submitting || preparingSubmit || !online || !!storageError}
              >
                Submit
              </Button>
            </>
          ) : (
            <Button type="button" className={styles.next} disabled={busy || !!storageError} onClick={goNext}>
              Next
              <ArrowRight size={18} aria-hidden="true" />
            </Button>
          )}
        </>
      )}
    >
      <RememberRunbookPlace step={selected} floor={selectedFloor} />
      {previewOpen && (
        <SurveyPreview jobRef={jobRef} subtitle={headerSubtitle} steps={previewSteps} outstanding={outstanding.length}
          onClose={() => {
            setPreviewOpen(false);
            // Tapping a button does not focus it on iPad Safari, so focus is returned to Preview explicitly.
            window.requestAnimationFrame(() => document.getElementById(PREVIEW_BUTTON_ID)?.focus());
          }} />
      )}
      {incompleteSections.length > 0 && (
        <Modal
          size="sm"
          title="Complete mandatory fields"
          onClose={() => setIncompleteSections([])}
          footer={incompleteSections.some((entry) => entry.key !== 'signoff') ? (
            <>
              <Button type="button" variant="outline" onClick={() => setIncompleteSections([])}>OK</Button>
              <Button type="button" onClick={() => { setIncompleteSections([]); selectStep('preflight'); }}>
                Review in {PREFLIGHT_TITLE}
              </Button>
            </>
          ) : <Button type="button" onClick={() => setIncompleteSections([])}>OK</Button>}
        >
          <p>The survey cannot be submitted yet. Please complete the mandatory fields in these sections:</p>
          <ul>{incompleteSections.map((entry) => (
            <li key={entry.key}>{entry.title} · {entry.missing} missing</li>
          ))}</ul>
        </Modal>
      )}
      {submitError && <Callout tone="danger">Could not submit the survey: {submitError}</Callout>}
      {/* TODO: warning messages hidden for now
      {pendingCount > 0 && <Callout tone="warning">
        Some survey changes are still saved only on this device. Submit will not include those unsynced changes; they will remain stored locally.
      </Callout>}
      */}
      {/* TODO: warning messages hidden for now
      {siteNameError && <Callout tone="warning">Could not load the site name: {siteNameError}</Callout>}
      */}
      {/* TODO: warning messages hidden for now
      {legacyDrafts && <Callout tone="warning">Earlier runbook drafts remain on this device but have not been transferred to the new survey.</Callout>}
      {discardedPending && <Callout tone="warning">Unsynced answers from an earlier survey session were discarded.</Callout>}
      {readOnly && <Callout tone="warning">This survey is read-only because its status is {record.survey.status}. Floor configuration can still be edited on this device, but cannot be submitted.{pendingCount > 0 ? ' Pending local answers remain on this device and cannot be synced.' : ''}</Callout>}
      {record.localUnitDraft && <Callout tone="warning">{record.localUnitDraft.sessionId === record.survey.sessionId
        ? 'Unit and floor answers are saved locally and included when syncing this section. Photos for those answers remain on this device.'
        : 'Unit and floor drafts from an earlier survey session remain on this device and are not sent with this survey.'}</Callout>}
      {!!record.archivedUnitDrafts?.length && <Callout tone="warning">Floor and unit drafts from earlier survey sessions remain on this device.</Callout>}
      */}
      {storageError && <Callout tone="danger">Could not save your answers locally: {storageError}. Keep this page open. <Button type="button" onClick={() => void retryStorage()}>Retry local save</Button></Callout>}
      {/* {syncError && <Callout tone="danger">Answers remain saved locally but could not sync: {syncError} <Button type="button" onClick={() => void sync()}>Retry</Button></Callout>} */}
      {/* TODO: warning messages hidden for now
      {!online && <Callout tone="warning">{browserOnline
        ? 'Network sync is paused: answers are saved on this device and will sync when Network is on.'
        : 'Offline: answers are saved on this device and will sync when connected.'}</Callout>}
      */}
      <section id={`runbook-${selected}`} className={styles.step} aria-labelledby={STEP_TITLE_ID}>
        <header className={styles.stepHeader}>
          <StepsToggle>
            <span>Step {selectedIndex + 1} of {stepSections.length}</span>
          </StepsToggle>
          <h2 id={STEP_TITLE_ID} className={styles.stepTitle} tabIndex={-1}>{stepTitle}</h2>
          <p className={styles.stepSubtitle}>{stepSubtitle}</p>
        </header>
        {stepProgress?.done && !readOnly && (
          <Callout tone="success">{stepTitle} completed. You can update answers at any time.</Callout>
        )}
        {stepView ? (
          <>
            {stepView.action}
            <fieldset className={styles.stepFields} disabled={readOnly}>
              {stepView.body}
            </fieldset>
          </>
        ) : (
          <PreflightChecklist items={outstanding} percent={preflightPercent} openGroups={preflightOpen} onOpenGroupsChange={setPreflightOpen} />
        )}
      </section>
    </RunbookShell>
  );
}

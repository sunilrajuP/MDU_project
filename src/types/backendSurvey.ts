export interface SurveyAnswer {
  itemId: number;
  value: string;
  isFlagged: boolean;
  note: string;
  floorId?: string;
  floorCode?: string;
  unitId?: string;
  /** Photo item: sent as value = null (photos upload separately through the media API). Never stored. */
  photo?: boolean;
}

export interface SurveyCardAnswers {
  sectionId: number;
  answers: SurveyAnswer[];
}

export interface LocalSurveyUnit {
  id: string;
  label: string;
  floorCode?: string;
  answers: Record<number, SurveyAnswer>;
}

export interface LocalUnitDraft {
  sessionId: string;
  sectionId: number;
  units: LocalSurveyUnit[];
  floors?: FloorDef[];
  floorAnswers?: Record<string, Record<number, SurveyAnswer>>;
}

/** A sub-field of a question (e.g. Residential / Commercial counts). The answer is stored as a JSON object of key -> value. */
export interface SurveyItemOption {
  key: string;
  type: string;
  label: string;
  required: boolean;
}

export interface SurveyChoiceOption {
  value: string;
  label: string;
}

/** Parses the API's `options` into sub-fields; anything that is not a non-empty list of {key,label} means a plain question. */
export function parseItemOptions(value: unknown): SurveyItemOption[] | null {
  if (!Array.isArray(value)) return null;
  const options = value.filter((entry): entry is Record<string, unknown> =>
    !!entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).key === 'string').map((entry) => ({
    key: entry.key as string,
    type: typeof entry.type === 'string' ? entry.type : 'TEXT',
    label: typeof entry.label === 'string' ? entry.label : (entry.key as string),
    required: entry.required !== false,
  }));
  return options.length ? options : null;
}

/** Parses choices from the API's string or {key|value,label} option formats. */
export function parseChoiceOptions(value: unknown): SurveyChoiceOption[] | null {
  if (!Array.isArray(value)) return null;
  const options = value.flatMap((entry): SurveyChoiceOption[] => {
    if (typeof entry === 'string') return entry.trim() ? [{ value: entry, label: entry }] : [];
    if (!entry || typeof entry !== 'object') return [];
    const option = entry as Record<string, unknown>;
    const choiceValue = typeof option.value === 'string' ? option.value
      : typeof option.key === 'string' ? option.key : '';
    return choiceValue ? [{
      value: choiceValue,
      label: typeof option.label === 'string' ? option.label : choiceValue,
    }] : [];
  });
  return options.length ? options : null;
}

export function optionValues(value: string): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).map(([key, entry]) => [key, entry == null ? '' : String(entry)]));
  } catch {
    return {};
  }
}

/** Whether `value` answers the item: every required sub-field filled when the item has options, otherwise non-blank. */
export function isItemValueComplete(item: Pick<SurveyItem, 'options'>, value: string): boolean {
  if (!item.options?.length) return value.trim() !== '';
  const values = optionValues(value);
  return item.options.every((option) => !option.required || (values[option.key] ?? '').trim() !== '');
}

export interface SurveyItem {
  id: number;
  sectionId: number;
  code: string;
  prompt: string;
  answerType: string;
  isRequired: boolean;
  /** Sub-fields for questions answered with several values (see parseItemOptions). */
  options?: SurveyItemOption[] | null;
  /** Choices for single-value choice questions such as DROPDOWN. */
  choiceOptions?: SurveyChoiceOption[] | null;
  minPhotos: number;
  flagOn: string | null;
  sortOrder: number;
  responseValue: string | null;
  isAnswered: boolean;
  isFlagged: boolean;
  note: string | null;
}

export interface SurveySection {
  id: number;
  code: string;
  title: string;
  sortOrder: number;
  repeatPerFloor: boolean;
  isCompleted: boolean;
  items: SurveyItem[];
  unitItems?: SurveyItem[];
  floorItems?: SurveyItem[];
  savedAnswers?: SurveyAnswer[];
}

export interface BackendSurvey {
  jobId: number;
  jobRef: string;
  sessionId: string;
  status: string;
  sections: SurveySection[];
}

/** The backend stores Yes/No answers as e.g. "YES"; the UI uses 'true' | 'false' | 'N/A'. Maps either form to the UI one. */
export function normalizeChoice(value: string): string {
  const v = value.trim().toLowerCase();
  if (v === 'yes' || v === 'true') return 'true';
  if (v === 'no' || v === 'false') return 'false';
  if (v === 'n/a' || v === 'na') return 'N/A';
  return value;
}

type Raw = Record<string, unknown>;
const isRaw = (value: unknown): value is Raw => !!value && typeof value === 'object' && !Array.isArray(value);
const rawList = (value: unknown): Raw[] => Array.isArray(value) ? value.filter(isRaw) : [];

/** A question as the save-answers response sends it: the text is `question` and `options` are unparsed. */
function fromServerItem(item: unknown): unknown {
  if (!isRaw(item) || typeof item.prompt === 'string' || typeof item.question !== 'string') return item;
  return {
    ...item,
    prompt: item.question,
    options: parseItemOptions(item.options),
    ...(item.answerType === 'DROPDOWN' ? { choiceOptions: parseChoiceOptions(item.options) } : {}),
  };
}

/**
 * The save-answers response also lists floor and unit questions together in `items` (tagged `repeatScope`), with
 * their saved values under each question's `answers`. Splits them into the shape the runbook renders.
 */
function fromServerSection(section: unknown, floorCodes: Map<unknown, unknown>): unknown {
  if (!isRaw(section) || !Array.isArray(section.items)) return section;
  const items = section.items.map(fromServerItem);
  if (!rawList(section.items).some((item) => typeof item.question === 'string')) return section;
  const scoped = (scope: string) => items.filter((item) => isRaw(item) && item.repeatScope === scope);
  const savedAnswers = rawList(section.items).flatMap((item) => rawList(item.answers))
    .filter((answer) => answer.floorId || answer.unitId)
    .map((answer) => ({
      itemId: answer.itemId,
      value: answer.value ?? '',
      isFlagged: answer.isFlagged ?? false,
      note: answer.note ?? '',
      // Floor ids come back as e.g. "366-GF"; the app knows that floor by its level code, "GF".
      ...(answer.floorId ? { floorCode: floorCodes.get(answer.floorId) ?? answer.floorId } : {}),
      ...(answer.unitId ? { unitId: answer.unitId } : {}),
    }));
  return {
    ...section,
    items,
    ...(section.repeatPerFloor ? { floorItems: scoped('FLOOR'), unitItems: scoped('UNIT'), savedAnswers } : {}),
  };
}

export function parseBackendSurvey(value: unknown): BackendSurvey | undefined {
  let normalized = value;
  if (value !== null && typeof value === 'object' && 'sessionId' in value &&
      typeof value.sessionId === 'number' && Number.isSafeInteger(value.sessionId) && value.sessionId >= 0) {
    normalized = { ...value, sessionId: String(value.sessionId) };
  }
  if (isRaw(normalized) && Array.isArray(normalized.sections)) {
    const floorCodes = new Map(rawList(normalized.floors).map((floor) => [floor.id, floor.levelCode]));
    normalized = { ...normalized, sections: normalized.sections.map((section) => fromServerSection(section, floorCodes)) };
  }
  if (normalized !== null && typeof normalized === 'object' &&
      'sections' in normalized && Array.isArray(normalized.sections)) {
    normalized = {
      ...normalized,
      sections: normalized.sections.map((section: unknown) => {
        if (!section || typeof section !== 'object' || !('savedAnswers' in section) ||
            !Array.isArray(section.savedAnswers)) return section;
        return {
          ...section,
          savedAnswers: section.savedAnswers.map((answer: unknown) => {
            if (!answer || typeof answer !== 'object') return answer;
            return {
              ...answer,
              ...('floorId' in answer && typeof answer.floorId === 'string' &&
                !('floorCode' in answer && typeof answer.floorCode === 'string')
                ? { floorCode: answer.floorId } : {}),
              ...('unitId' in answer && answer.unitId === null ? { unitId: undefined } : {}),
              ...('value' in answer && answer.value === null ? { value: '' } : {}),
            };
          }),
        };
      }),
    };
  }
  return isBackendSurvey(normalized) ? normalized : undefined;
}

export function isBackendSurvey(value: unknown): value is BackendSurvey {
  if (!value || typeof value !== 'object') return false;
  const survey = value as Record<string, unknown>;
  if (!Number.isInteger(survey.jobId) || typeof survey.jobRef !== 'string' ||
      typeof survey.sessionId !== 'string' || !survey.sessionId ||
      typeof survey.status !== 'string' || !Array.isArray(survey.sections)) return false;
  return survey.sections.every((section: unknown) => {
    if (!section || typeof section !== 'object') return false;
    const s = section as Record<string, unknown>;
    if (!Number.isInteger(s.id) || typeof s.code !== 'string' || typeof s.title !== 'string' ||
        typeof s.sortOrder !== 'number' || typeof s.repeatPerFloor !== 'boolean' ||
        typeof s.isCompleted !== 'boolean' || !Array.isArray(s.items)) return false;
    const isItem = (item: unknown) => {
      if (!item || typeof item !== 'object') return false;
      const i = item as Record<string, unknown>;
      return Number.isInteger(i.id) && i.sectionId === s.id && typeof i.code === 'string' &&
        typeof i.prompt === 'string' && typeof i.answerType === 'string' &&
        typeof i.isRequired === 'boolean' && typeof i.minPhotos === 'number' &&
        (i.flagOn === null || typeof i.flagOn === 'string') && typeof i.sortOrder === 'number' &&
        (i.responseValue === null || typeof i.responseValue === 'string') &&
        typeof i.isAnswered === 'boolean' && typeof i.isFlagged === 'boolean' &&
        (i.note === null || typeof i.note === 'string');
    };
    const isSavedAnswer = (answer: unknown) => {
      if (!answer || typeof answer !== 'object') return false;
      const a = answer as Record<string, unknown>;
      return Number.isInteger(a.itemId) && typeof a.value === 'string' &&
        typeof a.isFlagged === 'boolean' && typeof a.note === 'string' &&
        (a.floorCode === undefined || typeof a.floorCode === 'string') &&
        (a.unitId === undefined || typeof a.unitId === 'string');
    };
    return s.items.every(isItem) &&
      (s.unitItems === undefined || (Array.isArray(s.unitItems) && s.unitItems.every(isItem))) &&
      (s.floorItems === undefined || (Array.isArray(s.floorItems) && s.floorItems.every(isItem))) &&
      (s.savedAnswers === undefined || (Array.isArray(s.savedAnswers) && s.savedAnswers.every(isSavedAnswer)));
  });
}
import type { FloorDef } from '@/features/survey/runbook/model/types';

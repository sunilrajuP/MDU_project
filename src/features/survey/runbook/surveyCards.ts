// Pure helpers that turn the local survey record into the answer cards the API expects. Shared by the runbook page
// and the outbox's answer handler, so what is sent in the background is exactly what the page shows.

import { DEFAULT_FLOORS } from './config/internalConfig';
import { orderFloors, unitLabel } from './logic/internal';
import type { FloorDef } from './model/types';
import { pendingAnswer } from '@/data/repos/backendSurveyRepo';
import { serverDraftFrom } from '@/data/repos/serverDraft';
import type { BackendSurveyRecord } from '@/data/db/schema';
import type { LocalSurveyUnit, LocalUnitDraft, SurveyAnswer, SurveyCardAnswers, SurveyItem, SurveySection } from '@/types/backendSurvey';

export const answerKey = (sectionId: number, itemId: number) => `${sectionId}:${itemId}`;
export const FLOOR_CONFIGURATION_ANSWER_ITEM_ID = 4;
export const NO_ITEMS: SurveyItem[] = [];

const declaresFloorConfigItem = (section: SurveySection) =>
  [...section.items, ...(section.floorItems ?? []), ...(section.unitItems ?? [])]
    .some((item) => item.id === FLOOR_CONFIGURATION_ANSWER_ITEM_ID);

export function answerFor(record: BackendSurveyRecord, section: SurveySection, item: SurveyItem): SurveyAnswer {
  return pendingAnswer(record, section.id, item.id) ?? {
    itemId: item.id,
    value: item.responseValue ?? '',
    isFlagged: item.isFlagged,
    note: item.note ?? '',
  };
}

export function cardsForSection(record: BackendSurveyRecord, sectionId: number): SurveyCardAnswers[] {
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
        const localUnits = localUnitsFor(record, section).filter((unit) => configuredFloorCodes.has(unitFloor(unit)));
        // The backend requires every unit-level question to have at least one unit-scoped answer, so a configured
        // floor with no unit yet is sent with its default (blank) first unit, like "Configure floors" creates.
        const defaultUnits: LocalSurveyUnit[] = unitItems.length === 0 ? [] : floors
          .filter((floor) => !localUnits.some((unit) => unitFloor(unit) === floor.code))
          .map((floor) => ({ id: `default-${floor.code}`, floorCode: floor.code, label: unitLabel(floor.code, 1), answers: {} }));
        const unitScopedAnswers = [...localUnits, ...defaultUnits]
          .flatMap((unit) => ordered(unitItems).filter(supported).map((item) =>
            localAnswer(unit.answers[item.id], item, { floorCode: unitFloor(unit), unitId: unit.label })));
        // Floors removed in "Configure floors" are cleared on the server too (the API has no delete), by sending blank
        // answers for what it holds for them. Their data stays archived on this device and returns if the floor is re-added.
        const scopedItems = new Map([...floorItems, ...unitItems].filter(supported).map((item) => [item.id, item]));
        const clearedAnswers = (section.savedAnswers ?? [])
          .filter((saved) => saved.floorCode && !configuredFloorCodes.has(saved.floorCode) && scopedItems.has(saved.itemId))
          .map((saved): SurveyAnswer => ({
            itemId: saved.itemId, value: '', isFlagged: false, note: '', floorCode: saved.floorCode,
            ...(saved.unitId ? { unitId: saved.unitId } : {}),
            ...(scopedItems.get(saved.itemId)?.answerType === 'PHOTO' ? { photo: true } : {}),
          }));
        return [
          // Item 4 is only valid in a section that declares it; the backend rejects it elsewhere
          // ("Item 4 does not belong to section 5"). Floors are saved through site-information anyway.
          ...(section.code === 'INTERNAL_NETWORK' || !declaresFloorConfigItem(section) ? [] : [{
            itemId: FLOOR_CONFIGURATION_ANSWER_ITEM_ID,
            value: JSON.stringify(floors),
            isFlagged: false,
            note: '',
          }]),
          ...floorScopedAnswers,
          ...unitScopedAnswers,
          ...clearedAnswers,
        ];
      })()
    : ordered(section.items)
      .filter(supported)
      .map((item): SurveyAnswer => item.answerType === 'PHOTO'
        ? { ...answerFor(record, section, item), photo: true }
        : answerFor(record, section, item));
  return [{ sectionId: section.id, answers }];
}


/**
 * Floors, units and answers rebuilt from what the server holds for this session. A surveyor the job was reassigned
 * to (or a fresh device) has no local draft, so this is the only way the saved floor/unit answers become visible.
 * Never stored by itself: it only backs the readers below until the surveyor edits and a real draft is saved.
 */
export const serverDraftFor = (record: BackendSurveyRecord, section: SurveySection): LocalUnitDraft | undefined =>
  serverDraftFrom(record.survey.sessionId, section);

/** The server-held floors of any per-floor section: floors are shared by every such section of the survey. */
function serverFloorsFor(record: BackendSurveyRecord): FloorDef[] {
  const found = new Map<string, FloorDef>();
  for (const entry of record.survey.sections) {
    for (const floor of serverDraftFor(record, entry)?.floors ?? []) found.set(floor.code, floor);
  }
  return [...found.values()];
}

export function localUnitsFor(record: BackendSurveyRecord, section: SurveySection): LocalSurveyUnit[] {
  const draft = localDraftFor(record, section);
  return draft ? draft.units : serverDraftFor(record, section)?.units ?? [];
}

export const unitFloor = (unit: LocalSurveyUnit) => unit.floorCode ?? DEFAULT_FLOORS[0].code;

export function localDraftFor(record: BackendSurveyRecord, section: SurveySection): LocalUnitDraft | undefined {
  const draft = record.localUnitDraft;
  if (draft?.sessionId === record.survey.sessionId && draft.sectionId === section.id) return draft;
  return record.archivedUnitDrafts?.find((entry) =>
    entry.sessionId === record.survey.sessionId && entry.sectionId === section.id);
}

export function floorsFor(record: BackendSurveyRecord, section: SurveySection): FloorDef[] {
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
  return serverFloorsFor(record);
}

export function floorAnswersFor(record: BackendSurveyRecord, section: SurveySection): Record<string, Record<number, SurveyAnswer>> {
  const draft = localDraftFor(record, section);
  return draft ? draft.floorAnswers ?? {} : serverDraftFor(record, section)?.floorAnswers ?? {};
}


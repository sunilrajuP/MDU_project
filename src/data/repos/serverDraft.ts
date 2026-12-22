// Floors, units and answers of a per-floor section rebuilt from what the server holds. Pure: shared by the survey
// readers (surveyCards) and the repo, which refreshes a stale local draft when the survey is received.

import type { FloorDef } from '@/features/survey/runbook/model/types';
import { DEFAULT_FLOORS } from '@/features/survey/runbook/config/internalConfig';
import { normalizeChoice, type LocalSurveyUnit, type LocalUnitDraft, type SurveyAnswer, type SurveySection } from '@/types/backendSurvey';

/** The answer that carries the floor configuration; it is not a floor/unit answer. */
const FLOOR_CONFIGURATION_ANSWER_ITEM_ID = 4;

export const floorFromCode = (code: string): FloorDef =>
  DEFAULT_FLOORS.find((floor) => floor.code === code) ?? { code, name: code, kind: code.startsWith('B') ? 'basement' : 'above' };

export function serverDraftFrom(sessionId: string, section: SurveySection): LocalUnitDraft | undefined {
  if (!section.repeatPerFloor) return undefined;
  const scoped = (section.savedAnswers ?? []).filter((answer) =>
    answer.itemId !== FLOOR_CONFIGURATION_ANSWER_ITEM_ID && !!answer.floorCode);
  if (!scoped.length) return undefined;
  const questions = [...section.items, ...(section.unitItems ?? []), ...(section.floorItems ?? [])];
  // The server stores Yes/No answers as e.g. "YES"; the UI works with 'true' | 'false' | 'N/A'.
  const uiValue = (answer: SurveyAnswer) => {
    const type = questions.find((entry) => entry.id === answer.itemId)?.answerType;
    return type === 'YES_NO' || type === 'YES_NO_NA' ? normalizeChoice(answer.value) : answer.value;
  };
  const units = new Map<string, LocalSurveyUnit>();
  const floorAnswers: Record<string, Record<number, SurveyAnswer>> = {};
  const floorCodes = new Set<string>();
  for (const answer of scoped) {
    const floorCode = answer.floorCode as string;
    floorCodes.add(floorCode);
    const { unitId } = answer;
    const plain: SurveyAnswer = {
      itemId: answer.itemId, value: uiValue(answer), isFlagged: answer.isFlagged, note: answer.note,
    };
    if (unitId) {
      const key = `${floorCode}|${unitId}`;
      const unit = units.get(key) ?? { id: unitId, label: unitId, floorCode, answers: {} };
      unit.answers[answer.itemId] = plain;
      units.set(key, unit);
    } else {
      floorAnswers[floorCode] = { ...floorAnswers[floorCode], [answer.itemId]: plain };
    }
  }
  return {
    sessionId,
    sectionId: section.id,
    units: [...units.values()],
    floors: [...floorCodes].map(floorFromCode),
    floorAnswers,
  };
}

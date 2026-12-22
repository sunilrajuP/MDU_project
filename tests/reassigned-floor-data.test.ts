import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/data/db/schema';
import { backendSurveyRepo } from '@/data/repos/backendSurveyRepo';
import { cardsForSection, floorsFor, localUnitsFor, floorAnswersFor } from '@/features/survey/runbook/surveyCards';
import type { BackendSurvey, SurveyAnswer, SurveyItem } from '@/types/backendSurvey';

const item = (id: number, answerType: string): SurveyItem => ({
  id, sectionId: 4, code: `I${id}`, prompt: `Q${id}`, answerType, isRequired: true, minPhotos: 0, flagOn: null,
  sortOrder: id, responseValue: null, isAnswered: false, isFlagged: false, note: null,
});
const saved = (itemId: number, floorCode: string, value: string, unitId?: string): SurveyAnswer => ({
  itemId, value, isFlagged: false, note: '', floorCode, ...(unitId ? { unitId } : {}),
});
const surveyWith = (savedAnswers: SurveyAnswer[]): BackendSurvey => ({
  jobId: 6, jobRef: 'MDU-6', sessionId: '159', status: 'InProgress',
  sections: [{
    id: 4, code: 'INTERNAL_NETWORK', title: 'Internal Network', sortOrder: 4, repeatPerFloor: true, isCompleted: false,
    items: [], unitItems: [item(32, 'TEXT'), item(33, 'YES_NO')], floorItems: [item(42, 'TEXT')], savedAnswers,
  }],
});
const SERVER = [
  saved(32, 'GF', 'yess', 'GF-01'), saved(33, 'GF', 'YES', 'GF-01'), saved(42, 'GF', 'floor note'),
  saved(32, 'B1', '', 'B1-01'), saved(33, 'B1', '', 'B1-01'), saved(42, 'B1', ''),
];

beforeEach(async () => { await Promise.all(db.tables.map((table) => table.clear())); });

describe('floor data after a job is reassigned', () => {
  it('shows the server floors, units and answers to a surveyor with no local draft', async () => {
    const { record } = await backendSurveyRepo.receive('pavan', 'MDU-6', surveyWith(SERVER));
    const section = record.survey.sections[0];
    expect(floorsFor(record, section).map((floor) => floor.code).sort()).toEqual(['B1', 'GF']);
    expect(localUnitsFor(record, section).find((unit) => unit.label === 'GF-01')?.answers[32].value).toBe('yess');
    expect(localUnitsFor(record, section).find((unit) => unit.label === 'GF-01')?.answers[33].value).toBe('true');
    expect(floorAnswersFor(record, section).GF[42].value).toBe('floor note');
  });

  it("replaces a returning surveyor's synced draft with the other surveyor's newer answers, keeping unit ids", async () => {
    const first = await backendSurveyRepo.receive('sowmya', 'MDU-6', surveyWith(SERVER));
    const original = localUnitsFor(first.record, first.record.survey.sections[0]).find((unit) => unit.label === 'GF-01')!;
    const updated = SERVER.map((answer) => (answer.itemId === 32 && answer.unitId === 'GF-01' ? { ...answer, value: 'changed by pavan' } : answer));
    const { record } = await backendSurveyRepo.receive('sowmya', 'MDU-6', surveyWith(updated));
    const unit = localUnitsFor(record, record.survey.sections[0]).find((entry) => entry.label === 'GF-01')!;
    expect(unit.answers[32].value).toBe('changed by pavan');
    expect(unit.id).toBe(original.id);
  });

  it('keeps unsynced local edits over the server', async () => {
    const first = await backendSurveyRepo.receive('sowmya', 'MDU-6', surveyWith(SERVER));
    const section = first.record.survey.sections[0];
    const draft = { sessionId: '159', sectionId: 4, units: localUnitsFor(first.record, section).map((unit) => ({
      ...unit, answers: { ...unit.answers, 32: { ...saved(32, 'GF', 'local edit'), itemId: 32 } } })), floors: floorsFor(first.record, section) };
    await backendSurveyRepo.saveLocalUnits('sowmya', 'MDU-6', draft);
    const { record } = await backendSurveyRepo.receive('sowmya', 'MDU-6', surveyWith(SERVER));
    expect(localUnitsFor(record, record.survey.sections[0]).find((unit) => unit.label === 'GF-01')!.answers[32].value).toBe('local edit');
  });

  it('clears removed floors on the server and does not bring them back', async () => {
    const first = await backendSurveyRepo.receive('sowmya', 'MDU-6', surveyWith(SERVER));
    const section = first.record.survey.sections[0];
    // The surveyor removes every floor in "Configure floors".
    await backendSurveyRepo.saveLocalUnits('sowmya', 'MDU-6', {
      sessionId: '159', sectionId: 4, units: localUnitsFor(first.record, section), floors: [], floorAnswers: floorAnswersFor(first.record, section),
    });
    const removed = (await backendSurveyRepo.get('sowmya', 'MDU-6'))!;
    const [card] = cardsForSection(removed, 4);
    const gfUnit = card.answers.find((answer) => answer.itemId === 32 && answer.unitId === 'GF-01');
    expect(gfUnit).toMatchObject({ floorCode: 'GF', value: '' });
    expect(card.answers.some((answer) => answer.floorCode === 'GF' && answer.itemId === 42 && answer.value === '')).toBe(true);
    // The server now holds blanks for those floors; reloading must not resurrect them.
    const blanked = SERVER.map((answer) => ({ ...answer, value: '' }));
    const { record } = await backendSurveyRepo.receive('sowmya', 'MDU-6', surveyWith(blanked));
    expect(floorsFor(record, record.survey.sections[0])).toEqual([]);
  });
});

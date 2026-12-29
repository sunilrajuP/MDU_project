import { describe, expect, it } from 'vitest';
import { parseBackendSurvey } from '@/types/backendSurvey';

// Trimmed from the real PUT .../answers response.
const item = (id: number, sectionId: number, repeatScope: string, extra: object = {}) => ({
  id, sectionId, repeatScope, code: `Q${id}`, question: `Question ${id}`, answerType: 'TEXT', options: null,
  isRequired: true, minPhotos: 0, flagOn: null, sortOrder: id, responseValue: null, isAnswered: false,
  isFlagged: false, note: null, answers: [], ...extra,
});

describe('parseBackendSurvey with the save-answers response', () => {
  it('accepts it and splits floor and unit questions and their answers', () => {
    const survey = parseBackendSurvey({
      jobId: 359, jobRef: 'MDU-000354', status: 'InProgress', sessionId: 168,
      floors: [{ id: '366-GF', levelCode: 'GF' }],
      sections: [
        { id: 2, code: 'BFD_WIZARD', title: 'BFD', sortOrder: 2, repeatPerFloor: false, isCompleted: true,
          items: [item(16, 2, 'SECTION', { answerType: 'DROPDOWN', options: ['A', 'B'] })] },
        { id: 4, code: 'INTERNAL_NETWORK', title: 'Internal', sortOrder: 4, repeatPerFloor: true, isCompleted: false,
          items: [
            item(32, 4, 'UNIT', { answers: [{ itemId: 32, floorId: '366-GF', unitId: 'GF-01', value: 'x' }] }),
            item(42, 4, 'FLOOR', { answers: [{ itemId: 42, floorId: '366-GF', unitId: null, value: null }] }),
          ] },
      ],
    });
    const [bfd, internal] = survey!.sections;
    expect(bfd.isCompleted).toBe(true);
    expect(bfd.items[0].prompt).toBe('Question 16');
    expect(bfd.items[0].choiceOptions).toEqual([{ value: 'A', label: 'A' }, { value: 'B', label: 'B' }]);
    expect(internal.unitItems?.map((entry) => entry.id)).toEqual([32]);
    expect(internal.floorItems?.map((entry) => entry.id)).toEqual([42]);
    expect(internal.savedAnswers).toEqual([
      { itemId: 32, value: 'x', isFlagged: false, note: '', floorCode: 'GF', unitId: 'GF-01' },
      { itemId: 42, value: '', isFlagged: false, note: '', floorCode: 'GF' },
    ]);
  });
});

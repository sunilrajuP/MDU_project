import { describe, expect, it } from 'vitest';
import { nextColumnSort, sortByValue } from '@/features/jobs/sorting';

describe('job list sorting', () => {
  it('cycles a clicked column through ascending, descending and back to the default order', () => {
    const ascending = nextColumnSort(null, 'site');
    expect(ascending).toEqual({ key: 'site', direction: 'ascending' });
    const descending = nextColumnSort(ascending, 'site');
    expect(descending).toEqual({ key: 'site', direction: 'descending' });
    expect(nextColumnSort(descending, 'site')).toBeNull();
    // Another column starts ascending.
    expect(nextColumnSort(descending, 'address')).toEqual({ key: 'address', direction: 'ascending' });
  });

  it('ignores case, orders numbers in text by value, keeps ties in place and puts empty values last', () => {
    const items = ['Site 10', '', 'site 2', 'Alpha', 'ALPHA', '  '];
    expect(sortByValue(items, (item) => item, 'ascending')).toEqual(['Alpha', 'ALPHA', 'site 2', 'Site 10', '', '  ']);
    expect(sortByValue(items, (item) => item, 'descending')).toEqual(['Site 10', 'site 2', 'Alpha', 'ALPHA', '', '  ']);
  });

  it('sorts dates earliest or latest first, with undated items last either way', () => {
    const days = ['2026-12-20', undefined, '2026-09-30', '2026-10-01'];
    expect(sortByValue(days, (day) => day, 'ascending')).toEqual(['2026-09-30', '2026-10-01', '2026-12-20', undefined]);
    expect(sortByValue(days, (day) => day, 'descending')).toEqual(['2026-12-20', '2026-10-01', '2026-09-30', undefined]);

    const times = [300, Number.NaN, 100, 200];
    expect(sortByValue(times, (time) => time, 'ascending')).toEqual([100, 200, 300, Number.NaN]);
    expect(sortByValue(times, (time) => time, 'descending')).toEqual([300, 200, 100, Number.NaN]);
  });
});

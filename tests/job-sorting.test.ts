import { describe, expect, it } from 'vitest';
import { nextColumnSort, sortByText } from '@/features/jobs/sorting';

describe('job list sorting', () => {
  it('cycles a clicked column through A–Z, Z–A and back to the default order', () => {
    const ascending = nextColumnSort(null, 'site');
    expect(ascending).toEqual({ key: 'site', direction: 'ascending' });
    const descending = nextColumnSort(ascending, 'site');
    expect(descending).toEqual({ key: 'site', direction: 'descending' });
    expect(nextColumnSort(descending, 'site')).toBeNull();
    // Another column starts at A–Z.
    expect(nextColumnSort(descending, 'address')).toEqual({ key: 'address', direction: 'ascending' });
  });

  it('ignores case, orders numbers by value, keeps ties in place and puts empty values last', () => {
    const items = ['Site 10', '', 'site 2', 'Alpha', 'ALPHA', '  '];
    expect(sortByText(items, (item) => item, 'ascending')).toEqual(['Alpha', 'ALPHA', 'site 2', 'Site 10', '', '  ']);
    expect(sortByText(items, (item) => item, 'descending')).toEqual(['Site 10', 'site 2', 'Alpha', 'ALPHA', '', '  ']);
  });
});

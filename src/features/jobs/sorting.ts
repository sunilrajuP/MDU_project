export type SortDirection = 'ascending' | 'descending';

/** A job list sorted by one of its columns. */
export interface ColumnSort<K extends string> {
  key: K;
  direction: SortDirection;
}

/**
 * The sort after a column header is clicked: A–Z first, then Z–A, then back to the list's default order (null).
 */
export function nextColumnSort<K extends string>(current: ColumnSort<K> | null, key: K): ColumnSort<K> | null {
  if (current?.key !== key) return { key, direction: 'ascending' };
  return current.direction === 'ascending' ? { key, direction: 'descending' } : null;
}

// Case and accents ignored, numbers in order ("Site 2" before "Site 10").
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * A copy of the items sorted by a text value, A–Z or Z–A. Items without the value go last either way, and items
 * with the same value keep their current order, so a list already in its default order stays in it for ties.
 */
export function sortByText<T>(items: readonly T[], text: (item: T) => string | undefined, direction: SortDirection): T[] {
  const sign = direction === 'ascending' ? 1 : -1;
  return items
    .map((item) => ({ item, key: text(item)?.trim() ?? '' }))
    .sort((a, b) => {
      if (!a.key || !b.key) return Number(!a.key) - Number(!b.key);
      return sign * collator.compare(a.key, b.key);
    })
    .map(({ item }) => item);
}

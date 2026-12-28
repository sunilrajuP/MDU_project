export type SortDirection = 'ascending' | 'descending';

/** A job list sorted by one of its columns. */
export interface ColumnSort<K extends string> {
  key: K;
  direction: SortDirection;
}

/**
 * The sort after a column header is clicked: ascending (A–Z, earliest first), then descending, then back to the
 * list's default order (null).
 */
export function nextColumnSort<K extends string>(current: ColumnSort<K> | null, key: K): ColumnSort<K> | null {
  if (current?.key !== key) return { key, direction: 'ascending' };
  return current.direction === 'ascending' ? { key, direction: 'descending' } : null;
}

/** What a row sorts by: text (names, addresses, status labels, yyyy-mm-dd dates) or a number such as a timestamp. */
export type SortValue = string | number | null | undefined;

// Case and accents ignored, numbers in order ("Site 2" before "Site 10").
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Blank text and NaN count as no value. */
function normalize(value: SortValue): string | number | null {
  if (typeof value === 'number') return Number.isNaN(value) ? null : value;
  return value?.trim() || null;
}

function compare(a: string | number, b: string | number): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}

/**
 * A copy of the items sorted by a value, ascending or descending. Items without the value go last either way, and
 * items with the same value keep their current order, so a list already in its default order stays in it for ties.
 */
export function sortByValue<T>(items: readonly T[], value: (item: T) => SortValue, direction: SortDirection): T[] {
  const sign = direction === 'ascending' ? 1 : -1;
  return items
    .map((item) => ({ item, key: normalize(value(item)) }))
    .sort((a, b) => {
      if (a.key === null || b.key === null) return Number(a.key === null) - Number(b.key === null);
      return sign * compare(a.key, b.key);
    })
    .map(({ item }) => item);
}

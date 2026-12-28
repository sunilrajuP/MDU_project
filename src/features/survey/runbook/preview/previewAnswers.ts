import { normalizeChoice, optionValues, type SurveyItem } from '@/types/backendSurvey';
import type { MarkupData, MarkupKind, MarkupObject } from '@/types/surveyor';
import { formatDate } from '@/utils/date';
import { COLOR_LABEL, MARKUP_BLOCKS } from '../../capture/markup';

/** "14:05" → "2:05 PM"; anything else is shown as entered. */
function formatTime(value: string): string {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return value;
  const hours = Number(match[1]);
  return `${hours % 12 || 12}:${match[2]} ${hours >= 12 ? 'PM' : 'AM'}`;
}

/** The answer to one question as display lines; empty when it has not been answered. */
export function answerLines(
  item: SurveyItem,
  value: string,
  { photo = false, picker }: { photo?: boolean; picker?: 'date' | 'time' } = {},
): string[] {
  if (item.answerType === 'PHOTO') return photo ? ['Photo attached'] : [];
  const entered = value.trim();
  if (!entered) return [];
  if (item.answerType === 'YES_NO' || item.answerType === 'YES_NO_NA') {
    const choice = normalizeChoice(entered);
    return [choice === 'true' ? 'Yes' : choice === 'false' ? 'No' : choice];
  }
  if (item.answerType === 'DROPDOWN') {
    return [item.choiceOptions?.find((option) => option.value === entered)?.label ?? entered];
  }
  if (item.options?.length) {
    const values = optionValues(entered);
    return item.options
      .filter((option) => (values[option.key] ?? '').trim())
      .map((option) => `${option.label}: ${values[option.key].trim()}`);
  }
  if (picker === 'date') return [formatDate(entered)];
  if (picker === 'time') return [formatTime(entered)];
  return [entered];
}

/** Editor names for the drawn shapes (the Shapes group in the markup toolbar). */
const SHAPE_LABEL: Partial<Record<MarkupKind, string>> = {
  line: 'line',
  arrow: 'arrow',
  rect: 'box',
  shape: 'circle',
  triangle: 'triangle',
};

function describeObject(object: MarkupObject): string {
  const text = object.text?.trim();
  if (object.kind === 'block') {
    const block = MARKUP_BLOCKS.find((entry) => entry.type === object.blockType);
    if (block?.type === 'north') return 'North marker';
    return block?.label ?? (text ? `Block ${text}` : 'Block');
  }
  if (object.kind === 'dimension') return text ? `Dimension: ${text}` : 'Dimension';
  if (object.kind === 'text') return text ? `Text: “${text}”` : 'Text';
  if (object.kind === 'callout') return text ? `Callout: “${text}”` : 'Callout';
  const colour = object.style.color === 'navy' ? 'Navy' : COLOR_LABEL[object.style.color];
  return `${colour} ${SHAPE_LABEL[object.kind] ?? object.kind}`;
}

/**
 * The annotations drawn on a photo, in the order they were added, as short labels for the survey preview
 * (e.g. "Red arrow ×2", "BFD 450X600", "Dimension: 1.2 m"). Identical annotations are listed once with a count.
 */
export function describeMarkup(markup: MarkupData | undefined): string[] {
  const counts = new Map<string, number>();
  for (const object of markup?.objects ?? []) {
    const label = describeObject(object);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([label, count]) => (count > 1 ? `${label} ×${count}` : label));
}

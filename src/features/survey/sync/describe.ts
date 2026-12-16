import type { OutboxRecord } from '@/data/db/schema';

const LABELS: Record<OutboxRecord['entityType'], string> = {
  survey: 'Start survey',
  answers: 'Survey answers',
  floorConfig: 'Floor configuration',
  siteInfo: 'Contacts & access',
  location: 'Site location',
  progress: 'Survey progress',
  media: 'Photo upload',
  markup: 'Photo markup',
  submit: 'Submit survey',
};

export const describeRecord = (record: Pick<OutboxRecord, 'entityType'>): string => LABELS[record.entityType];

export function describeStatus(record: Pick<OutboxRecord, 'status' | 'nextAttemptAt'>, now = Date.now()): string {
  if (record.status === 'failed') return 'Failed';
  if (record.status === 'syncing') return 'Sending…';
  if (record.nextAttemptAt > now) return `Retrying in ${Math.max(1, Math.round((record.nextAttemptAt - now) / 1000))}s`;
  return 'Waiting';
}

import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { MduDatabase } from '@/data/db/schema';

describe('Dexie v6 migration', () => {
  it('keeps every existing record and queues photos that never uploaded', async () => {
    await Dexie.delete('mdu-survey');
    // A device that last ran schema version 5.
    const old = new Dexie('mdu-survey');
    old.version(5).stores({
      jobs: 'id, status, assignedTo.userId, createdBy.userId, updatedAt',
      users: 'id, role, teamLeadId',
      teams: 'teamLeadUserId',
      surveySessions: 'jobId',
      authSession: 'id',
      syncQueue: '++seq, status, entity, [entity+entityId]',
      media: 'id, jobRef, itemKey, [jobRef+itemKey], syncStatus',
      runbookDrafts: 'id, jobRef',
      backendSurveys: 'id',
    });
    await old.table('jobs').put({ id: '1', jobRef: 'MDU-1', status: 'in_progress', updatedAt: 'x' });
    await old.table('authSession').put({ id: 'current', userId: 'u1', name: 'Sam', role: 'Surveyor', accessToken: 't' });
    await old.table('backendSurveys').put({ id: 'b1', survey: { jobRef: 'MDU-1' }, pending: { '1:1': { itemId: 1 } } });
    await old.table('runbookDrafts').put({ id: 'MDU-1:whs', jobRef: 'MDU-1' });
    await old.table('media').bulkPut([
      { id: 'm-pending', jobRef: 'MDU-1', itemKey: 'k', syncStatus: 'pending', context: {} },
      { id: 'm-synced', jobRef: 'MDU-1', itemKey: 'k', syncStatus: 'synced', context: {} },
    ]);
    old.close();

    const upgraded = new MduDatabase();
    await upgraded.open();
    expect(upgraded.verno).toBe(6);
    expect(await upgraded.jobs.count()).toBe(1);
    expect(await upgraded.authSession.count()).toBe(1);
    expect((await upgraded.backendSurveys.get('b1'))?.pending).toEqual({ '1:1': { itemId: 1 } });
    expect(await upgraded.runbookDrafts.count()).toBe(1);
    expect(await upgraded.media.count()).toBe(2);
    const queued = await upgraded.outbox.toArray();
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ entityType: 'media', entityId: 'm-pending', userId: 'u1', status: 'pending' });
    upgraded.close();
  });
});

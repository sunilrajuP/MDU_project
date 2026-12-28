// Step 2: autosave sends once per pause, an edit is saved locally at once, and an unchanged Save is skipped only when the
// server already confirmed that same body.

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/data/db/schema';
import { authRepo } from '@/data/repos/authRepo';
import { backendSurveyRepo } from '@/data/repos/backendSurveyRepo';
import { installRequestLog, requestLog } from '@/api/requestLog';
import { clearRequestCache } from '@/api/requestCache';
import { createAutosaveKick, setAutosaveDelay } from '@/features/survey/sync/autosave';
import { kickSync, queueAnswers } from '@/features/survey/sync/outboxClient';
import { requestSync } from '@/features/survey/sync/syncRunner';
import type { BackendSurvey } from '@/types/backendSurvey';
import { json } from './fake-backend';

// vitest buffers console output for passing files; write straight to stdout so the table always shows.
const print = (text: string) => (globalThis as unknown as { process: { stdout: { write(text: string): void } } }).process.stdout.write(text);

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
const report: { flow: string; before: number | string; now: number }[] = [];

afterAll(() => {
  const lines = report.map((row) => `| ${row.flow} | ${row.before} | ${row.now} |`);
  print(`\n\nAUTOSAVE COUNTS\n| Flow | Before | Now |\n|---|---|---|\n${lines.join('\n')}\n`);
});

afterEach(() => setAutosaveDelay(0));

describe('debounced send', () => {
  it('sends once after a pause, however many edits came before it', async () => {
    setAutosaveDelay(40);
    const send = vi.fn();
    const kick = createAutosaveKick(send);
    for (let i = 0; i < 10; i += 1) { kick.schedule(); await wait(10); }
    expect(send).not.toHaveBeenCalled();
    await wait(80);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('flush sends at once, and only if something is waiting', async () => {
    setAutosaveDelay(500);
    const send = vi.fn();
    const kick = createAutosaveKick(send);
    kick.flush();
    expect(send).not.toHaveBeenCalled();
    kick.schedule();
    kick.flush();
    expect(send).toHaveBeenCalledTimes(1);
    await wait(20);
    kick.flush();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('cancel drops the waiting send', async () => {
    setAutosaveDelay(30);
    const send = vi.fn();
    const kick = createAutosaveKick(send);
    kick.schedule();
    kick.cancel();
    await wait(60);
    expect(send).not.toHaveBeenCalled();
  });

  it('with the delay at 0 it sends immediately, as before', () => {
    setAutosaveDelay(0);
    const send = vi.fn();
    createAutosaveKick(send).schedule();
    expect(send).toHaveBeenCalledTimes(1);
  });
});

// ---- a one-question survey with a fake server that stores what it is sent -------------------------------------------------
const survey = {
  jobId: 1, jobRef: 'MDU-1', sessionId: '77', status: 'InProgress',
  sections: [{
    id: 1, code: 'WHS', title: 'WHS', sortOrder: 1, repeatPerFloor: false, isCompleted: false, items: [{
      id: 11, sectionId: 1, code: 'PPE', prompt: 'PPE', answerType: 'TEXT', isRequired: false, minPhotos: 0, flagOn: null,
      sortOrder: 1, responseValue: null, isAnswered: false, isFlagged: false, note: null,
    }],
  }],
} as unknown as BackendSurvey;

let stored: string | null;
let putStatus: number;
let putDelayMs: number;
const puts = () => requestLog.entries().filter((entry) => entry.method === 'PUT');

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  clearRequestCache();
  await authRepo.set({ userId: 'u1', name: 'Sam', role: 'Surveyor', accessToken: 'opaque-token', refreshToken: 'r', expiry: new Date(Date.now() + 3_600_000).toISOString() });
  await db.backendSurveys.put({ id: JSON.stringify(['u1', 'MDU-1']), survey, pending: {} });
  stored = null;
  putStatus = 200;
  putDelayMs = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (init.method === 'PUT' && url.endsWith('/answers')) {
      await wait(putDelayMs);
      if (putStatus !== 200) return json({ message: 'Server error' }, putStatus);
      const body = JSON.parse(String(init.body)) as { answers: { itemId: number; value: string | null }[] }[];
      stored = body[0].answers[0].value;
      const section = survey.sections[0];
      return json({ ...survey, sections: [{ ...section, items: [{ ...section.items[0], responseValue: stored, isAnswered: !!stored }] }] });
    }
    return json({});
  }));
  installRequestLog({ force: true });
  requestLog.reset();
});
afterEach(() => vi.unstubAllGlobals());

const edit = async (value: string) => {
  await backendSurveyRepo.edit('u1', 'MDU-1', 1, { itemId: 11, value, isFlagged: false, note: '' });
  await queueAnswers('MDU-1');
};
const save = async () => {
  await queueAnswers('MDU-1', 1);
  await requestSync({ jobRef: 'MDU-1' });
};

describe('an edit is saved on the device at once; only the send waits', () => {
  it('has the answer in Dexie and the queue before any request is made', async () => {
    setAutosaveDelay(200);
    const kick = createAutosaveKick(() => kickSync('MDU-1'));
    await edit('Hello');
    kick.schedule();
    expect((await backendSurveyRepo.get('u1', 'MDU-1'))?.pending['1:11']?.value).toBe('Hello');
    expect(await db.outbox.where('entityType').equals('answers').count()).toBe(1);
    expect(puts()).toHaveLength(0); // nothing sent yet
    await wait(500);
    expect(puts()).toHaveLength(1);
    expect(stored).toBe('Hello');
  });
});

describe('typing', () => {
  async function type(delay: number) {
    setAutosaveDelay(delay);
    putDelayMs = 40;
    requestLog.reset();
    const kick = createAutosaveKick(() => kickSync('MDU-1'));
    for (let i = 1; i <= 20; i += 1) {
      await edit('x'.repeat(i));
      kick.schedule();
      await wait(30); // a keystroke every 30 ms
    }
    await wait(delay + 400);
    return puts().length;
  }

  it('20 keystrokes: one PUT per keystroke-ish before, one per pause now', async () => {
    const before = await type(0);
    await db.backendSurveys.put({ id: JSON.stringify(['u1', 'MDU-1']), survey, pending: {} });
    await db.outbox.clear();
    const now = await type(150);
    report.push({ flow: 'Typing 20 characters in one answer', before, now });
    expect(before).toBeGreaterThan(5);
    expect(now).toBe(1);
    expect(stored).toBe('x'.repeat(20)); // the final text is what the server holds
  }, 30_000);
});

describe('an unchanged Save', () => {
  it('is skipped only when the server confirmed that same body', async () => {
    await edit('Yes');
    await requestSync({ jobRef: 'MDU-1' }); // autosave: sent and confirmed
    expect(puts()).toHaveLength(1);

    requestLog.reset();
    await save(); // nothing changed since the confirmed send
    expect(puts()).toHaveLength(0);
    report.push({ flow: 'Save pressed with nothing changed since a confirmed send', before: 1, now: 0 });

    // The last send is not confirmed (as after a failure): the same body is sent again.
    const record = (await db.backendSurveys.toArray())[0];
    const key = Object.keys(record.sends ?? {})[0];
    await db.backendSurveys.put({ ...record, sends: { [key]: { ...record.sends![key], confirmed: false } } });
    await save();
    expect(puts()).toHaveLength(1);

    // Confirmed again -> skipped again; a real edit is always sent.
    requestLog.reset();
    await save();
    expect(puts()).toHaveLength(0);
    await edit('No');
    await save();
    expect(puts()).toHaveLength(1);
    expect(stored).toBe('No');
  });

  it('the first Save of a section (nothing confirmed yet) is sent', async () => {
    await save();
    expect(puts()).toHaveLength(1);
  });

  it('after a failed send the next Save sends again', async () => {
    putStatus = 500;
    await edit('Maybe');
    await requestSync({ jobRef: 'MDU-1' });
    expect(puts()).toHaveLength(1);
    expect((await db.backendSurveys.toArray())[0].sends?.['77:1']?.confirmed).toBe(false);

    putStatus = 200;
    await save();
    expect(puts()).toHaveLength(2);
    expect(stored).toBe('Maybe');
  });
});

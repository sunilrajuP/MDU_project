import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/data/db/schema';
import { outboxRepo, type EnqueueInput } from '@/data/repos/outboxRepo';
import { setSimulatedOffline } from '@/dev/devNetwork';

// The pill reports the browser's connectivity (the dev toggle only holds sync back).
let browserOnline = true;
const setBrowserOnline = (value: boolean) => {
  browserOnline = value;
  act(() => { window.dispatchEvent(new Event(value ? 'online' : 'offline')); });
};
import { authHydrated } from '@/features/auth/authSlice';
import { SyncStatusPill } from '@/features/survey/sync/SyncStatusPill';
import { pauseSync, resumeSync } from '@/features/survey/sync/uploadPause';
import { store } from '@/store';

vi.mock('@/features/survey/sync/outboxClient', () => ({ kickSync: vi.fn() }));
import { kickSync } from '@/features/survey/sync/outboxClient';

const add = (input: Partial<EnqueueInput> & Pick<EnqueueInput, 'entityType' | 'entityId'>) =>
  outboxRepo.enqueue({ userId: 'u1', jobRef: 'MDU-1', jobId: '1', operation: 'update', payload: {}, ...input });

function renderPill() {
  return render(<Provider store={store}><SyncStatusPill /></Provider>);
}
const pill = () => screen.getByRole('button', { name: /open sync details/i });

beforeEach(async () => {
  browserOnline = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => browserOnline);
  await Promise.all([db.outbox.clear(), db.meta.clear()]);
  store.dispatch(authHydrated({ userId: 'u1', name: 'Sam', role: 'Surveyor', accessToken: 't', refreshToken: null, expiry: null }));
  resumeSync();
  vi.mocked(kickSync).mockClear();
});
afterEach(() => {
  act(() => setSimulatedOffline(false));
  setBrowserOnline(true);
  vi.restoreAllMocks();
});

describe('SyncStatusPill', () => {
  it('shows Online when nothing is waiting', async () => {
    renderPill();
    await waitFor(() => expect(pill().textContent).toBe('Online'));
    expect(pill().getAttribute('data-status')).toBe('online');
  });

  it('shows Offline, with how many changes are saved on the device', async () => {
    await add({ entityType: 'siteInfo', entityId: '1' });
    browserOnline = false;
    renderPill();
    await waitFor(() => expect(pill().textContent).toBe('Offline · 1 saved'));
    expect(pill().getAttribute('data-status')).toBe('offline');
  });

  it('shows only Online while items are waiting and the network is up', async () => {
    await add({ entityType: 'siteInfo', entityId: '1' });
    await add({ entityType: 'location', entityId: '1' });
    renderPill();
    await waitFor(() => expect(pill().textContent).toBe('Online'));
    expect(pill().getAttribute('data-status')).toBe('online');
  });

  it('shows only Online when items failed and the network is up', async () => {
    const record = await add({ entityType: 'siteInfo', entityId: '1' });
    await outboxRepo.fail(record!.id, { message: 'Phone is invalid', status: 422, permanent: true });
    renderPill();
    await waitFor(() => expect(pill().textContent).toBe('Online'));
    expect(pill().getAttribute('data-status')).toBe('online');
  });

  it('does not follow the dev network toggle, even while work is waiting', async () => {
    renderPill();
    act(() => setSimulatedOffline(true));
    await waitFor(() => expect(pill().textContent).toBe('Online'));
    await add({ entityType: 'siteInfo', entityId: '1' });
    await waitFor(() => expect(pill().textContent).toBe('Online'));
  });

  it('stays Online when the queue is paused by an expired session', async () => {
    await add({ entityType: 'siteInfo', entityId: '1' });
    renderPill();
    act(() => pauseSync('auth'));
    await waitFor(() => expect(pill().textContent).toBe('Online'));
  });

  it('announces status changes in a polite live region', async () => {
    renderPill();
    const live = screen.getByRole('status');
    expect(live.getAttribute('aria-live')).toBe('polite');
    await waitFor(() => expect(live.textContent).toBe('Connection status: Online'));
    setBrowserOnline(false);
    await waitFor(() => expect(live.textContent).toBe('Connection status: Offline'));
  });
});

describe('Sync details sheet', () => {
  async function openWithFailure() {
    const ok = await add({ entityType: 'answers', entityId: 'MDU-1' });
    const bad = await add({ entityType: 'siteInfo', entityId: '1' });
    await outboxRepo.fail(bad!.id, { message: 'Phone is invalid', status: 422, permanent: true });
    renderPill();
    await waitFor(() => expect(pill().textContent).toBe('Online'));
    fireEvent.click(pill());
    await screen.findByText('Phone is invalid'); // the failed item has loaded into the sheet
    return { ok, bad };
  }

  it('lists pending and failed items with the failure reason', async () => {
    await openWithFailure();
    const dialog = await screen.findByRole('dialog', { name: 'Sync details' });
    const items = within(dialog).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(dialog).getByText('Survey answers')).toBeTruthy();
    expect(within(dialog).getByText('Contacts & access')).toBeTruthy();
    expect(within(dialog).getByText('Phone is invalid')).toBeTruthy();
  });

  it('retries a failed item and asks the engine to run', async () => {
    const { bad } = await openWithFailure();
    const dialog = await screen.findByRole('dialog', { name: 'Sync details' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
    await waitFor(async () => expect((await outboxRepo.get(bad!.id))?.status).toBe('pending'));
    expect(kickSync).toHaveBeenCalled();
  });

  it('discards only after the surveyor confirms', async () => {
    const { bad } = await openWithFailure();
    const dialog = await screen.findByRole('dialog', { name: 'Sync details' });
    const failedItem = within(dialog).getByText('Contacts & access').closest('li')!;
    fireEvent.click(within(failedItem).getByRole('button', { name: 'Discard' }));

    const confirm = await screen.findByRole('dialog', { name: 'Discard this change?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(await outboxRepo.get(bad!.id)).toBeDefined(); // cancelled: still queued

    fireEvent.click(within(failedItem).getByRole('button', { name: 'Discard' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Discard this change?' })).getByRole('button', { name: 'Discard' }));
    await waitFor(async () => expect(await outboxRepo.get(bad!.id)).toBeUndefined());
  });

  it('says everything is synced when the queue is empty, and shows readiness', async () => {
    renderPill();
    fireEvent.click(pill());
    const dialog = await screen.findByRole('dialog', { name: 'Sync details' });
    expect(within(dialog).getByText('Everything is synced.')).toBeTruthy();
    expect(within(dialog).getByText(/Not downloaded for offline use yet/)).toBeTruthy();
  });
});

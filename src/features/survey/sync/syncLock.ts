// Cross-tab mutual exclusion for the sync engine, so two open tabs never drain the queue at the same time.
// Web Locks where available; otherwise a short localStorage lease. A BroadcastChannel lets a tab that lost the race
// ask the holder to run once more, so an item queued a moment after the holder finished is not left waiting.

const LOCK_NAME = 'mdu-outbox-sync';
const LEASE_KEY = 'mdu-outbox-sync-lease';
const LEASE_MS = 20_000;
const CHANNEL = 'mdu-outbox';

const tabId = Math.random().toString(36).slice(2);
let channel: BroadcastChannel | undefined;
let kicked = false;

function getChannel(): BroadcastChannel | undefined {
  if (channel || typeof BroadcastChannel === 'undefined') return channel;
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent<{ type?: string }>) => {
    if (event.data?.type === 'kick') kicked = true;
  };
  return channel;
}

/** True when another tab asked for another pass while this one was draining. */
export function consumeKick(): boolean {
  const was = kicked;
  kicked = false;
  return was;
}

function readLease(): { owner: string; until: number } | undefined {
  try {
    const raw = localStorage.getItem(LEASE_KEY);
    return raw ? (JSON.parse(raw) as { owner: string; until: number }) : undefined;
  } catch {
    return undefined;
  }
}

async function withLease<T>(task: () => Promise<T>): Promise<T | undefined> {
  const lease = readLease();
  if (lease && lease.owner !== tabId && lease.until > Date.now()) {
    getChannel()?.postMessage({ type: 'kick' });
    return undefined;
  }
  const renew = () => localStorage.setItem(LEASE_KEY, JSON.stringify({ owner: tabId, until: Date.now() + LEASE_MS }));
  renew();
  const heartbeat = window.setInterval(renew, LEASE_MS / 2);
  try {
    return await task();
  } finally {
    window.clearInterval(heartbeat);
    if (readLease()?.owner === tabId) localStorage.removeItem(LEASE_KEY);
  }
}

/** Runs `task` if no other tab is syncing. Resolves `undefined` (without running) when another tab holds the lock. */
export async function withSyncLock<T>(task: () => Promise<T>): Promise<T | undefined> {
  getChannel();
  if (typeof navigator !== 'undefined' && navigator.locks) {
    const ran = await navigator.locks.request(LOCK_NAME, { ifAvailable: true }, async (lock) => {
      if (!lock) return { ran: false as const };
      return { ran: true as const, value: await task() };
    });
    if (!ran.ran) {
      getChannel()?.postMessage({ type: 'kick' });
      return undefined;
    }
    return ran.value;
  }
  return withLease(task);
}

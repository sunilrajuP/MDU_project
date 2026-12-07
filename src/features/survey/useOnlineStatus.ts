import { useSyncExternalStore } from 'react';
import { isNetworkAvailable } from '@/dev/devNetwork';

function subscribe(listener: () => void): () => void {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

/** Connectivity available to sync, including the dev network simulation. */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(
    subscribe,
    isNetworkAvailable,
    () => true,
  );
}

export function useBrowserOnlineStatus(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}

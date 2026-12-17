// The backend derives a job's address from the job record and ignores an address sent with a map pin, so the
// address geocoded from the latest pin is also kept on this device, tagged with the coordinates it belongs to.
const KEY = 'mdu.pinnedAddress.';

interface StoredPin {
  latitude: number;
  longitude: number;
  address: string;
}

function read(jobRef: string): StoredPin | undefined {
  try {
    const raw = localStorage.getItem(`${KEY}${jobRef}`);
    return raw ? (JSON.parse(raw) as StoredPin) : undefined;
  } catch {
    return undefined;
  }
}

export function storePinnedAddress(jobRef: string, latitude: number, longitude: number, address: string) {
  try {
    localStorage.setItem(`${KEY}${jobRef}`, JSON.stringify({ latitude, longitude, address }));
  } catch {
    /* storage unavailable: the address then only lasts until the next reload */
  }
}

/** The address from the most recent pin of this job, if any (the backend may round coordinates, so no coordinate match). */
export function localPinnedAddress(jobRef: string): string | undefined {
  return read(jobRef)?.address || undefined;
}

/** Forget the pin address, e.g. once a manager has saved an explicit address for the job. */
export function clearPinnedAddress(jobRef: string) {
  try {
    localStorage.removeItem(`${KEY}${jobRef}`);
  } catch {
    /* nothing to clear */
  }
}

/** The address of the most recent pin for a job (used by list cards, which do not know the pin coordinates). */
export function latestPinnedAddress(jobRef: string | undefined, fallback: string): string {
  return (jobRef && read(jobRef)?.address) || fallback;
}

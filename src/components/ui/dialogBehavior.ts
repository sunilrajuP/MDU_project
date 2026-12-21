import type { KeyboardEvent } from 'react';

/** Elements a dialog's focus trap cycles through. */
export const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Stacked dialogs (e.g. a confirmation over a side panel) share one scroll lock; the page's original overflow is
// restored only when the last one closes, whatever order they unmount in.
let openDialogs = 0;
let overflowBeforeLock = '';

export function lockBodyScroll() {
  if (openDialogs === 0) {
    overflowBeforeLock = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  openDialogs += 1;
}

export function unlockBodyScroll() {
  openDialogs = Math.max(0, openDialogs - 1);
  if (openDialogs === 0) document.body.style.overflow = overflowBeforeLock;
}

/** Keeps Tab / Shift+Tab inside `container`, wrapping from the last focusable element to the first and back. */
export function trapTabKey(event: KeyboardEvent<HTMLElement>, container: HTMLElement | null) {
  if (event.key !== 'Tab') return;
  const focusable = Array.from(container?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

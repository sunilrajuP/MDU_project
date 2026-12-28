import { createContext, useContext } from 'react';

/**
 * Where the survey steps are shown. Tablets and desktops show them beside the step (collapsible); phones open
 * them as a sheet over the step.
 */
export interface RunbookLayout {
  /** Phones: the steps sheet is open. */
  sheetOpen: boolean;
  /** Tablets and desktops: the steps panel is collapsed. */
  panelCollapsed: boolean;
  /** Phones open the sheet; wider screens expand the panel. */
  showSteps: () => void;
  /** Phones close the sheet; wider screens collapse the panel. */
  hideSteps: () => void;
  /** Closes the phone sheet after a step is chosen (no effect on wider screens). */
  closeSheet: () => void;
}

export const RunbookLayoutContext = createContext<RunbookLayout | null>(null);

export function useRunbookLayout(): RunbookLayout {
  const layout = useContext(RunbookLayoutContext);
  if (!layout) throw new Error('useRunbookLayout must be used inside RunbookShell.');
  return layout;
}

export const STEPS_PANEL_ID = 'runbook-steps';
export const STEPS_TOGGLE_ID = 'runbook-steps-toggle';
export const STEPS_CLOSE_ID = 'runbook-steps-close';
export const STEPS_COLLAPSE_ID = 'runbook-steps-collapse';
export const RUNBOOK_MAIN_ID = 'runbook-main';

/** Same width as $breakpoint-tablet: the steps panel sits beside the step from here up. */
const WIDE_QUERY = '(min-width: 768px)';

export function wideLayoutQuery(): MediaQueryList | null {
  return typeof window.matchMedia === 'function' ? window.matchMedia(WIDE_QUERY) : null;
}

export function isWideLayout(): boolean {
  return wideLayoutQuery()?.matches ?? true;
}

const COLLAPSED_KEY = 'mdu-runbook-steps-collapsed';

export function readPanelCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function savePanelCollapsed(collapsed: boolean) {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, String(collapsed));
  } catch {
    /* storage unavailable: the choice lasts for this page only */
  }
}

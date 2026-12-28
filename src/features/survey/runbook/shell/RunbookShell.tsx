import { useCallback, useEffect, useMemo, useState, type PropsWithChildren, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { ArrowLeft, BriefcaseBusiness, ListChecks, PanelLeftOpen, Settings } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { PATHS } from '@/app/paths';
import { useSurveyorSignOut } from '../../sync/useSurveyorSignOut';
import { SyncStatusPill } from '../../sync/SyncStatusPill';
import { ConflictBanner } from '../../sync/ConflictBanner';
import { selectAuth } from '@/features/auth/authSlice';
import { useAppSelector } from '@/store/hooks';
import { AccountControl } from '@/layouts/AccountControl';
import { NavDrawer, NavMenuButton, type NavItem } from '@/layouts/NavDrawer';
import { ThemeToggle } from '@/layouts/ThemeToggle';
import { useNavDrawer } from '@/layouts/useNavDrawer';
import {
  RUNBOOK_MAIN_ID,
  RunbookLayoutContext,
  STEPS_CLOSE_ID,
  STEPS_COLLAPSE_ID,
  STEPS_PANEL_ID,
  STEPS_TOGGLE_ID,
  isWideLayout,
  readPanelCollapsed,
  savePanelCollapsed,
  useRunbookLayout,
  wideLayoutQuery,
  type RunbookLayout,
} from './runbookLayout';
import styles from './RunbookShell.module.scss';

const DRAWER_ITEMS: NavItem[] = [
  { to: PATHS.SURVEYOR_ROOT, label: 'My Jobs', icon: <BriefcaseBusiness size={20} />, end: true },
];

interface RunbookShellProps {
  jobRef: string;
  /** Line under the title, e.g. "MDU-000006 · Harbour View". */
  subtitle?: string;
  /** Survey guide and step list: beside the step on tablets and desktops, a sheet on phones. */
  steps?: ReactNode;
  /** Actions anchored under the step (Next / Submit). */
  footer?: ReactNode;
  /** Older runbook: an anchored "Submit" action instead of `footer`. */
  onContinue?: () => void;
  /** Keeps the Submit button visible but not clickable. */
  continueDisabled?: boolean;
}

/**
 * The runbook's own frame: menu button (navigation drawer), back arrow, title, connection status, theme and
 * account header; the survey steps panel; the step itself with its anchored actions; and the phone bottom bar.
 * It deliberately does not use the AppShell app bar.
 */
export function RunbookShell({
  jobRef, subtitle, steps, footer, onContinue, continueDisabled, children,
}: Readonly<PropsWithChildren<RunbookShellProps>>) {
  const navigate = useNavigate();
  const { name } = useAppSelector(selectAuth);
  const { signOut, signingOut, signOutError, guardDialog } = useSurveyorSignOut();
  const drawer = useNavDrawer();
  const [panelCollapsed, setPanelCollapsed] = useState(readPanelCollapsed);
  const [sheetOpen, setSheetOpen] = useState(false);
  const tab = ({ isActive }: { isActive: boolean }) => [styles.tab, isActive ? styles.tabActive : ''].filter(Boolean).join(' ');

  const collapse = useCallback((collapsed: boolean) => {
    setPanelCollapsed(collapsed);
    savePanelCollapsed(collapsed);
    // The button just pressed is hidden by the change, so keyboard focus moves to the one that undoes it.
    window.requestAnimationFrame(() => document.getElementById(collapsed ? STEPS_TOGGLE_ID : STEPS_COLLAPSE_ID)?.focus());
  }, []);
  const closeSheet = useCallback(() => setSheetOpen(false), []);
  const layout = useMemo<RunbookLayout>(() => ({
    sheetOpen,
    panelCollapsed,
    showSteps: () => (isWideLayout() ? collapse(false) : setSheetOpen(true)),
    hideSteps: () => (isWideLayout() ? collapse(true) : setSheetOpen(false)),
    closeSheet,
  }), [sheetOpen, panelCollapsed, collapse, closeSheet]);

  // The phone sheet: focus moves into it, Escape closes it, focus returns to the Show steps button, and it closes
  // by itself if the screen widens (the panel is then beside the step).
  useEffect(() => {
    if (!sheetOpen) return undefined;
    document.getElementById(STEPS_CLOSE_ID)?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSheetOpen(false);
    };
    const query = wideLayoutQuery();
    const onWiden = () => {
      if (query?.matches) setSheetOpen(false);
    };
    document.addEventListener('keydown', onKey);
    query?.addEventListener?.('change', onWiden);
    return () => {
      document.removeEventListener('keydown', onKey);
      query?.removeEventListener?.('change', onWiden);
      document.getElementById(STEPS_TOGGLE_ID)?.focus();
    };
  }, [sheetOpen]);

  const pageInert = drawer.open || sheetOpen;
  const actions = footer ?? (onContinue && (
    <Button type="button" className={styles.continue} onClick={onContinue} disabled={continueDisabled}>
      Submit
    </Button>
  ));

  return (
    <RunbookLayoutContext.Provider value={layout}>
      <div className={[styles.page, steps ? styles.withSteps : '', panelCollapsed ? styles.collapsed : ''].filter(Boolean).join(' ')}>
        {guardDialog}
        <NavDrawer open={drawer.open} onClose={drawer.closeDrawer} navItems={DRAWER_ITEMS} onSignOut={() => void signOut()} signingOut={signingOut} />

        {/* Everything below is inert behind the open drawer (and, on phones, behind the steps sheet). */}
        <header className={styles.header} inert={pageInert}>
          <NavMenuButton open={drawer.open} onOpen={drawer.openDrawer} />
          <button type="button" className={styles.back} onClick={() => navigate(PATHS.SURVEYOR_JOB_OVERVIEW_ROUTE, { state: { jobRef } })} aria-label="Back to Site Information">
            <ArrowLeft size={22} aria-hidden="true" />
          </button>
          <div className={styles.titles}>
            <h1 className={styles.title}>Survey Runbook</h1>
            {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
          </div>
          <div className={styles.headerActions}>
            <SyncStatusPill />
            <ThemeToggle />
            <AccountControl userName={name ?? ''} roleLabel="Surveyor" onSignOut={() => void signOut()} signingOut={signingOut} />
          </div>
        </header>

        <div className={styles.body}>
          {steps && (
            <>
              <aside
                id={STEPS_PANEL_ID}
                className={[styles.steps, sheetOpen ? styles.stepsOpen : ''].filter(Boolean).join(' ')}
                aria-label="Survey guide and steps"
                role={sheetOpen ? 'dialog' : undefined}
                aria-modal={sheetOpen ? true : undefined}
                inert={drawer.open}
              >
                {steps}
              </aside>
              {sheetOpen && <div className={styles.scrim} onClick={closeSheet} aria-hidden="true" />}
            </>
          )}

          <div className={styles.column} inert={pageInert}>
            <main id={RUNBOOK_MAIN_ID} className={styles.content}>
              {signOutError && <p role="alert">{signOutError}</p>}
              {jobRef && <ConflictBanner jobRef={jobRef} />}
              {children}
            </main>
            {actions && <div className={styles.footer}>{actions}</div>}
          </div>
        </div>

        <nav className={styles.nav} aria-label="Surveyor" inert={pageInert}>
          <NavLink to={PATHS.SURVEYOR_ROOT} end className={tab}>
            <BriefcaseBusiness size={20} aria-hidden="true" />
            <span>My Jobs</span>
          </NavLink>
          <span className={[styles.tab, styles.tabActive].join(' ')} aria-current="page">
            <ListChecks size={20} aria-hidden="true" />
            <span>Survey Runbook</span>
          </span>
          <NavLink to={PATHS.SURVEYOR_ACCOUNT} className={tab}>
            <Settings size={20} aria-hidden="true" />
            <span>Account</span>
          </NavLink>
        </nav>
      </div>
    </RunbookLayoutContext.Provider>
  );
}

/**
 * Opens the survey steps from the step itself: always on phones, and on wider screens while the panel is
 * collapsed. `children` is shown beside it (e.g. "Step 3 of 9").
 */
export function StepsToggle({ children }: Readonly<PropsWithChildren>) {
  const layout = useRunbookLayout();
  return (
    <div className={styles.stepsBar}>
      <button
        type="button"
        id={STEPS_TOGGLE_ID}
        className={styles.stepsToggle}
        aria-controls={STEPS_PANEL_ID}
        onClick={layout.showSteps}
      >
        <PanelLeftOpen size={20} aria-hidden="true" />
        <span>Show steps</span>
      </button>
      {children}
    </div>
  );
}

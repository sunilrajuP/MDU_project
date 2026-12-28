import type { PropsWithChildren } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { ArrowLeft, BriefcaseBusiness, LogOut, Network, Settings } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { PATHS } from '@/app/paths';
import { useSurveyorSignOut } from '../../sync/useSurveyorSignOut';
import { SyncStatusPill } from '../../sync/SyncStatusPill';
import { ConflictBanner } from '../../sync/ConflictBanner';
import { selectAuth } from '@/features/auth/authSlice';
import { useAppSelector } from '@/store/hooks';
import { AccountControl } from '@/layouts/AccountControl';
// import { NetworkToggle } from '../../layout/NetworkToggle';
import styles from './RunbookShell.module.scss';

interface RunbookShellProps {
  jobRef: string;
  /** Anchored "Continue" action; omitted while loading. */
  onContinue?: () => void;
  /** Keeps the Continue button visible but not clickable. */
  continueDisabled?: boolean;
}

/**
 * The runbook's own frame: back arrow, title, connection status and account header, content column,
 * anchored Continue button and the bottom bar. It deliberately does not use the AppShell app bar.
 */
export function RunbookShell({ jobRef, onContinue, continueDisabled, children }: Readonly<PropsWithChildren<RunbookShellProps>>) {
  const navigate = useNavigate();
  const { name } = useAppSelector(selectAuth);
  const { signOut, signingOut, signOutError, guardDialog } = useSurveyorSignOut();
  const side = ({ isActive }: { isActive: boolean }) => [styles.sideItem, isActive ? styles.sideItemActive : ''].filter(Boolean).join(' ');
  const tab = ({ isActive }: { isActive: boolean }) => [styles.tab, isActive ? styles.tabActive : ''].filter(Boolean).join(' ');

  return (
    <div className={styles.page}>
      {guardDialog}
      {/* Desktop only: left navigation replaces the bottom tab bar. */}
      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <span className={styles.brandMark}>
            <Network size={20} aria-hidden="true" />
          </span>
          <div className={styles.brandText}>
            <span className={styles.brandName}>MDU</span>
            <span className={styles.brandSubtitle}>FIBRE SURVEY</span>
          </div>
        </div>
        <nav className={styles.sideNav} aria-label="Surveyor">
          <NavLink to={PATHS.SURVEYOR_ROOT} end className={side}>
            <BriefcaseBusiness size={20} aria-hidden="true" />
            <span>My Jobs</span>
          </NavLink>
          <button type="button" className={styles.sideItem} onClick={() => void signOut()} disabled={signingOut}>
            <LogOut size={20} aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </nav>
      </aside>

      <header className={styles.header}>
        <button type="button" className={styles.back} onClick={() => navigate(PATHS.SURVEYOR_ROOT)} aria-label="Back to My Jobs">
          <ArrowLeft size={22} aria-hidden="true" />
        </button>
        <h1 className={styles.title}>Survey Runbook</h1>
        <div className={styles.headerActions}>
          <SyncStatusPill />
          <AccountControl userName={name ?? ''} roleLabel="Surveyor" onSignOut={() => void signOut()} signingOut={signingOut} />
        </div>
      </header>

      <main className={styles.content}>
        {signOutError && <p role="alert">{signOutError}</p>}
        {/* <div className={styles.toolbar}>
          <NetworkToggle />
        </div> */}
        {jobRef && <ConflictBanner jobRef={jobRef} />}
        {children}
      </main>

      {onContinue && (
        <div className={styles.action}>
          <Button type="button" className={styles.continue} onClick={onContinue} disabled={continueDisabled}>
            Submit
          </Button>
        </div>
      )}

      <nav className={styles.nav} aria-label="Surveyor">
        <NavLink to={PATHS.SURVEYOR_ROOT} end className={tab}>
          <BriefcaseBusiness size={20} aria-hidden="true" />
          <span>My Jobs</span>
        </NavLink>
        <NavLink to={PATHS.SURVEYOR_ACCOUNT} className={tab}>
          <Settings size={20} aria-hidden="true" />
          <span>Account</span>
        </NavLink>
      </nav>
    </div>
  );
}

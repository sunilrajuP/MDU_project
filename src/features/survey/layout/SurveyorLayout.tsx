import { Link, Outlet, matchPath, useLocation } from 'react-router-dom';
import { ArrowLeft, BriefcaseBusiness, UserRound } from 'lucide-react';
import { AppShell, type NavItem } from '@/layouts/AppShell';
import { NotificationProvider } from '@/components/ui/NotificationProvider';
import { useAppSelector } from '@/store/hooks';
import { selectAuth } from '@/features/auth/authSlice';
import { useSurveyorSignOut } from '../sync/useSurveyorSignOut';
import { MediaSyncLifecycle } from '../sync/MediaSyncLifecycle';
import { SyncStatusPill } from '../sync/SyncStatusPill';
import { ConflictBanner } from '../sync/ConflictBanner';
import { PATHS } from '@/app/paths';
import { useJobRef } from '@/app/useJobRef';
import { TOOLBAR_SLOT_ID } from '../jobs/MyJobsPage';
// import { NetworkToggle } from './NetworkToggle';
import styles from './SurveyorLayout.module.scss';

// Order matters: more specific patterns first.
const TITLES: { path: string; title: string }[] = [
  { path: PATHS.SURVEYOR_JOB_OVERVIEW_ROUTE, title: 'Job Overview' },
  { path: PATHS.SURVEYOR_JOB_MAP_ROUTE, title: 'Map' },
  { path: PATHS.SURVEYOR_JOB_SITE_INFO_ROUTE, title: 'Contacts & Access' },
  { path: PATHS.SURVEYOR_JOB_RUNBOOK_ROUTE, title: 'Survey Runbook' },
  { path: PATHS.SURVEYOR_ACCOUNT, title: 'Account' },
  { path: PATHS.SURVEYOR_ROOT, title: 'My Jobs' },
];

/** Surveyor app shell. Reuses AppShell; Manager layout and routes are untouched. */
export function SurveyorLayout() {
  const { pathname } = useLocation();
  const auth = useAppSelector(selectAuth);
  const { signOut, signingOut, signOutError, guardDialog } = useSurveyorSignOut();

  const jobRef = useJobRef();

  const title = TITLES.find((entry) => matchPath({ path: entry.path, end: true }, pathname))?.title ?? 'My Jobs';

  // Back arrow on Job Overview (-> My Jobs) and Map (-> Job Overview).
  let backTo: { to: string; label: string } | undefined;
  if (jobRef && matchPath({ path: PATHS.SURVEYOR_JOB_OVERVIEW_ROUTE, end: true }, pathname)) {
    backTo = { to: PATHS.SURVEYOR_ROOT, label: 'Back to My Jobs' };
  } else if (jobRef && matchPath({ path: PATHS.SURVEYOR_JOB_MAP_ROUTE, end: true }, pathname)) {
    backTo = { to: PATHS.SURVEYOR_JOB_OVERVIEW_ROUTE, label: 'Back to Job Overview' };
  } else if (jobRef && matchPath({ path: PATHS.SURVEYOR_JOB_SITE_INFO_ROUTE, end: true }, pathname)) {
    backTo = { to: PATHS.SURVEYOR_JOB_OVERVIEW_ROUTE, label: 'Back to Job Overview' };
  }

  // Navigation drawer (opened from the header menu button): My Jobs (+ Sign Out added by the drawer). The app
  // bar's account menu covers the Account page on tablet and desktop.
  const navItems: NavItem[] = [
    { to: PATHS.SURVEYOR_ROOT, label: 'My Jobs', icon: <BriefcaseBusiness size={20} />, end: true },
  ];
  // Phone bottom bar: My Jobs, Account.
  const bottomNavItems: NavItem[] = [
    ...navItems,
    { to: PATHS.SURVEYOR_ACCOUNT, label: 'Account', icon: <UserRound size={20} /> },
  ];

  return (
    <NotificationProvider>
      <MediaSyncLifecycle />
      {guardDialog}
      <AppShell
        title={title}
        // subtitle={subtitle}
        roleLabel="Surveyor"
        userName={auth.name ?? ''}
        navItems={navItems}
        bottomNavItems={bottomNavItems}
        onSignOut={() => void signOut()}
        signingOut={signingOut}
        connectionStatus={<SyncStatusPill />}
        titleLeading={
          backTo && (
            <Link to={backTo.to} state={jobRef ? { jobRef } : undefined} className={styles.back} aria-label={backTo.label}>
              <ArrowLeft size={22} aria-hidden="true" />
            </Link>
          )
        }
      >
        {signOutError && <p role="alert">{signOutError}</p>}
        <div className={styles.page}>
          {jobRef && <ConflictBanner jobRef={jobRef} />}
          {/* Dev-only; renders nothing in production builds. */}
          <div className={styles.toolbar}>
            <div id={TOOLBAR_SLOT_ID} className={styles.slot} />
            {/* <NetworkToggle /> */}
          </div>
          <Outlet />
        </div>
      </AppShell>
    </NotificationProvider>
  );
}

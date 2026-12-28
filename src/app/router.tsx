import { createBrowserRouter, Navigate } from 'react-router-dom';
import { LoginPage } from '@/features/auth/LoginPage';
import { ManagerLayout } from '@/features/manager/ManagerLayout';
import { ManagerDashboardPage } from '@/features/manager/ManagerDashboardPage';
import { ManagerJobListPage } from '@/features/manager/ManagerJobListPage';
import { CreateJobPage } from '@/features/createJob/CreateJobPage';
import { JobDetailsPage } from '@/features/jobs/JobDetailsPage';
import { NotificationProvider } from '@/components/ui/NotificationProvider';
import { MediaSyncLifecycle } from '@/features/survey/sync/MediaSyncLifecycle';
import { SurveyorLayout } from '@/features/survey/layout/SurveyorLayout';
import { BackendRunbookPage } from '@/features/survey/runbook/BackendRunbookPage';
import { PhotoEditorPage } from '@/features/survey/capture/PhotoEditorPage';
import { MyJobsPage } from '@/features/survey/jobs/MyJobsPage';
import { JobOverviewPage } from '@/features/survey/overview/JobOverviewPage';
import { MapPage } from '@/features/survey/overview/MapPage';
import { SiteInfoPage } from '@/features/survey/siteinfo/SiteInfoPage';
import { AccountPage } from '@/features/survey/account/AccountPage';
import { QcHome } from '@/features/stubs/QcHome';
import { DesignerHome } from '@/features/stubs/DesignerHome';
import { RequireRole } from './guards';
import { LegacyJobRedirect, RequireJob } from './jobRoute';
import { PATHS } from './paths';

export const router = createBrowserRouter([
  { path: PATHS.LOGIN, element: <LoginPage /> },

  {
    path: '/',
    element: (
      <RequireRole roles={['Manager', 'TeamLead']}>
        <ManagerLayout />
      </RequireRole>
    ),
    children: [
      { index: true, element: <Navigate to={PATHS.MANAGEMENT_DASHBOARD} replace /> },
      { path: PATHS.MANAGEMENT_DASHBOARD.slice(1), element: <ManagerDashboardPage /> },
      { path: `${PATHS.MANAGEMENT_JOBS_ROUTE.slice(1)}/:filter`, element: <ManagerJobListPage /> },
      {
        path: PATHS.MANAGEMENT_CREATE_JOB.slice(1),
        element: <CreateJobPage backPath={PATHS.MANAGEMENT_DASHBOARD} />,
      },
      {
        path: PATHS.MANAGEMENT_EDIT_JOB_ROUTE.slice(1),
        element: <RequireJob fallback={PATHS.MANAGEMENT_DASHBOARD}><CreateJobPage backPath={PATHS.MANAGEMENT_DASHBOARD} /></RequireJob>,
      },
      {
        path: PATHS.MANAGEMENT_JOB_DETAILS_ROUTE.slice(1),
        element: <RequireJob fallback={PATHS.MANAGEMENT_DASHBOARD}><JobDetailsPage backPath={PATHS.MANAGEMENT_DASHBOARD} /></RequireJob>,
      },
      { path: 'dashboard/editjob/:jobRef', element: <LegacyJobRedirect to={PATHS.MANAGEMENT_EDIT_JOB_ROUTE} /> },
      { path: 'dashboard/jobdetails/:jobRef', element: <LegacyJobRedirect to={PATHS.MANAGEMENT_JOB_DETAILS_ROUTE} /> },
    ],
  },

  // The runbook has its own header (back arrow + connection pill), so it sits outside SurveyorLayout.
  {
    path: PATHS.SURVEYOR_JOB_RUNBOOK_ROUTE,
    element: (
      <RequireRole roles={['Surveyor']}>
        <NotificationProvider>
          <MediaSyncLifecycle />
          <RequireJob fallback={PATHS.SURVEYOR_ROOT}><BackendRunbookPage /></RequireJob>
        </NotificationProvider>
      </RequireRole>
    ),
  },
  // Full-page Photo Markup Editor, opened from a runbook photo.
  {
    path: PATHS.SURVEYOR_PHOTO_EDITOR_ROUTE,
    element: (
      <RequireRole roles={['Surveyor']}>
        <PhotoEditorPage />
      </RequireRole>
    ),
  },
  {
    path: PATHS.SURVEYOR_ROOT,
    element: (
      <RequireRole roles={['Surveyor']}>
        <SurveyorLayout />
      </RequireRole>
    ),
    children: [
      { index: true, element: <MyJobsPage /> },
      { path: PATHS.SURVEYOR_ACCOUNT.slice(PATHS.SURVEYOR_ROOT.length + 1), element: <AccountPage /> },
      {
        path: PATHS.SURVEYOR_JOB_OVERVIEW_ROUTE.slice(PATHS.SURVEYOR_ROOT.length + 1),
        element: <RequireJob fallback={PATHS.SURVEYOR_ROOT}><JobOverviewPage /></RequireJob>,
      },
      {
        path: PATHS.SURVEYOR_JOB_MAP_ROUTE.slice(PATHS.SURVEYOR_ROOT.length + 1),
        element: <RequireJob fallback={PATHS.SURVEYOR_ROOT}><MapPage /></RequireJob>,
      },
      {
        path: PATHS.SURVEYOR_JOB_SITE_INFO_ROUTE.slice(PATHS.SURVEYOR_ROOT.length + 1),
        element: <RequireJob fallback={PATHS.SURVEYOR_ROOT}><SiteInfoPage /></RequireJob>,
      },
      { path: 'jobs/:jobRef/overview', element: <LegacyJobRedirect to={PATHS.SURVEYOR_JOB_OVERVIEW_ROUTE} /> },
      { path: 'jobs/:jobRef/map', element: <LegacyJobRedirect to={PATHS.SURVEYOR_JOB_MAP_ROUTE} /> },
      { path: 'jobs/:jobRef/site-info', element: <LegacyJobRedirect to={PATHS.SURVEYOR_JOB_SITE_INFO_ROUTE} /> },
      { path: 'jobs/:jobRef/runbook', element: <LegacyJobRedirect to={PATHS.SURVEYOR_JOB_RUNBOOK_ROUTE} /> },
      { path: '*', element: <Navigate to={PATHS.SURVEYOR_ROOT} replace /> },
    ],
  },
  {
    path: PATHS.QC_ROOT,
    element: (
      <RequireRole roles={['QC']}>
        <QcHome />
      </RequireRole>
    ),
  },
  {
    path: PATHS.DESIGNER_ROOT,
    element: (
      <RequireRole roles={['Designer']}>
        <DesignerHome />
      </RequireRole>
    ),
  },

  { path: '*', element: <Navigate to={PATHS.LOGIN} replace /> },
]);

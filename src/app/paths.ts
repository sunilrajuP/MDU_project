export const PATHS = {
  LOGIN: '/login',

  MANAGEMENT_DASHBOARD: '/dashboard',
  MANAGEMENT_JOBS_ROUTE: '/dashboard/jobs',
  MANAGEMENT_CREATE_JOB: '/createJob',
  MANAGEMENT_JOB_DETAILS_ROUTE: '/dashboard/jobdetails',
  MANAGEMENT_EDIT_JOB_ROUTE: '/dashboard/editjob',

  // Out of scope this task — stubbed only because routes/nav already reference them.
  SURVEYOR_ROOT: '/survey',

  // Surveyor app. SURVEYOR_ROOT is "My Jobs".
  SURVEYOR_ACCOUNT: '/survey/account',
  SURVEYOR_JOB_OVERVIEW_ROUTE: '/survey/jobs/overview',
  SURVEYOR_JOB_MAP_ROUTE: '/survey/map',
  SURVEYOR_JOB_SITE_INFO_ROUTE: '/survey/site-info',
  SURVEYOR_JOB_RUNBOOK_ROUTE: '/survey/runbook',
  // Opened from a runbook photo; the photo to edit and the page to return to travel in the router state.
  SURVEYOR_PHOTO_EDITOR_ROUTE: '/survey/runbook/photo-editor',
  QC_ROOT: '/qc',
  DESIGNER_ROOT: '/designer',
} as const;

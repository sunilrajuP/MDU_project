import { useGetSiteInfoQuery } from '@/api/surveyorApi';
import { latestPinnedAddress } from '@/api/pinnedAddress';
import { isJobLocked } from '@/config/rules/assignment';
import { isJobOverdue } from '@/features/jobs/jobStatus';
import type { Job } from '@/types/domain';

interface JobSummaryNames {
  assigneeTeamLead?: string;
  createdByName?: string;
}

/** Display values shared by every management job list view (cards and table rows). */
export function useJobSummary(job: Job, { assigneeTeamLead, createdByName }: JobSummaryNames) {
  // The address of the surveyor's latest map pin is stored with the site information on the server, so it is
  // visible from any device; the copy kept on this device covers the moment before that request returns.
  const { data: siteInfoData } = useGetSiteInfoQuery(job.jobRef || job.id);
  const siteInfo = siteInfoData?.siteInfo;
  const serverAddress = siteInfo && 'siteAddress' in siteInfo && typeof siteInfo.siteAddress === 'string'
    ? siteInfo.siteAddress
    : undefined;
  const displayAddress = serverAddress ?? latestPinnedAddress(job.jobRef || job.id, job.address);
  const creatorName = createdByName?.trim() || job.createdByName?.trim();
  const leadName = assigneeTeamLead ?? job.assigneeName
    ?? (job.leadAssignmentKnown === false ? 'Not available' : 'Unassigned');

  return {
    displayAddress,
    creatorName,
    leadName,
    overdue: isJobOverdue(job),
    locked: isJobLocked(job),
  };
}

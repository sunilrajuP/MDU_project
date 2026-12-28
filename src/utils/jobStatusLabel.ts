import type { JobDisplayStatus } from '@/types/domain';

const STATUS_LABEL: Record<JobDisplayStatus, string> = {
  new: 'Yet to Assign',
  YetToAssign: 'Yet to Assign',
  assigned_teamlead: 'Not Started',
  assigned_surveyor: 'Not Started',
  in_progress: 'In Progress',
  submitted: 'Pending QC',
  pending_qc: 'Pending QC',
  returned: 'Returned',
  approved: 'Approved',
  overdue: 'Overdue',
};

export const getStatusLabel = (status: JobDisplayStatus) => STATUS_LABEL[status];

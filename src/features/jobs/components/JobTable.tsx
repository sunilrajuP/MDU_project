import { useState, type ReactNode } from 'react';
import { ChevronRight, MapPin, Pencil } from 'lucide-react';
import type { Job, Role } from '@/types/domain';
import { Checkbox } from '@/components/ui/Checkbox';
import { SortButton } from '@/components/ui/SortButton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { getDisplayJobStatus } from '@/features/jobs/jobStatus';
import type { ColumnSort } from '@/features/jobs/sorting';
import { useJobSummary } from '@/features/jobs/useJobSummary';
import { formatDate } from '@/utils/date';
import { getStatusLabel } from '@/utils/jobStatusLabel';
import styles from './JobTable.module.scss';

/** The header "select all" box: it covers the selectable rows of the page on screen. */
export interface JobTableSelection {
  state: 'none' | 'some' | 'all';
  /** True when no row on the page can be selected. */
  disabled: boolean;
  onToggleAll: () => void;
}

/** One row's checkbox. Pass it to every row whenever the table has `selection`. */
export interface JobRowSelection {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}

/** The columns whose headers sort the table when clicked: Job Title (the site name), Location, Scheduled Date, Status. */
export type JobTableSortColumn = 'site' | 'address' | 'schedule' | 'status';

interface JobTableProps {
  managementRole?: Role;
  /** The column the rows are sorted by. Omit for the default order. */
  sort?: ColumnSort<JobTableSortColumn>;
  /** Called when a sortable header is clicked; without it the headers are plain text. */
  onSort?: (column: JobTableSortColumn) => void;
  /** Adds the leading checkbox column (Figma "Select"). */
  selection?: JobTableSelection;
  /** Rendered inside the table card below the rows, e.g. pagination. */
  footer?: ReactNode;
  /** `JobTableRow` elements. */
  children: ReactNode;
}

export function JobTable({ managementRole, sort, onSort, selection, footer, children }: Readonly<JobTableProps>) {
  const sortedBy = (column: JobTableSortColumn) => (sort?.key === column ? sort.direction : undefined);
  const sortable = (column: JobTableSortColumn, label: ReactNode) => (onSort
    ? (
      <SortButton direction={sortedBy(column)} order={column === 'schedule' ? 'date' : 'alphabetical'} onClick={() => onSort(column)}>
        {label}
      </SortButton>
    )
    : label);

  return (
    <div className={styles.card} data-management-role={managementRole}>
      <table className={styles.table}>
        <thead>
          <tr>
            {selection && (
              <th scope="col" className={`${styles.selectCell} ${styles.colSelect}`}>
                <label className={styles.selectHit}>
                  <Checkbox
                    aria-label="Select all jobs on this page"
                    checked={selection.state === 'all'}
                    indeterminate={selection.state === 'some'}
                    disabled={selection.disabled}
                    onChange={selection.onToggleAll}
                  />
                </label>
              </th>
            )}
            <th scope="col" className={styles.colSite} aria-sort={sortedBy('site')}>
              <span className={styles.desktopSiteLabel}>{sortable('site', 'Job Title')}</span>
              <span className={styles.mobileSiteLabel}>
                {sortable('site', 'Site Name')} / {sortable('address', 'Address')}
              </span>
            </th>
            <th scope="col" className={`${styles.optional} ${styles.colLocation}`} aria-sort={sortedBy('address')}>
              {sortable('address', 'Location')}
            </th>
            <th scope="col" className={`${styles.optional} ${styles.colLead}`}>Lead</th>
            <th scope="col" className={`${styles.optional} ${styles.colSurveyor}`}>Surveyor</th>
            <th scope="col" className={styles.colDate} aria-sort={sortedBy('schedule')}>
              {sortable('schedule', (
                <>
                  <span className={styles.labelLong}>Scheduled Date</span>
                  <span className={styles.labelShort}>Date</span>
                </>
              ))}
            </th>
            <th scope="col" className={styles.colStatus} aria-sort={sortedBy('status')}>{sortable('status', 'Status')}</th>
            <th scope="col" className={`${styles.creatorColumn} ${styles.colCreator}`}>Created By</th>
            <th scope="col" className={styles.colActions}>
              <span className={styles.actionsLabel}>
                <span className={styles.desktopActionLabel}>Actions</span>
                <span className={styles.mobileActionLabel}>Action</span>
              </span>
              <span className={styles.tabletActionLabels} aria-hidden="true">
                <span>View More</span><span>Edit</span>
              </span>
            </th>
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
      {footer && <div className={styles.footer}>{footer}</div>}
    </div>
  );
}

interface JobTableRowProps {
  job: Job;
  /** Opens the job's details (the Job panel in view mode). */
  onView: () => void;
  /** Opens the job's edit form; omit when the user may not edit the job. Hidden for locked jobs either way. */
  onEdit?: () => void;
  /** The row's checkbox, when the table has a selection column. */
  selection?: JobRowSelection;
  assigneeTeamLead?: string;
  createdByName?: string;
  latestSurveyorName?: string;
}

export function JobTableRow({
  job,
  onView,
  onEdit,
  selection,
  assigneeTeamLead,
  createdByName,
  latestSurveyorName,
}: Readonly<JobTableRowProps>) {
  const { displayAddress, creatorName, leadName, overdue, locked } = useJobSummary(job, { assigneeTeamLead, createdByName });
  const surveyorName = latestSurveyorName ?? 'Unassigned';
  const creator = creatorName ?? 'Not available';
  const displayStatus = getDisplayJobStatus(job);

  return (
    <tr className={`${styles.row} ${selection?.checked ? styles.rowSelected : ''}`}>
      {selection && (
        <td className={styles.selectCell}>
          <label className={styles.selectHit} title={selection.disabled ? 'This job cannot be reassigned' : undefined}>
            <Checkbox
              aria-label={`Select ${job.siteName}`}
              checked={selection.checked}
              disabled={selection.disabled}
              onChange={(event) => selection.onChange(event.target.checked)}
            />
          </label>
        </td>
      )}
      <td>
        <span className={styles.siteName} title={job.siteName}>{job.siteName}</span>
        <span className={styles.mobileAddress}><AddressCell address={displayAddress} /></span>
      </td>
      <td className={styles.optional}>
        <AddressCell address={displayAddress} />
      </td>
      <td className={`${styles.optional} ${styles.colLead}`}>
        <span
          className={`${styles.value} ${leadName === 'Unassigned' ? styles.unassigned : ''}`}
          title={`Lead: ${leadName}`}
        >
          {leadName}
        </span>
      </td>
      <td className={`${styles.optional} ${styles.colSurveyor}`}>
        <span
          className={`${styles.value} ${latestSurveyorName ? '' : styles.unassigned}`}
          title={`Surveyor: ${surveyorName}`}
        >
          {surveyorName}
        </span>
      </td>
      <td>
        <span className={`${styles.value} ${styles.date} ${overdue ? styles.overdue : ''}`}
          data-status={displayStatus} title={getStatusLabel(displayStatus)}>
          <span className={styles.mobileStatusLabel}>{getStatusLabel(displayStatus)}: </span>
          {job.scheduledDate ? formatDate(job.scheduledDate) : 'Unscheduled'}
        </span>
      </td>
      <td className={styles.status}>
        <StatusBadge status={displayStatus} />
      </td>
      <td className={styles.creatorColumn}>
        <span className={styles.creator} title={`Created by: ${creator}`}>{creator}</span>
      </td>
      <td>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.action}
            aria-haspopup="dialog"
            aria-label={`View more details for ${job.siteName}`}
            onClick={onView}
          >
            <span className={styles.actionText}>View More</span>
            <ChevronRight size={14} aria-hidden="true" />
          </button>
          {onEdit && !locked && (
            <button
              type="button"
              className={`${styles.action} ${styles.editAction}`}
              aria-haspopup="dialog"
              aria-label={`Edit ${job.siteName}`}
              onClick={onEdit}
            >
              <Pencil size={14} aria-hidden="true" />
              <span className={styles.actionText}>Edit Job</span>
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

/** Truncated address that reveals the full text on hover or keyboard focus (Escape hides it). */
function AddressCell({ address }: Readonly<{ address: string }>) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  return (
    <span
      className={styles.address}
      tabIndex={0}
      onMouseEnter={() => { setHovered(true); setDismissed(false); }}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => { setFocused(true); setDismissed(false); }}
      onBlur={() => setFocused(false)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setDismissed(true);
      }}
    >
      <MapPin className={styles.pin} size={18} aria-hidden="true" />
      <span className={styles.addressText}>{address}</span>
      {(hovered || focused) && !dismissed && (
        <span className={styles.tooltip} role="tooltip" aria-hidden="true">{address}</span>
      )}
    </span>
  );
}

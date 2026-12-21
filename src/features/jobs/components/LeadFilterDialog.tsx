import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Modal } from '@/components/ui/Modal';
import styles from './JobListDialog.module.scss';

export interface LeadFilterOption {
  key: string;
  label: string;
  /** Jobs in the current list with this lead. */
  count: number;
}

interface LeadFilterDialogProps {
  options: LeadFilterOption[];
  /** Keys of the leads currently filtered on; empty means no filter. */
  selected: ReadonlySet<string>;
  onApply: (keys: Set<string>) => void;
  onClose: () => void;
}

/** Filters the job list by its Lead column. Any number of leads can be ticked; nothing ticked shows every job. */
export function LeadFilterDialog({ options, selected, onApply, onClose }: Readonly<LeadFilterDialogProps>) {
  // Changes stay in the dialog until Apply; closing it keeps the current filter.
  const [draft, setDraft] = useState(() => new Set(selected));

  function toggle(key: string, checked: boolean) {
    setDraft((current) => {
      const next = new Set(current);
      if (checked) next.add(key); else next.delete(key);
      return next;
    });
  }

  return (
    <Modal
      size="sm"
      title="Filter by Team Lead"
      subtitle="Show only jobs led by the team leads you tick"
      onClose={onClose}
      closeLabel="Close dialog"
      footer={(
        <div className={styles.actions}>
          <Button type="button" variant="outline" disabled={draft.size === 0} onClick={() => setDraft(new Set())}>
            Clear all
          </Button>
          <Button type="button" onClick={() => onApply(draft)}>Apply</Button>
        </div>
      )}
    >
      {options.length === 0 ? (
        <p className={styles.status}>There are no team leads to filter by.</p>
      ) : (
        <fieldset className={styles.fieldset}>
          <legend className={styles.legend}>Team Leads</legend>
          <ul className={styles.list}>
            {options.map((option) => {
              const checked = draft.has(option.key);
              return (
                <li key={option.key}>
                  <label className={`${styles.option} ${checked ? styles.optionChecked : ''}`}>
                    <Checkbox checked={checked} onChange={(event) => toggle(option.key, event.target.checked)} />
                    <span className={styles.name}>{option.label}</span>
                    <span className={styles.count} aria-hidden="true">{option.count}</span>
                    <span className={styles.srOnly}>{`, ${option.count} ${option.count === 1 ? 'job' : 'jobs'}`}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}
    </Modal>
  );
}

import { useId, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Modal } from '@/components/ui/Modal';
import styles from './LeadFilterDialog.module.scss';

export interface LeadFilterOption {
  key: string;
  label: string;
}

interface LeadFilterDialogProps {
  options: LeadFilterOption[];
  /** Keys of the leads currently filtered on; empty means no filter. */
  selected: ReadonlySet<string>;
  onApply: (keys: Set<string>) => void;
  onClose: () => void;
}

/**
 * The job list's Filter panel. Its Team Lead section filters by the Lead column: any number of leads can be
 * ticked, and nothing ticked shows every job. Ticks stay in the panel until Apply; closing it keeps the current filter.
 */
export function LeadFilterDialog({ options, selected, onApply, onClose }: Readonly<LeadFilterDialogProps>) {
  const [draft, setDraft] = useState(() => new Set(selected));
  const [query, setQuery] = useState('');

  const term = query.trim().toLocaleLowerCase();
  // Searching only hides names: a ticked lead stays ticked while it is out of view.
  const shown = term ? options.filter((option) => option.label.toLocaleLowerCase().includes(term)) : options;

  function toggle(key: string, checked: boolean) {
    setDraft((current) => {
      const next = new Set(current);
      if (checked) next.add(key); else next.delete(key);
      return next;
    });
  }

  function resetAll() {
    setDraft(new Set());
    setQuery('');
  }

  return (
    <Modal
      size="xs"
      title="Filter"
      onClose={onClose}
      closeLabel="Close dialog"
      footer={(
        <div className={styles.actions}>
          <Button type="button" variant="outline" className={styles.reset} onClick={resetAll}>
            Reset All
          </Button>
          <Button type="button" onClick={() => onApply(draft)}>Apply</Button>
        </div>
      )}
    >
      <FilterSection title="Team Lead" defaultOpen>
        {options.length === 0 ? (
          <p className={styles.empty}>There are no team leads to filter by.</p>
        ) : (
          <>
            <div className={styles.search}>
              <Search className={styles.searchIcon} size={18} aria-hidden="true" />
              <input
                className={styles.searchInput}
                placeholder="Search team leads"
                aria-label="Search team leads"
                autoComplete="off"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            {shown.length === 0 ? (
              <p className={styles.empty}>{`No team leads match “${query.trim()}”.`}</p>
            ) : (
              <ul className={styles.list}>
                {shown.map((option) => (
                  <li key={option.key}>
                    <label className={styles.option}>
                      <Checkbox
                        checked={draft.has(option.key)}
                        onChange={(event) => toggle(option.key, event.target.checked)}
                      />
                      <span className={styles.name}>{option.label}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <div className={styles.clearRow}>
              <button type="button" className={styles.clear} onClick={() => setDraft(new Set())}>
                Clear
              </button>
            </div>
          </>
        )}
      </FilterSection>
    </Modal>
  );
}

/** One collapsible group of the Filter panel: a heading button with a caret, and the controls under it. */
function FilterSection({
  title,
  defaultOpen = false,
  children,
}: Readonly<{ title: string; defaultOpen?: boolean; children: ReactNode }>) {
  const [open, setOpen] = useState(defaultOpen);
  const toggleId = useId();
  const bodyId = useId();

  return (
    <section className={styles.section}>
      <h3 className={styles.sectionHeading}>
        <button
          type="button"
          id={toggleId}
          className={styles.sectionToggle}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((value) => !value)}
        >
          {title}
          <span className={styles.caret} aria-hidden="true" />
        </button>
      </h3>
      <div id={bodyId} role="group" aria-labelledby={toggleId} className={styles.sectionBody} hidden={!open}>
        {children}
      </div>
    </section>
  );
}

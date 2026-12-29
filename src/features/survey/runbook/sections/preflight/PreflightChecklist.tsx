import { useRef, useState } from 'react';
import { ChevronDown, ChevronUp, CircleAlert } from 'lucide-react';
import { Callout } from '@/components/ui/Callout';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { RequiredIndicator } from '../../shell/RequiredIndicator';
import styles from './PreflightSection.module.scss';

export interface ChecklistItem {
  groupId: string;
  /** e.g. "02" */
  groupNo: string;
  groupTitle: string;
  title: string;
  /** Marks the title with a red asterisk. */
  required?: boolean;
  detail: string;
  onFix: () => void;
}

/** Presentational Pre-flight checklist: banner, grouped outstanding items with Fix actions, sign-off progress bar. */
export function PreflightChecklist({ items, percent, openGroups, onOpenGroupsChange }: Readonly<{
  items: ChecklistItem[];
  percent: number;
  /** Optional: keep the open/closed state in the parent so it survives this component being remounted. */
  openGroups?: Record<string, boolean>;
  onOpenGroupsChange?: (next: Record<string, boolean>) => void;
}>) {
  const total = items.length;
  const groups = Array.from(new Set(items.map((item) => item.groupId)));
  // Only the group that was first when the list appeared starts open; it stays fixed so rows never jump open/closed
  // when earlier groups get resolved. Afterwards each group follows the surveyor's own toggles.
  const firstGroup = useRef<string>();
  if (!firstGroup.current && groups[0]) firstGroup.current = groups[0];
  const [localToggled, setLocalToggled] = useState<Record<string, boolean>>({});
  const toggled = openGroups ?? localToggled;
  const setToggled = onOpenGroupsChange ?? setLocalToggled;
  const isOpen = (id: string) => toggled[id] ?? id === firstGroup.current;
  const toggle = (id: string) => setToggled({ ...toggled, [id]: !isOpen(id) });

  return (
    <>
      {total > 0 ? (
        <div className={styles.banner} role="status">
          <h3 className={styles.bannerTitle}>
            {total} item{total === 1 ? '' : 's'} outstanding
          </h3>
          <p className={styles.bannerText}>Work down the list — each entry jumps straight to where it's fixed.</p>
        </div>
      ) : (
        <Callout tone="success">All mandatory checks pass. The survey is ready for sign-off.</Callout>
      )}

      {groups.map((id) => {
        const list = items.filter((item) => item.groupId === id);
        return (
          <section key={id} className={styles.group} aria-label={`${list[0].groupTitle} outstanding items`}>
            <button
              type="button"
              className={styles.groupHead}
              aria-expanded={isOpen(id)}
              aria-controls={`preflight-group-${id}`}
              onClick={() => toggle(id)}
            >
              <span className={styles.groupTitle}>
                <span className={styles.groupNo}>{list[0].groupNo}</span>
                {list[0].groupTitle}
              </span>
              <span className={styles.groupEnd}>
                <span className={styles.pill}>{list.length} to fix</span>
                {isOpen(id) ? <ChevronUp size={18} aria-hidden="true" /> : <ChevronDown size={18} aria-hidden="true" />}
              </span>
            </button>
            {isOpen(id) && (
            <ul className={styles.rows} id={`preflight-group-${id}`}>
              {list.map((item, index) => (
                <li key={`${id}-${index}`} className={styles.row}>
                  <span className={styles.dot} aria-hidden="true" />
                  <span className={styles.rowText}>
                    <span className={styles.rowTitle}>{item.title}<RequiredIndicator required={!!item.required} /></span>
                    <span className={styles.rowDetail}>{item.detail}</span>
                  </span>
                  <button type="button" className={styles.fix} onClick={item.onFix} aria-label={`Fix: ${item.title}`}>
                    Fix →
                  </button>
                </li>
              ))}
            </ul>
            )}
          </section>
        );
      })}

      <div className={styles.bar} role="status" aria-live="polite">
        <ProgressBar value={percent} label="Sign-off progress" />
        <span className={styles.barPercent}>{percent}%</span>
        <span className={total > 0 ? styles.barTodo : styles.barDone}>
          {total > 0 ? (
            <>
              <CircleAlert size={16} aria-hidden="true" /> {total} to sign off
            </>
          ) : (
            'Ready to sign off'
          )}
        </span>
      </div>
    </>
  );
}

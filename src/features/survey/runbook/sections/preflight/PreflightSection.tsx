import { Button } from '@/components/ui/Button';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { useGetRunbookConfigQuery } from '@/api/surveyorApi';
import type { SectionKey } from '@/types/surveyor';
import type { Issue } from '../../model/types';
import { joinList } from '../../logic/common';
import { SECTION_ORDER } from '../../model/defaults';
import { useRunbook } from '../../state/runbookContext';
import { PreflightChecklist, type ChecklistItem } from './PreflightChecklist';
import styles from './PreflightSection.module.scss';

/** Short names used in the "02 · Floor Plans" tags and the "X and Y are complete" sentence. */
const SHORT: Partial<Record<SectionKey, string>> = {
  whs: 'WHS',
  bfd: 'BFD selection',
  external: 'External Network & Site Entry',
  internal: 'Internal Network',
  floorPlans: 'Floor Plans',
  nbnDesign: 'NBN Design Inputs',
  bom: 'BoM Review & Confirm',
};

const pad = (position: number) => String(position).padStart(2, '0');

/** Section 8: Pre-flight Validation. Every figure and card here is derived from the other sections' state. */
export function PreflightSection() {
  const { issues, progress, summaries, openSection } = useRunbook();
  useGetRunbookConfigQuery(); // titles are static here; keeps the config warm for navigation

  const groups = issues.length;
  const completeSections = SECTION_ORDER.filter((key) => key !== 'preflight' && key !== 'signoff' && summaries[key].status === 'complete');
  const completeNames = completeSections.map((key) => SHORT[key] ?? key);

  let sentence = `${progress.completeCount} of ${progress.total} survey steps complete. `;
  if (completeNames.length === 0) sentence += 'No steps are complete yet; ';
  else sentence += `${joinList(completeNames)} ${completeNames.length === 1 ? 'is' : 'are'} complete; `;
  sentence += groups === 0 ? 'validation has passed.' : 'validation has not passed.';

  /** Opens the owning section, then (best effort) scrolls to and focuses the field named by the issue. */
  const fix = (issue: Issue) => {
    openSection(issue.sectionKey);
    window.setTimeout(() => {
      const root = document.getElementById(`runbook-${issue.sectionKey}`);
      if (!root) return;
      const needle = issue.title.trim().toLowerCase();
      const match = Array.from(root.querySelectorAll<HTMLElement>('label, legend, p, h3, h4, span, [aria-invalid="true"]')).find(
        (el) => el.children.length === 0 && (el.textContent ?? '').trim().toLowerCase() === needle,
      );
      const target = match ?? root.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (!target) return;
      target.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      const field = target.closest('div')?.querySelector<HTMLElement>('input, textarea, button');
      field?.focus({ preventScroll: true });
    }, 350);
  };

  const items: ChecklistItem[] = issues.map((issue) => ({
    groupId: issue.sectionKey,
    groupNo: pad(SECTION_ORDER.indexOf(issue.sectionKey) + 1),
    groupTitle: SHORT[issue.sectionKey] ?? issue.sectionKey,
    title: issue.title,
    detail: issue.detail,
    onFix: () => fix(issue),
  }));

  return (
    <>
      <div className={styles.summary}>
        <h3 className={styles.percent}>{progress.percent}% complete</h3>
        <ProgressBar value={progress.percent} label="Survey completion" />
        <p className={styles.sentence}>{sentence}</p>
      </div>

      <PreflightChecklist items={items} percent={progress.percent} />

      <Button type="button" disabled={groups === 0} onClick={() => issues[0] && openSection(issues[0].sectionKey)}>
        Fix Outstanding Items
      </Button>
      <Button type="button" variant="secondary" disabled={groups > 0} onClick={() => openSection('signoff')}>
        Submit survey
      </Button>
      <p className={styles.footnote}>
        Submission remains disabled while mandatory checks are outstanding. Offline pending sync does not mean submitted.
      </p>
    </>
  );
}

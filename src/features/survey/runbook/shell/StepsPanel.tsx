import { useEffect, useRef } from 'react';
import { Check, PanelLeftClose, X } from 'lucide-react';
import { SurveyGuideCard } from './SurveyGuideCard';
import { STEPS_CLOSE_ID, STEPS_COLLAPSE_ID, useRunbookLayout } from './runbookLayout';
import styles from './StepsPanel.module.scss';

export type StepTone = 'success' | 'warning' | 'neutral';

export interface StepItem {
  key: string;
  title: string;
  /** Status line under the title, e.g. "Completed" or "Current · 7/8". */
  status: string;
  tone: StepTone;
  /** Check for a finished step, a dot for the step to do next, otherwise the step number. */
  marker: 'done' | 'current' | 'number';
  /** Cannot be opened from the list (the step shown is never disabled). */
  disabled?: boolean;
}

interface StepsPanelProps {
  guide: {
    percent: number;
    completeCount: number;
    total: number;
    nextTitle: string | null;
    onContinue: () => void;
  };
  steps: StepItem[];
  selectedKey: string;
  onSelect: (key: string) => void;
}

/** Survey guide card and the numbered list of survey steps; the selected step is shown beside it. */
export function StepsPanel({ guide, steps, selectedKey, onSelect }: Readonly<StepsPanelProps>) {
  const layout = useRunbookLayout();
  const listRef = useRef<HTMLElement>(null);
  // Keeps the selected step in view when it changes from elsewhere (Next, Continue, a Pre-flight Fix link).
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-current="step"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedKey]);
  const choose = (key: string) => {
    layout.closeSheet();
    onSelect(key);
  };

  return (
    <div className={styles.panel}>
      <div className={styles.controls}>
        <span className={styles.sheetTitle}>Survey steps</span>
        <button type="button" id={STEPS_COLLAPSE_ID} className={[styles.control, styles.collapse].join(' ')} onClick={layout.hideSteps} aria-label="Collapse survey steps" title="Collapse survey steps">
          <PanelLeftClose size={22} aria-hidden="true" />
        </button>
        <button type="button" id={STEPS_CLOSE_ID} className={[styles.control, styles.close].join(' ')} onClick={layout.hideSteps} aria-label="Close survey steps">
          <X size={22} aria-hidden="true" />
        </button>
      </div>

      <SurveyGuideCard
        percent={guide.percent}
        completeCount={guide.completeCount}
        total={guide.total}
        nextTitle={guide.nextTitle}
        onContinue={() => {
          layout.closeSheet();
          guide.onContinue();
        }}
      />

      <h2 className={styles.heading}>Your survey steps · {steps.length} steps</h2>
      <nav ref={listRef} aria-label="Survey steps">
        <ol className={styles.list}>
          {steps.map((step, index) => {
            const selected = step.key === selectedKey;
            return (
              <li key={step.key} className={styles.item}>
                <button
                  type="button"
                  className={[styles.step, selected ? styles.selected : ''].filter(Boolean).join(' ')}
                  aria-current={selected ? 'step' : undefined}
                  disabled={step.disabled && !selected}
                  onClick={() => choose(step.key)}
                >
                  <span className={[styles.marker, styles[step.marker]].join(' ')} aria-hidden="true">
                    {step.marker === 'done' ? <Check size={16} strokeWidth={3} />
                      : step.marker === 'current' ? <span className={styles.dot} /> : index + 1}
                  </span>
                  <span className={styles.text}>
                    <span className={styles.title}>{step.title}</span>
                    {/* Not rendered in the flex column; keeps the title and status apart in the button's name. */}
                    {' '}
                    <span className={[styles.status, styles[step.tone]].join(' ')}>{step.status}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
    </div>
  );
}

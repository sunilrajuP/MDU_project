import { useState } from 'react';
import { Callout } from '@/components/ui/Callout';
import { StatusChip } from '@/components/ui/StatusChip';
import { DEFAULT_FLOORS, UNIT_ITEMS } from '../../config/internalConfig';
import type { InternalData, ItemState } from '../../model/types';
import { emptyItem } from '../../questions/questionLogic';
import { QuestionCard } from '../../questions/QuestionCard';
import { FloorTabs } from './FloorTabs';
import styles from './InternalPreview.module.scss';

const exampleData: InternalData = {
  floors: DEFAULT_FLOORS,
  building: {},
  buildingConfirmed: false,
  byFloor: {},
  siteNotes: '',
};

/** Design preview only: the backend does not yet provide floor or unit records. */
export function InternalPreview({ jobRef }: Readonly<{ jobRef: string }>) {
  const [floor, setFloor] = useState(DEFAULT_FLOORS[0].code);
  const label = `${floor}-01`;
  const examples: Record<string, ItemState> = {
    'unit.identifier': { values: { identifier: `${label} · Example floor` }, media: [], confirmed: true },
    'unit.gpo': { values: { distance: '2.4' }, media: [], confirmed: false },
    'unit.existingIcd': { values: { present: 'No' }, media: [], confirmed: true },
  };

  return (
    <div className={styles.preview}>
      <Callout tone="info">Example layout only. Floors, units and answers shown here are not survey data and are not saved.</Callout>
      <FloorTabs data={exampleData} selected={floor} onSelect={setFloor} onConfigure={() => {}} configureDisabled />
      <div className={styles.heading}>
        <h3>{floor} · 1 example unit</h3>
        <span>Example only</span>
      </div>
      <section id="floor-panel" role="tabpanel" aria-labelledby={`floor-tab-${floor}`} className={styles.unit}>
        <div className={styles.unitHeading}>
          <div>
            <h4>Unit {label}</h4>
            <p>{floor} · Example only · Not saved</p>
          </div>
          <StatusChip tone="brand">Example</StatusChip>
        </div>
        <Callout tone="warning">Unit evidence is independent. This is a read-only example, not a survey record.</Callout>
        {UNIT_ITEMS.map((def) => (
          <QuestionCard
            key={def.code}
            def={def}
            state={examples[def.code] ?? emptyItem()}
            onChange={() => {}}
            variant="checklist"
            jobRef={jobRef}
            subject={label}
            floorCode={floor}
            context={{ sectionKey: 'internal', floorCode: floor, tag: `Example · ${def.code}` }}
            disabled
            initiallyExpanded
          />
        ))}
      </section>
    </div>
  );
}

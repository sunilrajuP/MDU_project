import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { floorGroup, floorStateOf, orderFloors } from '../../logic/internal';
import type { FloorDef, InternalData } from '../../model/types';
import styles from './ConfigureFloorsDialog.module.scss';

interface ConfigureFloorsDialogProps {
  data: InternalData;
  onClose: () => void;
  onSave: (floors: FloorDef[]) => void;
  allowEmpty?: boolean;
}

type FloorGroup = 'ground' | 'basement' | 'level';

const groups: { key: FloorGroup; label: string }[] = [
  { key: 'ground', label: 'Ground floor' },
  { key: 'basement', label: 'Basements' },
  { key: 'level', label: 'Levels' },
];

export function ConfigureFloorsDialog({ data, onClose, onSave, allowEmpty = false }: Readonly<ConfigureFloorsDialogProps>) {
  const [floors, setFloors] = useState<FloorDef[]>(() => data.floors.length
    ? data.floors.map((floor) => ({ ...floor }))
    : [{ code: 'GF', name: 'Ground floor', kind: 'above' }]);
  const [confirmRemoval, setConfirmRemoval] = useState<string[] | null>(null);

  function increment(group: FloorGroup) {
    setFloors((current) => {
      if (group === 'ground' && current.some((floor) => floor.code === 'GF')) return current;
      const prefix = group === 'basement' ? 'B' : 'L';
      let number = 1;
      while (current.some((floor) => floor.code === `${prefix}${number}`)) number += 1;
      const code = group === 'ground' ? 'GF' : `${prefix}${number}`;
      const existing = data.floors.find((floor) => floor.code === code);
      const floor: FloorDef = existing ?? {
        code,
        name: group === 'ground' ? 'Ground floor' : `${group === 'basement' ? 'Basement' : 'Level'} ${number}`,
        kind: group === 'basement' ? 'basement' : 'above',
      };
      return [...current, floor];
    });
  }

  function decrement(group: FloorGroup) {
    setFloors((current) => {
      if (!allowEmpty && current.length <= 1) return current;
      const matching = current.filter((floor) => floorGroup(floor.code) === group);
      const removed = matching.reduce<FloorDef | undefined>((highest, floor) =>
        !highest || Number(floor.code.slice(1)) > Number(highest.code.slice(1)) ? floor : highest, undefined);
      return removed ? current.filter((floor) => floor.code !== removed.code) : current;
    });
  }

  function save() {
    const kept = new Set(floors.map((floor) => floor.code));
    const removedWithData = data.floors
      .filter((floor) => !kept.has(floor.code))
      .filter((floor) => {
        const state = floorStateOf(data, floor.code);
        return state.units.length > 0 || Object.keys(state.checklist).length > 0 || Object.keys(state.basement).length > 0;
      })
      .map((floor) => floor.code);
    if (removedWithData.length > 0) {
      setConfirmRemoval(removedWithData);
      return;
    }
    onSave(orderFloors(floors));
  }

  return (
    <>
      <Modal
        size="lg"
        title="Configure floors"
        subtitle="Choose the number of ground floors, basements and levels."
        onClose={onClose}
        footer={
          <div className={styles.actions}>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="button" onClick={save} disabled={floors.length === 0 && (!allowEmpty || data.floors.length === 0)}>
              Save floors
            </Button>
          </div>
        }
      >
        <div className={styles.groups}>
          {groups.map(({ key, label }) => {
            const count = floors.filter((floor) => floorGroup(floor.code) === key).length;
            return (
              <section key={key} className={styles.group} aria-label={label}>
                <h3 className={styles.title}>{label}</h3>
                <div className={styles.counter}>
                  <button type="button" className={styles.counterButton} aria-label={`Decrease ${label}`}
                    disabled={count === 0 || (!allowEmpty && floors.length === 1)} onClick={() => decrement(key)}>
                    <Minus size={18} aria-hidden="true" />
                  </button>
                  <output className={styles.count} aria-label={`${label} count`} aria-live="polite">{count}</output>
                  <button type="button" className={styles.counterButton} aria-label={`Increase ${label}`}
                    disabled={key === 'ground' && count === 1} onClick={() => increment(key)}>
                    <Plus size={18} aria-hidden="true" />
                  </button>
                </div>
              </section>
            );
          })}
        </div>
        {floors.some((floor) => !floorGroup(floor.code)) && (
          <p className={styles.example}>Previously configured floors with other codes are retained.</p>
        )}
      </Modal>

      {confirmRemoval && (
        <ConfirmDialog
          title="Remove floors with data?"
          message={`${confirmRemoval.join(', ')} ${confirmRemoval.length === 1 ? 'has' : 'have'} entered data. It is archived, not deleted, and comes back if you add the same floor code again.`}
          confirmLabel="Remove floors"
          destructive
          onCancel={() => setConfirmRemoval(null)}
          onConfirm={() => onSave(orderFloors(floors))}
        />
      )}
    </>
  );
}

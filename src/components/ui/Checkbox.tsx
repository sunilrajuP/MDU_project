import { useEffect, useRef, type InputHTMLAttributes } from 'react';
import { Check } from 'lucide-react';
import styles from './Checkbox.module.scss';

interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /** Shows the "some selected" bar (e.g. a select-all box when only part of the list is selected). */
  indeterminate?: boolean;
  /**
   * Renders a radio input that looks like a checkbox, for lists where exactly one entry can be picked.
   * Give every box in the list the same `name`.
   */
  single?: boolean;
}

/** 18px square checkbox (Figma "Checkbox"). Wrap it in a <label>, or give it an aria-label. */
export function Checkbox({ indeterminate = false, single = false, className, ...rest }: Readonly<CheckboxProps>) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // `indeterminate` exists only as a DOM property.
    if (inputRef.current && !single) inputRef.current.indeterminate = indeterminate;
  }, [indeterminate, single]);

  return (
    <span className={[styles.box, className].filter(Boolean).join(' ')}>
      <input ref={inputRef} type={single ? 'radio' : 'checkbox'} className={styles.input} {...rest} />
      <Check className={styles.check} size={14} strokeWidth={3} aria-hidden="true" />
      <span className={styles.bar} aria-hidden="true" />
    </span>
  );
}

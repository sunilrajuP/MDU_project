import type { InputHTMLAttributes, ReactNode } from 'react';
import styles from './Input.module.scss';

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hideLabel?: boolean;
  hint?: string;
  error?: string;
  errorId?: string;
  /** Small, fainter note after the label (e.g. "from manager"). */
  tag?: string;
  labelSuffix?: ReactNode;
}

export function Input({ label, hideLabel = false, hint, error, errorId, tag, labelSuffix, id, ...rest }: InputProps) {
  const inputId = id ?? label.toLowerCase().replace(/\s+/g, '-');
  return (
    <div className={styles.field}>
      {!hideLabel && <label htmlFor={inputId} className={styles.label}>
        {label}
        {tag && <span className={styles.tag}> · {tag}</span>}
        {labelSuffix}
      </label>}
      <input id={inputId} className={styles.input} aria-label={hideLabel ? label : undefined} {...rest} />
      {hint && !error && <span className={styles.hint}>{hint}</span>}
      {error && (
        <span id={errorId} className={styles.error} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

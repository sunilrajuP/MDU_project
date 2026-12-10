import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Clock } from 'lucide-react';
import field from './FormField.module.scss';
import dateStyles from './DatePicker.module.scss';
import styles from './TimePicker.module.scss';

interface TimePickerProps {
  id: string;
  label: string;
  /** 24-hour `HH:mm`, or '' when empty. */
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
}

const HOURS = Array.from({ length: 12 }, (_, index) => index + 1);
const MINUTES = Array.from({ length: 12 }, (_, index) => index * 5);
const PERIODS = ['AM', 'PM'] as const;
type Period = (typeof PERIODS)[number];

interface Parts { hour: number; minute: number; period: Period }

function parseTime(value: string): Parts | undefined {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return undefined;
  const hours = Number(match[1]);
  const minute = Number(match[2]);
  if (hours > 23 || minute > 59) return undefined;
  return { hour: hours % 12 || 12, minute, period: hours >= 12 ? 'PM' : 'AM' };
}

function toValue({ hour, minute, period }: Parts): string {
  const hours = (hour % 12) + (period === 'PM' ? 12 : 0);
  return `${String(hours).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function display(parts: Parts): string {
  return `${parts.hour}:${String(parts.minute).padStart(2, '0')} ${parts.period}`;
}

/** Design-system time field: a read-only input that opens an hour / minute / AM-PM popover (same look as DatePicker). */
export function TimePicker({ id, label, value, onChange, required = false, disabled = false, placeholder = 'Select time' }: TimePickerProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const parts = parseTime(value);
  const current: Parts = parts ?? { hour: 12, minute: 0, period: 'AM' };
  const dialogId = `${id}-time`;

  useEffect(() => {
    const handleOutsidePointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handleOutsidePointer);
    return () => document.removeEventListener('mousedown', handleOutsidePointer);
  }, []);

  const set = (patch: Partial<Parts>) => onChange(toValue({ ...current, ...patch }));

  function setNow() {
    const now = new Date();
    onChange(toValue({
      hour: now.getHours() % 12 || 12,
      minute: now.getMinutes(),
      period: now.getHours() >= 12 ? 'PM' : 'AM',
    }));
    setOpen(false);
    inputRef.current?.focus();
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' || event.key === 'ArrowDown' || event.key === ' ') {
      event.preventDefault();
      if (!open) setOpen(true);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
    }
  }

  const option = (selected: boolean, text: string, onPick: () => void, ariaLabel: string) => (
    <button
      key={text}
      type="button"
      className={`${styles.option} ${selected ? styles.selected : ''}`}
      aria-pressed={selected}
      aria-label={ariaLabel}
      onClick={onPick}
    >
      {text}
    </button>
  );

  return (
    <div className={`${field.wrap} ${dateStyles.root}`} ref={rootRef}>
      <input
        ref={inputRef}
        id={id}
        type="text"
        className={`${field.control} ${dateStyles.input}`}
        value={parts ? display(parts) : ''}
        placeholder={placeholder}
        readOnly
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={dialogId}
        aria-required={required}
        disabled={disabled}
        onClick={() => setOpen((isOpen) => !isOpen)}
        onKeyDown={handleInputKeyDown}
      />
      <span className={field.icon} aria-hidden="true"><Clock size={18} /></span>
      {open && (
        <section
          id={dialogId}
          className={`${dateStyles.calendar} ${styles.popover}`}
          role="dialog"
          aria-label={`Choose ${label.toLowerCase()}`}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setOpen(false);
              inputRef.current?.focus();
            }
          }}
        >
          <div className={styles.columns}>
            <div className={styles.column} role="group" aria-label="Hour">
              {HOURS.map((hour) => option(parts?.hour === hour, String(hour), () => set({ hour }), `${hour} o'clock`))}
            </div>
            <div className={styles.column} role="group" aria-label="Minute">
              {MINUTES.map((minute) => option(parts?.minute === minute, String(minute).padStart(2, '0'), () => set({ minute }), `${minute} minutes`))}
            </div>
            <div className={styles.column} role="group" aria-label="AM or PM">
              {PERIODS.map((period) => option(parts?.period === period, period, () => set({ period }), period))}
            </div>
          </div>
          <div className={dateStyles.footer}>
            <button type="button" className={dateStyles.action} onClick={() => { onChange(''); setOpen(false); inputRef.current?.focus(); }}>
              Clear
            </button>
            <button type="button" className={dateStyles.action} onClick={setNow}>Now</button>
            <button type="button" className={dateStyles.action} onClick={() => { setOpen(false); inputRef.current?.focus(); }}>
              Done
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

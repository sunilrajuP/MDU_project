import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Plus } from 'lucide-react';
import selectStyles from './Select.module.scss';
import styles from './CountSelect.module.scss';

interface CountSelectProps {
  id: string;
  label: string;
  /** Keeps the label for assistive technology only (when the prompt is already shown above). */
  hideLabel?: boolean;
  /** Shown after the label text, e.g. a required asterisk. */
  labelSuffix?: ReactNode;
  /** A whole number as text, or '' when unanswered. */
  value: string;
  onChange: (value: string) => void;
  /** Highest number in the list; anything else is typed after choosing Other. */
  max?: number;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  error?: string;
  errorId?: string;
}

interface PanelPosition {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

const PANEL_GAP = 6;
const PANEL_MAX_HEIGHT = 360;
const VIEWPORT_MARGIN = 12;
const MAX_DIGITS = 4;
const OTHER_LABEL = 'Other (please specify)';
// Rendered unseen for one layout pass so the panel can be measured before it is placed.
const UNPLACED: CSSProperties = { visibility: 'hidden', top: 0, left: 0 };

/** Keeps a typed count to a whole number: other characters and leading zeros are dropped. */
const wholeNumber = (raw: string) => {
  const digits = raw.replace(/\D/g, '').slice(0, MAX_DIGITS);
  return digits === '' ? '' : String(Number(digits));
};

/**
 * Dropdown for a count: 1 to `max` picked from the list, or any other whole number typed into the field that
 * opens under "Other (please specify)". Looks and behaves like `Select`: the list is portalled so scroll areas
 * and dialogs never clip it, flips up when there is no room below, and works from the keyboard.
 */
export function CountSelect({
  id,
  label,
  hideLabel = false,
  labelSuffix,
  value,
  onChange,
  max = 5,
  placeholder = 'Select number',
  required,
  disabled,
  error,
  errorId,
}: Readonly<CountSelectProps>) {
  const numbers = Array.from({ length: max }, (_, index) => String(index + 1));
  const otherIndex = numbers.length;
  const labelId = `${id}-label`;
  const listId = `${id}-list`;
  const optionId = (index: number) => `${id}-opt-${index}`;

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const otherInputRef = useRef<HTMLInputElement>(null);
  const focusOtherInput = useRef(false);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<PanelPosition | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  // Stays on while a number is typed, so the "3" of "30" doesn't switch back to the listed 3.
  const [otherChosen, setOtherChosen] = useState(false);

  const otherMode = otherChosen || (value !== '' && !numbers.includes(value));
  const selectedIndex = otherMode ? otherIndex : numbers.indexOf(value);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }, []);

  function openPanel(index = Math.max(selectedIndex, 0)) {
    if (disabled) return;
    setActiveIndex(index);
    setOpen(true);
  }

  function choose(index: number) {
    if (index === otherIndex) {
      // A listed number is replaced by what gets typed; a number typed earlier stays, ready to edit.
      if (!otherMode && value !== '') onChange('');
      setOtherChosen(true);
      setActiveIndex(index);
      if (otherInputRef.current) otherInputRef.current.focus();
      else focusOtherInput.current = true;
      return;
    }
    setOtherChosen(false);
    if (numbers[index] !== value) onChange(numbers[index]);
    close(true);
  }

  // Place the panel under the trigger, or above it when there is more room there.
  const place = useCallback(() => {
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;
    const rect = trigger.getBoundingClientRect();
    const needed = Math.min(PANEL_MAX_HEIGHT, panel.scrollHeight);
    const below = window.innerHeight - rect.bottom - VIEWPORT_MARGIN - PANEL_GAP;
    const above = rect.top - VIEWPORT_MARGIN - PANEL_GAP;
    const flip = below < needed && above > below;
    const width = Math.max(rect.width, 200);
    const left = Math.min(Math.max(VIEWPORT_MARGIN, rect.left), Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN));
    setPosition(flip
      ? { left, width, bottom: window.innerHeight - rect.top + PANEL_GAP, maxHeight: Math.min(PANEL_MAX_HEIGHT, above) }
      : { left, width, top: rect.bottom + PANEL_GAP, maxHeight: Math.min(PANEL_MAX_HEIGHT, below) });
  }, []);

  // Re-place when the panel opens and when the Other field appears and makes it taller.
  useLayoutEffect(() => {
    if (open) place();
  }, [open, otherMode, place]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const node = event.target as Node;
      if (triggerRef.current?.contains(node) || panelRef.current?.contains(node)) return;
      close(false);
    };
    const onScroll = (event: Event) => {
      if (panelRef.current?.contains(event.target as Node)) return;
      place();
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, close, place]);

  // Choosing Other moves the cursor into its field once that field has rendered.
  useEffect(() => {
    if (focusOtherInput.current && otherInputRef.current) {
      focusOtherInput.current = false;
      otherInputRef.current.focus();
    }
  });

  // Keep the highlighted option in view while using the keyboard.
  useEffect(() => {
    if (open) document.getElementById(`${id}-opt-${activeIndex}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, activeIndex, id, position]);

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    const highlight = (index: number) => {
      event.preventDefault();
      const next = Math.min(Math.max(index, 0), otherIndex);
      if (open) setActiveIndex(next);
      else openPanel(next);
    };
    switch (event.key) {
      case 'ArrowDown': return highlight(open ? activeIndex + 1 : Math.max(selectedIndex, 0));
      case 'ArrowUp': return highlight(open ? activeIndex - 1 : Math.max(selectedIndex, 0));
      case 'Home': return highlight(0);
      case 'End': return highlight(otherIndex);
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (open) choose(activeIndex);
        else openPanel();
        return;
      case 'Escape':
        if (open) {
          event.preventDefault();
          event.stopPropagation(); // don't also close a dialog the field sits in
          close(true);
        }
        return;
      case 'Tab':
        if (open) close(false);
        return;
      default: {
        // Typing a listed number or "o" (Other) jumps to it.
        const key = event.key.toLowerCase();
        const index = key === 'o' ? otherIndex : numbers.indexOf(key);
        if (index >= 0 && !event.ctrlKey && !event.metaKey && !event.altKey) highlight(index);
      }
    }
  }

  function onOtherKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case 'Enter':
        event.preventDefault();
        close(true);
        return;
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      case 'Tab':
        // The panel sits at the end of the page, so carry on from the dropdown: Shift+Tab lands on it, and
        // Tab lets the browser move on from it to the next field.
        close(false);
        triggerRef.current?.focus();
        if (event.shiftKey) event.preventDefault();
    }
  }

  const shown = value !== '' ? value : otherMode ? OTHER_LABEL : placeholder;

  return (
    <div className={selectStyles.field}>
      <label id={labelId} htmlFor={id} className={hideLabel ? selectStyles.srOnly : selectStyles.label}>
        {label}
        {labelSuffix}
      </label>
      <div className={selectStyles.wrap}>
        <button
          ref={triggerRef}
          id={id}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-labelledby={labelId}
          aria-activedescendant={open ? optionId(activeIndex) : undefined}
          aria-invalid={error ? true : undefined}
          aria-required={required || undefined}
          aria-describedby={error ? errorId : undefined}
          disabled={disabled}
          className={[selectStyles.select, error ? selectStyles.invalid : '', open ? selectStyles.open : ''].filter(Boolean).join(' ')}
          onClick={() => (open ? close(false) : openPanel())}
          onKeyDown={onTriggerKeyDown}
        >
          <span className={[selectStyles.value, value === '' ? styles.placeholder : ''].filter(Boolean).join(' ')}>{shown}</span>
        </button>
        <ChevronDown className={[selectStyles.chevron, open ? selectStyles.chevronOpen : ''].filter(Boolean).join(' ')} size={18} aria-hidden="true" />
      </div>
      {open && createPortal(
        <div
          ref={panelRef}
          className={[selectStyles.menu, position?.bottom !== undefined ? selectStyles.menuUp : ''].filter(Boolean).join(' ')}
          style={position ?? UNPLACED}
        >
          <ul id={listId} role="listbox" aria-labelledby={labelId} className={styles.list}>
            {[...numbers, OTHER_LABEL].map((text, index) => {
              const isOther = index === otherIndex;
              const selected = index === selectedIndex;
              return (
                <li
                  key={text}
                  id={optionId(index)}
                  role="option"
                  aria-selected={selected}
                  className={[
                    selectStyles.option,
                    isOther ? styles.otherOption : '',
                    index === activeIndex ? selectStyles.active : '',
                    selected ? selectStyles.selected : '',
                  ].filter(Boolean).join(' ')}
                  onPointerEnter={() => setActiveIndex(index)}
                  onClick={() => choose(index)}
                >
                  {isOther && <Plus className={styles.plus} size={18} aria-hidden="true" />}
                  <span className={selectStyles.optionLabel}>{text}</span>
                  {selected && <Check className={styles.check} size={16} aria-hidden="true" />}
                </li>
              );
            })}
          </ul>
          {otherMode && (
            <div className={styles.otherField}>
              <input
                ref={otherInputRef}
                className={styles.otherInput}
                aria-label={`${label} (other number)`}
                placeholder="Enter number…"
                inputMode="numeric"
                autoComplete="off"
                value={value}
                disabled={disabled}
                onChange={(event) => onChange(wholeNumber(event.target.value))}
                onKeyDown={onOtherKeyDown}
              />
            </div>
          )}
        </div>,
        document.body,
      )}
      {error && (
        <span id={errorId} className={selectStyles.error} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

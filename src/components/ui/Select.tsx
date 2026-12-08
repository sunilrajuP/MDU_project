import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type SelectHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import styles from './Select.module.scss';

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'children'> {
  label: string;
  options: SelectOption[];
  /** `filter` is the compact bold list filter (label is announced but not shown). */
  variant?: 'field' | 'filter';
  error?: string;
}

interface MenuPosition {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

const MENU_GAP = 6;
const MENU_MAX_HEIGHT = 280;
const VIEWPORT_MARGIN = 12;

/**
 * Custom listbox dropdown. Keeps the native <select> API (`value`, `onChange` with `event.target.value`,
 * `options`, `disabled`, `name`) so callers are unchanged. The menu is portalled and positioned from the
 * trigger so dialogs/scroll containers never clip it, and it flips upward when there is no room below.
 */
export function Select({ label, options, variant = 'field', error, id, className, value, onChange, disabled, name, required }: Readonly<SelectProps>) {
  const generatedId = useId();
  const triggerId = id ?? generatedId;
  const listId = `${triggerId}-list`;
  const isFilter = variant === 'filter';

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const typeahead = useRef({ text: '', timer: 0 });
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const selectedIndex = options.findIndex((option) => option.value === String(value ?? ''));
  const selected = options[selectedIndex];

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }, []);

  const openMenu = () => {
    if (disabled) return;
    setActiveIndex(Math.max(selectedIndex, 0));
    setOpen(true);
  };

  const choose = (index: number) => {
    const option = options[index];
    if (!option) return;
    if (option.value !== String(value ?? '')) {
      // Callers only read `event.target.value`; mirror the native event shape.
      const target = { value: option.value, name: name ?? '' };
      onChange?.({ target, currentTarget: target } as unknown as ChangeEvent<HTMLSelectElement>);
    }
    close(true);
  };

  // Position the menu relative to the trigger; flip up when the space below is too small.
  const place = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - VIEWPORT_MARGIN - MENU_GAP;
    const above = rect.top - VIEWPORT_MARGIN - MENU_GAP;
    const flip = below < Math.min(MENU_MAX_HEIGHT, options.length * 44) && above > below;
    const width = Math.max(rect.width, 160);
    const left = Math.min(Math.max(VIEWPORT_MARGIN, rect.left), Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN));
    setPosition(flip
      ? { left, width, bottom: window.innerHeight - rect.top + MENU_GAP, maxHeight: Math.min(MENU_MAX_HEIGHT, above) }
      : { left, width, top: rect.bottom + MENU_GAP, maxHeight: Math.min(MENU_MAX_HEIGHT, below) });
  }, [options.length]);

  useLayoutEffect(() => {
    if (!open) return;
    place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const node = event.target as Node;
      if (triggerRef.current?.contains(node) || menuRef.current?.contains(node)) return;
      close(false);
    };
    const onScroll = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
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

  // Keep the highlighted option in view while using the keyboard.
  useEffect(() => {
    if (!open) return;
    menuRef.current?.children[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, position]);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    const last = options.length - 1;
    const move = (next: number) => {
      event.preventDefault();
      if (!open) {
        setActiveIndex(Math.min(Math.max(next, 0), last));
        setOpen(true);
      } else {
        setActiveIndex(Math.min(Math.max(next, 0), last));
      }
    };
    switch (event.key) {
      case 'ArrowDown': return move(open ? activeIndex + 1 : selectedIndex + 1);
      case 'ArrowUp': return move(open ? activeIndex - 1 : selectedIndex - 1);
      case 'Home': return move(0);
      case 'End': return move(last);
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (open) choose(activeIndex);
        else openMenu();
        return;
      case 'Escape':
        if (open) {
          event.preventDefault();
          event.stopPropagation(); // don't also close a parent dialog
          close(true);
        }
        return;
      case 'Tab':
        if (open) close(false);
        return;
      default:
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          const state = typeahead.current;
          window.clearTimeout(state.timer);
          state.text += event.key.toLowerCase();
          state.timer = window.setTimeout(() => { state.text = ''; }, 600);
          const match = options.findIndex((option) => option.label.toLowerCase().startsWith(state.text));
          if (match >= 0) move(match);
        }
    }
  }

  useEffect(() => {
    const state = typeahead.current;
    return () => window.clearTimeout(state.timer);
  }, []);

  return (
    <div className={[styles.field, isFilter ? styles.filterField : '', className].filter(Boolean).join(' ')}>
      <label id={`${triggerId}-label`} htmlFor={triggerId} className={isFilter ? styles.srOnly : styles.label}>
        {label}
      </label>
      <div className={styles.wrap}>
        <button
          ref={triggerRef}
          id={triggerId}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-labelledby={`${triggerId}-label`}
          aria-activedescendant={open ? `${triggerId}-opt-${activeIndex}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-required={required || undefined}
          disabled={disabled}
          className={[styles.select, isFilter ? styles.filter : '', error ? styles.invalid : '', open ? styles.open : ''].filter(Boolean).join(' ')}
          onClick={() => (open ? close(false) : openMenu())}
          onKeyDown={onKeyDown}
        >
          <span className={styles.value}>{selected?.label ?? ''}</span>
        </button>
        <ChevronDown className={[styles.chevron, open ? styles.chevronOpen : ''].filter(Boolean).join(' ')} size={18} aria-hidden="true" />
      </div>
      {open && position && createPortal(
        <ul
          ref={menuRef}
          id={listId}
          role="listbox"
          aria-labelledby={`${triggerId}-label`}
          className={[styles.menu, position.bottom !== undefined ? styles.menuUp : ''].filter(Boolean).join(' ')}
          style={position}
        >
          {options.map((option, index) => (
            <li
              key={option.value}
              id={`${triggerId}-opt-${index}`}
              role="option"
              aria-selected={index === selectedIndex}
              className={[styles.option, index === activeIndex ? styles.active : '', index === selectedIndex ? styles.selected : ''].filter(Boolean).join(' ')}
              onPointerEnter={() => setActiveIndex(index)}
              onClick={() => choose(index)}
            >
              <span className={styles.optionLabel}>{option.label}</span>
              {index === selectedIndex && <Check size={16} aria-hidden="true" />}
            </li>
          ))}
        </ul>,
        document.body,
      )}
      {error && (
        <span className={styles.error} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

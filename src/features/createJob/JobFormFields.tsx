import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { DatePicker } from '@/components/ui/DatePicker';
import { AddressAutocomplete } from '@/components/ui/AddressAutocomplete';
import field from '@/components/ui/FormField.module.scss';
import type { JobFormController } from './useJobForm';
import styles from './CreateJobPage.module.scss';

interface AssigneeOption {
  value: string;
  label: string;
}

interface AssigneeDropdownProps {
  value: string;
  options: AssigneeOption[];
  disabled: boolean;
  emptyLabel: string;
  onChange: (value: string) => void;
}

function AssigneeDropdown({ value, options, disabled, emptyLabel, onChange }: AssigneeDropdownProps) {
  const id = useId();
  const listId = `${id}-list`;
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selectedOption = options[selectedIndex];

  useEffect(() => {
    const handleOutsidePointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handleOutsidePointer);
    return () => document.removeEventListener('mousedown', handleOutsidePointer);
  }, []);

  function showOptions(index = selectedIndex >= 0 ? selectedIndex : 0) {
    setActiveIndex(index);
    setOpen(true);
  }

  function choose(option: AssigneeOption) {
    onChange(option.value);
    setOpen(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
      return;
    }

    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      if (!open) {
        showOptions(direction > 0 ? (selectedIndex >= 0 ? selectedIndex : 0) : (selectedIndex >= 0 ? selectedIndex : options.length - 1));
      } else if (options.length > 0) {
        setActiveIndex((index) => (index + direction + options.length) % options.length);
      }
      return;
    }

    if (event.key === 'Home' || event.key === 'End') {
      if (open && options.length > 0) {
        event.preventDefault();
        setActiveIndex(event.key === 'Home' ? 0 : options.length - 1);
      }
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!open) {
        showOptions();
      } else if (activeIndex >= 0 && activeIndex < options.length) {
        choose(options[activeIndex]);
      }
    }
  }

  return (
    <div className={field.wrap} ref={rootRef}>
      <button
        id="assignee"
        type="button"
        role="combobox"
        className={`${field.control} ${styles.dropdownTrigger} ${value === '' ? styles.placeholderSelect : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && activeIndex >= 0 && activeIndex < options.length
          ? `${id}-option-${activeIndex}`
          : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : showOptions())}
        onKeyDown={handleKeyDown}
      >
        <span className={styles.dropdownValue}>{selectedOption?.label ?? emptyLabel}</span>
      </button>
      <span className={field.icon} aria-hidden>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </span>
      {open && (
        <ul id={listId} role="listbox" className={styles.dropdownList}>
          {options.map((option, index) => (
            <li
              key={option.value}
              id={`${id}-option-${index}`}
              role="option"
              aria-selected={option.value === value}
              className={`${styles.dropdownOption} ${index === activeIndex ? styles.dropdownOptionActive : ''}`}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => choose(option)}
            >
              {option.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The Create / Edit Job fields and the inline save error. Place inside the `<form>` that submits `form`. */
export function JobFormFields({ form }: Readonly<{ form: JobFormController }>) {
  return (
    <>
      <fieldset className={styles.fields} disabled={form.submitting}>
        <div className={field.field}>
          <label className={field.label} htmlFor="siteName">
            Site/Job Name<span className={styles.requiredMark} aria-hidden="true">*</span>
          </label>
          <input
            id="siteName"
            className={field.control}
            placeholder="Enter site/job name"
            value={form.siteName}
            onChange={(e) => form.changeSiteName(e.target.value)}
            aria-invalid={form.siteNameError ? true : undefined}
            aria-describedby={form.siteNameError ? form.siteNameErrorId : undefined}
            required
          />
          {form.siteNameError && (
            <p id={form.siteNameErrorId} className={styles.error} role="alert">{form.siteNameError}</p>
          )}
        </div>

        <AddressAutocomplete
          label="Site Address"
          value={form.address}
          selected={form.addressSelected}
          placeholder="Enter site address"
          required
          onChange={form.changeAddress}
          onSelect={form.selectAddress}
        />
        <div className={field.field}>
          <label className={field.label} htmlFor="scheduledDate">
            Scheduled Date<span className={styles.requiredMark} aria-hidden="true">*</span>
          </label>
          <DatePicker
            id="scheduledDate"
            label="Scheduled Date"
            value={form.scheduledDate}
            onChange={form.setScheduledDate}
            required
          />
        </div>

        <div className={field.field}>
          <label className={field.label} htmlFor="assignee">
            {form.assigneeLabel}
          </label>
          <AssigneeDropdown
            value={form.assignee}
            options={form.assigneeOptions}
            disabled={form.assigneeDisabled}
            emptyLabel={form.assigneeEmptyLabel}
            onChange={form.setAssignee}
          />
        </div>
        <div className={field.field}>
          <label className={field.label} htmlFor="notes">Comments</label>
          <textarea
            id="notes"
            className={`${field.control} ${field.textarea}`}
            placeholder="Enter comments"
            value={form.notes}
            onChange={(e) => form.setNotes(e.target.value)}
          />
        </div>
      </fieldset>

      {form.error && (
        <p className={styles.error} role={form.announcesErrors ? undefined : 'alert'}>
          {form.error}
        </p>
      )}
    </>
  );
}

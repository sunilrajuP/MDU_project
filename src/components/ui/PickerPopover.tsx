import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import styles from './DatePicker.module.scss';

interface PickerPopoverProps {
  id: string;
  label: string;
  anchorRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  className?: string;
  /** Shrinks to fit under the field, down to this height, before it opens upwards over the content above. */
  minHeightBelow?: number;
  children: ReactNode;
}

export function PickerPopover({ id, label, anchorRef, onClose, className = '', minHeightBelow, children }: PickerPopoverProps) {
  const popoverRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const popover = popoverRef.current;
    const anchor = anchorRef.current;
    if (!popover || !anchor) return;

    function place() {
      if (!popover || !anchor) return;
      const style = getComputedStyle(popover);
      const margin = Number.parseFloat(style.getPropertyValue('--picker-viewport-margin'));
      const gap = Number.parseFloat(style.getPropertyValue('--picker-gap'));
      const rect = anchor.getBoundingClientRect();
      popover.style.width = `${Math.min(rect.width, window.innerWidth - margin * 2)}px`;
      popover.style.maxHeight = '';
      const box = popover.getBoundingClientRect();
      let height = box.height;
      const below = window.innerHeight - rect.bottom - margin - gap;
      const above = rect.top - margin - gap;
      if (minHeightBelow && below < height && below >= minHeightBelow) {
        popover.style.maxHeight = `${below}px`;
        height = below;
      }
      const top = below < height && above > below ? rect.top - height - gap : rect.bottom + gap;
      popover.style.left = `${Math.max(margin, Math.min(rect.left, window.innerWidth - box.width - margin))}px`;
      popover.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - height - margin))}px`;
    }

    function handleOutsidePointer(event: MouseEvent) {
      const node = event.target;
      if (node instanceof Node && !anchor?.contains(node) && !popover?.contains(node)) onClose();
    }

    function handleScroll(event: Event) {
      if (!(event.target instanceof Node) || !popover?.contains(event.target)) place();
    }

    place();
    document.addEventListener('mousedown', handleOutsidePointer);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handleOutsidePointer);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [anchorRef, onClose, minHeightBelow]);

  return createPortal(
    <section
      ref={popoverRef}
      id={id}
      className={`${styles.calendar} ${className}`}
      role="dialog"
      aria-label={`Choose ${label.toLowerCase()}`}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault(); // handled here: don't also close a dialog or panel the picker sits in
          event.stopPropagation();
          onClose();
          anchorRef.current?.querySelector('input')?.focus();
        }
      }}
    >
      {children}
    </section>,
    document.body,
  );
}

import { useEffect, useId, useRef, type KeyboardEvent, type PropsWithChildren, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { FOCUSABLE, lockBodyScroll, trapTabKey, unlockBodyScroll } from './dialogBehavior';
import styles from './Modal.module.scss';

interface ModalProps {
  title: string;
  subtitle?: string;
  /** Right-aligned header slot (e.g. a "Draft markup" chip). */
  headerAction?: ReactNode;
  /** Sticky footer (primary / secondary actions). */
  footer?: ReactNode;
  onClose: () => void;
  /** Accessible label for the close button. */
  closeLabel?: string;
  /** Removes body padding so a multi-step child can own its own layout and sticky footer. */
  flush?: boolean;
  /**
   * `sm` is a compact confirmation card, centred on every screen size.
   * `xs` is a narrower picker panel (e.g. filters): smaller title, one surface colour, no rules under the header or above the footer.
   * `full` is an overlay page that covers the whole screen on every size (e.g. the survey preview).
   */
  size?: 'lg' | 'sm' | 'xs' | 'full';
}

/**
 * Large dialog used by the capture flow. Full-screen on mobile, centred on tablet/desktop.
 * Traps focus, closes on Escape, restores focus to the opener on unmount.
 */
export function Modal({
  title,
  subtitle,
  headerAction,
  footer,
  onClose,
  closeLabel = 'Close',
  flush = false,
  size = 'lg',
  children,
}: Readonly<PropsWithChildren<ModalProps>>) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    lockBodyScroll();
    panelRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    return () => {
      unlockBodyScroll();
      opener?.focus?.();
    };
  }, []);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    trapTabKey(event, panelRef.current);
  }

  return createPortal(
    <div className={[styles.scrim, size === 'full' ? styles.scrimFull : size === 'lg' ? '' : styles.scrimSm].filter(Boolean).join(' ')}>
      <div
        ref={panelRef}
        className={[styles.panel, size === 'full' ? styles.panelFull : size === 'lg' ? '' : styles.panelSm, size === 'xs' ? styles.panelXs : '']
          .filter(Boolean)
          .join(' ')}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={handleKeyDown}
      >
        <header className={styles.header}>
          
          <div className={styles.headerText}>
            <h2 id={titleId} className={styles.title}>
              {title}
            </h2>
            {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
          </div>
          <button type="button" className={styles.close} onClick={onClose} aria-label={closeLabel}>
            <X size={22} aria-hidden="true" />
          </button>
          {headerAction && <div className={styles.headerAction}>{headerAction}</div>}
        </header>
        <div className={[styles.body, flush ? styles.flush : ''].filter(Boolean).join(' ')}>{children}</div>
        {footer && <footer className={styles.footer}>{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

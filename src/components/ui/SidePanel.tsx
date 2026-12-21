import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { lockBodyScroll, trapTabKey, unlockBodyScroll } from './dialogBehavior';
import styles from './SidePanel.module.scss';

interface SidePanelProps {
  title: string;
  onClose: () => void;
  /** Accessible label for the close button. */
  closeLabel?: string;
  /**
   * Identifies what the panel is showing. When it changes (e.g. switching from details to the edit form) the
   * heading takes focus, so keyboard and screen-reader users land at the top of the new content.
   */
  contentKey?: string;
  /** `SidePanelBody` and, optionally, `SidePanelFooter`. */
  children: ReactNode;
}

/**
 * Panel that slides in from the right edge over a dimmed page (Figma "Job panel"). Full-screen on mobile.
 * Modal: traps focus, closes on Escape or a backdrop click, locks page scroll and restores focus to the opener.
 */
export function SidePanel({ title, onClose, closeLabel = 'Close panel', contentKey, children }: Readonly<SidePanelProps>) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const shownKey = useRef(contentKey);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    lockBodyScroll();
    titleRef.current?.focus();
    return () => {
      unlockBodyScroll();
      opener?.focus?.();
    };
  }, []);

  useEffect(() => {
    if (shownKey.current === contentKey) return;
    shownKey.current = contentKey;
    titleRef.current?.focus();
  }, [contentKey]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // Open menus and pickers inside the panel mark Escape as handled when it closes them.
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.stopPropagation();
      onClose();
      return;
    }
    trapTabKey(event, panelRef.current);
  }

  return createPortal(
    <div className={styles.root}>
      <div className={styles.backdrop} aria-hidden="true" onClick={onClose} />
      <div
        ref={panelRef}
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={handleKeyDown}
      >
        <header className={styles.header}>
          <h2 id={titleId} ref={titleRef} className={styles.title} tabIndex={-1}>{title}</h2>
          <button type="button" className={styles.close} onClick={onClose} aria-label={closeLabel}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** Scrolling content area of a `SidePanel`. */
export function SidePanelBody({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className={styles.body}>
      <div className={styles.content}>{children}</div>
    </div>
  );
}

/** Action bar pinned to the bottom of a `SidePanel`; its children share the width equally. */
export function SidePanelFooter({ children }: Readonly<{ children: ReactNode }>) {
  return <footer className={styles.footer}>{children}</footer>;
}

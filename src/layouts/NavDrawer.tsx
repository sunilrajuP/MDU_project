import { useEffect, useRef, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { LogOut, Menu, Network, X } from 'lucide-react';
import { NAV_DRAWER_ID, NAV_MENU_BUTTON_ID } from './useNavDrawer';
import styles from './NavDrawer.module.scss';

export interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  end?: boolean;
}

interface NavMenuButtonProps {
  open: boolean;
  onOpen: () => void;
}

/** Top-left header button that opens the navigation drawer. */
export function NavMenuButton({ open, onOpen }: Readonly<NavMenuButtonProps>) {
  return (
    <button
      id={NAV_MENU_BUTTON_ID}
      type="button"
      className={styles.menuButton}
      aria-label="Open navigation"
      aria-expanded={open}
      aria-controls={NAV_DRAWER_ID}
      onClick={onOpen}
    >
      <Menu size={24} aria-hidden="true" />
    </button>
  );
}

interface NavDrawerProps {
  open: boolean;
  onClose: () => void;
  navItems: NavItem[];
  onSignOut: () => void;
  signingOut?: boolean;
}

/**
 * The app navigation, hidden until the header's menu button opens it. It slides in over the page on every
 * screen size, with the page dimmed behind it, and closes on navigation, Escape, the close button or a tap on
 * the dimmed page. While it is open the layout makes the page inert, so keyboard focus stays in the drawer.
 */
export function NavDrawer({ open, onClose, navItems, onSignOut, signingOut = false }: Readonly<NavDrawerProps>) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeButtonRef.current?.focus();
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('keydown', closeOnEscape);
      // Back to the button that opened it (no-op if the page changed and it is gone).
      document.getElementById(NAV_MENU_BUTTON_ID)?.focus();
    };
  }, [open, onClose]);

  return (
    <>
      <aside
        id={NAV_DRAWER_ID}
        className={[styles.drawer, open ? styles.open : ''].filter(Boolean).join(' ')}
        // Only a dialog while open; closed it is off-screen, inert and hidden.
        role={open ? 'dialog' : undefined}
        aria-modal={open ? true : undefined}
        aria-label="Navigation"
        inert={!open}
      >
        <div className={styles.header}>
          <span className={styles.brandMark}>
            <Network size={20} aria-hidden="true" />
          </span>
          <span className={styles.brandText}>
            <span className={styles.brandName}>MDU</span>
            <span className={styles.brandSubtitle}>FIBRE SURVEY</span>
          </span>
          <button ref={closeButtonRef} type="button" className={styles.closeButton} aria-label="Close navigation" onClick={onClose}>
            <X size={22} aria-hidden="true" />
          </button>
        </div>

        <nav className={styles.nav} aria-label="Main">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={onClose}
              className={({ isActive }) => [styles.item, item.to !== '#' && isActive ? styles.itemActive : ''].filter(Boolean).join(' ')}
            >
              <span className={styles.icon} aria-hidden="true">{item.icon}</span>
              <span>{item.label}</span>
            </NavLink>
          ))}
          <button
            type="button"
            className={styles.item}
            disabled={signingOut}
            onClick={() => {
              onClose();
              onSignOut();
            }}
          >
            <span className={styles.icon} aria-hidden="true"><LogOut size={20} /></span>
            <span>Sign Out</span>
          </button>
        </nav>
      </aside>

      {open && <div className={styles.scrim} aria-hidden="true" onClick={onClose} />}
    </>
  );
}

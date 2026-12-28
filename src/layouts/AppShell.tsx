import { type PropsWithChildren, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { ConnectionPill } from '@/components/ui/ConnectionPill';
import { AccountControl } from './AccountControl';
import { NavDrawer, NavMenuButton, type NavItem } from './NavDrawer';
import { ThemeToggle } from './ThemeToggle';
import { useNavDrawer } from './useNavDrawer';
import styles from './AppShell.module.scss';

export type { NavItem } from './NavDrawer';

interface AppShellProps {
  title: string;
  subtitle?: string;
  roleLabel: string;
  userName: string;
  /** Navigation drawer destinations; Sign Out is added after them. */
  navItems: NavItem[];
  /** Bottom navigation destinations (phones). */
  bottomNavItems: NavItem[];
  onSignOut: () => void;
  signingOut?: boolean;
  /** Replaces the default connection pill (the surveyor passes its sync status pill). */
  connectionStatus?: ReactNode;
  /** Optional element (e.g. a back arrow) rendered before the page title. */
  titleLeading?: ReactNode;
}

/**
 * The app frame for every role: an app bar with the menu button (opens the navigation drawer), page title,
 * connection status, theme switch and account menu; the page; and the bottom navigation on phones.
 */
export function AppShell({
  title,
  subtitle,
  roleLabel,
  userName,
  navItems,
  bottomNavItems,
  onSignOut,
  signingOut = false,
  connectionStatus,
  titleLeading,
  children,
}: PropsWithChildren<AppShellProps>) {
  const drawer = useNavDrawer();

  return (
    <div className={styles.shell}>
      <NavDrawer open={drawer.open} onClose={drawer.closeDrawer} navItems={navItems} onSignOut={onSignOut} signingOut={signingOut} />

      {/* The page is inert behind the open drawer. */}
      <div className={styles.main} inert={drawer.open}>
        <header className={styles.appBar}>
          <div className={styles.appBarText}>
            <div className={styles.titleRow}>
              <NavMenuButton open={drawer.open} onOpen={drawer.openDrawer} />
              {titleLeading}
              <h1 className={styles.pageTitle}>{title}</h1>
            </div>
            {subtitle && <p className={styles.pageSubtitle}>{subtitle}</p>}
          </div>
          <div className={styles.appBarActions}>
            {connectionStatus ?? <ConnectionPill compactOnPhone />}
            <ThemeToggle />
            <AccountControl userName={userName} roleLabel={roleLabel} onSignOut={onSignOut} signingOut={signingOut} />
          </div>
        </header>
        <main className={styles.content}>{children}</main>
      </div>

      <nav className={styles.bottomNav} aria-label={roleLabel} inert={drawer.open}>
        {bottomNavItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => [styles.tab, isActive ? styles.tabActive : ''].join(' ')}
          >
            {item.icon}
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

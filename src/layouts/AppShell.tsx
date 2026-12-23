import { type PropsWithChildren, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { LogOut, Network } from 'lucide-react';
import { ConnectionPill } from '@/components/ui/ConnectionPill';
import { AccountControl } from './AccountControl';
import styles from './AppShell.module.scss';

export interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  end?: boolean;
}

interface AppShellProps {
  title: string;
  subtitle?: string;
  roleLabel: string;
  userName: string;
  navItems: NavItem[];
  bottomNavItems: NavItem[];
  onSignOut: () => void;
  signingOut?: boolean;
  /** Show the sidebar on desktop only; tablet and mobile use the bottom navigation. */
  sidebarDesktopOnly?: boolean;
  /** Use management tablet navigation through its wider breakpoint and on larger touch devices. */
  tabletTouchNav?: boolean;
  /** Optional element (e.g. a back arrow) rendered before the page title. */
  titleLeading?: ReactNode;
}

export function AppShell({
  title,
  subtitle,
  roleLabel,
  userName,
  navItems,
  bottomNavItems,
  onSignOut,
  signingOut = false,
  sidebarDesktopOnly = false,
  tabletTouchNav = false,
  titleLeading,
  children,
}: PropsWithChildren<AppShellProps>) {
  return (
    <div className={[styles.shell, sidebarDesktopOnly ? styles.sidebarDesktopOnly : '', tabletTouchNav ? styles.tabletTouchNav : ''].join(' ')}>
      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <span className={styles.brandMark}>
            <Network size={20} />
          </span>
          <div className={styles.brandText}>
            <span className={styles.brandName}>MDU</span>
            <span className={styles.brandSubtitle}>FIBRE SURVEY</span>
          </div>
        </div>
        <nav className={styles.navList}>
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                [styles.navItem, item.to !== '#' && isActive ? styles.navItemActive : ''].join(' ')
              }
            >
              {item.icon}
              <span>{item.label}</span>
            </NavLink>
          ))}
          <button type="button" className={styles.navItem} onClick={onSignOut} disabled={signingOut}>
            <LogOut size={20} />
            <span>Sign Out</span>
          </button>
        </nav>
      </aside>

      <div className={styles.main}>
        <header className={styles.appBar}>
          <div className={styles.appBarText}>
            {titleLeading ? (
              <div className={styles.titleRow}>
                {titleLeading}
                <h1 className={styles.pageTitle}>{title}</h1>
              </div>
            ) : (
              <h1 className={styles.pageTitle}>{title}</h1>
            )}
            {subtitle && <p className={styles.pageSubtitle}>{subtitle}</p>}
          </div>
          <div className={styles.appBarActions}>
            <ConnectionPill />
            <AccountControl userName={userName} roleLabel={roleLabel} onSignOut={onSignOut} signingOut={signingOut} />
          </div>
        </header>
        <main className={styles.content}>{children}</main>
      </div>

      <nav className={styles.bottomNav} aria-label={roleLabel}>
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

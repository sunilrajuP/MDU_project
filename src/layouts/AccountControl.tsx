import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ChevronDown, LogOut, UserRound } from 'lucide-react';
import styles from './AppShell.module.scss';

interface AccountControlProps {
  userName: string;
  roleLabel: string;
  onSignOut: () => void;
  signingOut?: boolean;
}

export function AccountControl({ userName, roleLabel, onSignOut, signingOut = false }: AccountControlProps) {
  const [accountOpen, setAccountOpen] = useState(false);
  const accountControlRef = useRef<HTMLDivElement>(null);
  const accountButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!accountOpen) return;

    function dismissOutside(event: globalThis.PointerEvent) {
      if (event.target instanceof Node && !accountControlRef.current?.contains(event.target)) {
        setAccountOpen(false);
      }
    }

    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [accountOpen]);

  function handleAccountKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      setAccountOpen(false);
      accountButtonRef.current?.focus();
    }
  }

  return (
    <div
      ref={accountControlRef}
      className={styles.accountControl}
      onPointerEnter={(event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== 'touch') setAccountOpen(true);
      }}
      onPointerLeave={(event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== 'touch') setAccountOpen(false);
      }}
      onKeyDown={handleAccountKeyDown}
    >
      <button
        ref={accountButtonRef}
        type="button"
        className={styles.accountTrigger}
        aria-label={`Account for ${userName || 'current user'}`}
        aria-expanded={accountOpen}
        aria-controls="app-account-details"
        onClick={() => setAccountOpen((open) => !open)}
      >
        <span className={styles.accountRow}>
          <UserRound className={styles.accountIcon} size={18} aria-hidden="true" />
          <span className={styles.accountName}>{userName || 'Account'}</span>
          <ChevronDown className={styles.accountChevron} size={16} aria-hidden="true" />
        </span>
        <span className={styles.accountTriggerRole}>{roleLabel}</span>
      </button>
      {accountOpen && (
        <div
          id="app-account-details"
          className={styles.accountMenu}
          role="region"
          aria-label="Account details"
          onClick={(event) => {
            if (!(event.target instanceof Element) || !event.target.closest('button')) {
              setAccountOpen(false);
            }
          }}
        >
          <span className={styles.accountUserName}>{userName}</span>
          <span className={styles.accountRole}>{roleLabel}</span>
          <button type="button" className={styles.accountSignOut} onClick={onSignOut} disabled={signingOut}>
            <LogOut size={18} aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      )}
    </div>
  );
}

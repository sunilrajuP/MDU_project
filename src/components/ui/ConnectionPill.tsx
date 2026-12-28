import { useEffect, useState } from 'react';
import styles from './ConnectionPill.module.scss';

interface ConnectionPillProps {
  /** App bars: on phones show only the status dot; the label stays for screen readers and as a tooltip. */
  compactOnPhone?: boolean;
}

export function ConnectionPill({ compactOnPhone = false }: Readonly<ConnectionPillProps>) {
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  const label = online ? 'Online' : 'Offline';

  return (
    <div className={styles.wrap}>
      <span
        data-status={online ? 'online' : 'offline'}
        className={[styles.pill, online ? styles.online : styles.offline, compactOnPhone ? styles.compactOnPhone : ''].filter(Boolean).join(' ')}
        title={compactOnPhone ? label : undefined}
      >
        <span className={styles.dot} />
        <span className={styles.label}>{label}</span>
      </span>
    </div>
  );
}

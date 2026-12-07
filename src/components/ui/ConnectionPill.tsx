import { useEffect, useState } from 'react';
import styles from './ConnectionPill.module.scss';

export function ConnectionPill() {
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

  return (
    <div className={styles.wrap}>
      <span
        data-status={online ? 'online' : 'offline'}
        className={[styles.pill, online ? styles.online : styles.offline].join(' ')}
      >
          <span className={styles.dot} />
        {online ? 'Online' : 'Offline'}
      </span>
    </div>
  );
}

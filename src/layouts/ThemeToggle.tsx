import { Moon, Sun } from 'lucide-react';
import { toggleTheme, useTheme } from '@/app/theme';
import styles from './ThemeToggle.module.scss';

/** App bar button beside the account control: switches between the dark and light themes. */
export function ThemeToggle() {
  const theme = useTheme();
  const label = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';

  return (
    <button type="button" className={styles.toggle} onClick={toggleTheme} aria-label={label} title={label}>
      {/* Shows the theme a click switches to. */}
      {theme === 'dark' ? <Sun size={20} aria-hidden="true" /> : <Moon size={20} aria-hidden="true" />}
    </button>
  );
}

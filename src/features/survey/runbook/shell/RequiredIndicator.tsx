import styles from '../RunbookPage.module.scss';

/** Red asterisk shown after the text of a required question. */
export function RequiredIndicator({ required }: Readonly<{ required: boolean }>) {
  return required ? <span className={styles.requiredIndicator}> *</span> : null;
}

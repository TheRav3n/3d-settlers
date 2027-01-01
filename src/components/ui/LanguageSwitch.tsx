/** The language of the game, for this player only. */

import { language, LANGUAGES, setLanguage, type Language } from '@/i18n';
import styles from './LanguageSwitch.module.css';

export function LanguageSwitch() {
  return (
    <select
      className={styles.switch}
      aria-label="Language"
      value={language}
      onChange={(e) => setLanguage(e.target.value as Language)}
    >
      {LANGUAGES.map(({ id, name }) => (
        <option key={id} value={id} lang={id}>
          {name}
        </option>
      ))}
    </select>
  );
}

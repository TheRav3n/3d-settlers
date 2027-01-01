import { IslandLogo } from './IslandLogo';
import { LanguageSwitch } from '@/components/ui/LanguageSwitch';
import { tr } from '@/i18n';
import styles from './home.module.css';

interface LandingPageProps {
  onCreateGame: () => void;
  onJoinGame: () => void;
}

/**
 * LandingPage - Home page with Create/Join options
 *
 * Features:
 * - 3D Settlers branding/logo area
 * - Create Game button
 * - Join Game button
 * - Simple, clean design
 */
export function LandingPage({ onCreateGame, onJoinGame }: LandingPageProps) {
  return (
    <div className={styles.landingContainer}>
      <div className={styles.language}><LanguageSwitch /></div>
      <div className={styles.landingLogo}>
        <IslandLogo />
      </div>
      <h1 className={styles.landingTitle}>3D Settlers</h1>
      <p className={styles.landingSubtitle}>
        {tr('The board game you know, now online and in 3D')}
      </p>

      <div className={styles.landingActions}>
        <button
          type="button"
          className={`${styles.landingButton} ${styles.landingButtonPrimary}`}
          onClick={onCreateGame}
        >
          {tr('Create Game')}
        </button>
        <button
          type="button"
          className={styles.landingButton}
          onClick={onJoinGame}
        >
          {tr('Join Game')}
        </button>
      </div>
    </div>
  );
}

/**
 * Simple Catan-style hexagon logo
 */
export default LandingPage;

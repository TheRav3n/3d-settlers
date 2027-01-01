/**
 * SettingsModal - In-game settings modal
 *
 * Provides access to audio, display, controls, and game info settings
 * through a tabbed interface.
 */

import React, { useEffect, useState, useCallback } from 'react';
import { LanguageSwitch } from '@/components/ui/LanguageSwitch';
import { tr } from '@/i18n';
import { Modal } from '../ui/Modal';
import { Tabs, Tab } from '../ui/Tabs';
import { Toggle } from '../ui/Toggle';
import { Slider } from '../ui/Slider';
import { LeaveGameConfirm } from './LeaveGameConfirm';
import { usePartyConnection } from '../../network/hooks';
import { useGameNavigation } from '../../hooks/useGameNavigation';
import { playerHex } from '@/components/board3d/layout';
import type { PlayerColor } from '@/types';
import { useSettings } from '@/hooks/useSettings';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { keyName, rebind, SHORTCUTS, useShortcutKeys, type ShortcutId } from '@/hooks/useKeyboardShortcuts';
import { setShortcuts } from '@/game/state/slices/uiSlice';
import styles from './SettingsModal.module.css';

export interface SettingsModalProps {
  /** Whether the modal is open */
  isOpen: boolean;
  /** Callback when modal should close */
  onClose: () => void;
}

/**
 * Format game mode for display
 */
const formatGameMode = (mode: string): string => {
  const modeNames: Record<string, string> = {
    base: tr('Base Game'),
    'base-5-6': tr('Base Game (5-6 Players)'),
    'cities-knights': tr('Cities & Knights'),
    'cities-knights-5-6': tr('Cities & Knights (5-6 Players)'),
    seafarers: tr('Seafarers'),
    'seafarers-5-6': tr('Seafarers (5-6 Players)'),
  };
  return modeNames[mode] || mode;
};

/**
 * Format turn timer for display
 */
const formatTurnTimer = (seconds: number): string => {
  if (seconds === 0) return tr('Unlimited');
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return remainingSeconds > 0 ? `${minutes}m ${remainingSeconds}s` : `${minutes}m`;
};

/** A setting with its name, what it does, and a switch. */
const Switch: React.FC<{
  name: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}> = ({ name, description, ...toggle }) => (
  <div className={styles.settingRow}>
    <div className={styles.settingLabel}>
      <span className={styles.settingName}>{name}</span>
      <span className={styles.settingDescription}>{description}</span>
    </div>
    <Toggle ariaLabel={name} {...toggle} />
  </div>
);

const AudioTab: React.FC = () => {
  const { soundEnabled, setSoundEnabled, volume, setVolume } = useSettings();
  return (
    <div className={styles.settingsContent}>
      <Switch
        name={tr('Sound effects')}
        description={tr('Dice, building, trades and whose turn it is')}
        checked={soundEnabled}
        onChange={setSoundEnabled}
      />
      <Slider
        value={volume}
        onChange={setVolume}
        step={5}
        label={tr('Volume')}
        formatValue={(v) => `${v}%`}
        disabled={!soundEnabled}
      />
    </div>
  );
};

const DisplayTab: React.FC = () => {
  const s = useSettings();
  return (
    <div className={styles.settingsContent}>
      <div className={styles.section}>
        <div className={styles.settingRow}>
          <div className={styles.settingLabel}>
            <span className={styles.settingName}>{tr('Language')}</span>
            <span className={styles.settingDescription}>
              {tr('The language of the game for you; the others choose their own')}
            </span>
          </div>
          <LanguageSwitch />
        </div>
        <Switch
          name={tr('Building costs')}
          description={tr('Keep the card with prices open, with a tick on what you have')}
          checked={s.showCosts}
          onChange={s.toggleCosts}
        />
        <Switch
          name={tr('Dice statistics')}
          description={tr('Show how often each number has been rolled')}
          checked={s.showDiceStats}
          onChange={s.toggleDiceStats}
        />
        <Switch
          name={tr('Compact players')}
          description={tr('One line per player, which leaves more room for events')}
          checked={s.compactPanels}
          onChange={s.toggleCompactPanels}
        />
        <Switch
          name={tr('Animations')}
          description={tr('Construction, camera flights and moving panels')}
          checked={s.animations}
          onChange={s.setAnimations}
        />
        <Switch
          name={tr('Fullscreen')}
          description={s.fullscreenSupported ? tr('Hide the browser around the game') : tr('This browser does not allow it')}
          checked={s.isFullscreen}
          onChange={s.toggleFullscreen}
          disabled={!s.fullscreenSupported}
        />
      </div>
      <Slider
        value={Math.round(s.zoomLevel * 100)}
        onChange={(v) => s.setZoomLevel(v / 100)}
        min={70}
        max={150}
        step={5}
        label={tr('Board size')}
        formatValue={(v) => `${v}%`}
      />
    </div>
  );
};

/**
 * Controls/Keyboard shortcuts tab content
 */
const ControlsTab: React.FC = () => {
  const dispatch = useAppDispatch();
  const keys = useShortcutKeys();
  const [editing, setEditing] = useState<ShortcutId | null>(null);

  // Catches the key before the window does, so Esc only gives up on the change
  useEffect(() => {
    if (!editing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab') return setEditing(null);
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') return setEditing(null);
      const key = keyName(e);
      if (!key || e.ctrlKey || e.metaKey || e.altKey) return;
      dispatch(setShortcuts(rebind(keys, editing, key)));
      setEditing(null);
    };
    // Space would otherwise press the button again when it is let go
    const onKeyUp = (e: KeyboardEvent) => e.preventDefault();
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [editing, keys, dispatch]);

  return (
    <div className={styles.settingsContent}>
      <div className={styles.section}>
        <h3 className={styles.sectionTitle}>{tr('Keyboard Shortcuts')}</h3>
        <p className={styles.shortcutHint}>
          {tr('Click a key to change it. If another action already has it, the two swap.')}
        </p>
        <div className={styles.shortcutsList}>
          {SHORTCUTS.map(({ id, description }) => (
            <div key={id} className={styles.shortcutItem}>
              <span className={styles.shortcutAction}>{description}</span>
              <button
                type="button"
                className={styles.shortcutKey}
                data-editing={editing === id}
                aria-label={tr(`Change the key for ${description}, now ${keys[id]}`)}
                onClick={() => setEditing(editing === id ? null : id)}
                onBlur={() => setEditing((now) => (now === id ? null : now))}
              >
                {editing === id ? tr('Press a key') : tr(keys[id])}
              </button>
            </div>
          ))}
          <div className={styles.shortcutItem}>
            <span className={styles.shortcutAction}>{tr('Cancel or close')}</span>
            <kbd className={styles.shortcutKey}>{tr('Esc')}</kbd>
          </div>
        </div>
        <button
          type="button"
          className={styles.resetKeys}
          disabled={SHORTCUTS.every((s) => keys[s.id] === s.key)}
          onClick={() => dispatch(setShortcuts({}))}
        >
          {tr('Use the standard keys')}
        </button>
      </div>
    </div>
  );
};

/**
 * Game info tab content
 */
const GameInfoTab: React.FC<{ onLeaveGame: () => void }> = ({ onLeaveGame }) => {
  const {
    roomCode,
    gameMode,
    victoryPoints,
    turnTimer,
    turnNumber,
    players,
    isHost,
    localPlayerId,
    copyRoomCode,
  } = useSettings();

  const [copied, setCopied] = useState(false);

  const handleCopyRoomCode = async () => {
    const success = await copyRoomCode();
    if (success) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className={styles.settingsContent}>
      <div className={styles.section}>
        <h3 className={styles.sectionTitle}>{tr('Game Details')}</h3>
        <div className={styles.infoTable}>
          <div className={styles.infoRow}>
            <span className={styles.infoLabel}>{tr('Room Code')}</span>
            <button
              className={styles.infoValueClickable}
              onClick={handleCopyRoomCode}
              title={tr('Click to copy')}
              type="button"
            >
              <span className={`${styles.infoValue} ${styles.roomCode}`}>
                {roomCode || '----'}
              </span>
              {copied ? (
                <span className={styles.copyFeedback}>{tr('Copied!')}</span>
              ) : (
                <svg
                  className={styles.copyIcon}
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                  <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
                </svg>
              )}
            </button>
          </div>

          <div className={styles.infoRow}>
            <span className={styles.infoLabel}>{tr('Game Mode')}</span>
            <span className={styles.infoValue}>{formatGameMode(gameMode)}</span>
          </div>

          <div className={styles.infoRow}>
            <span className={styles.infoLabel}>{tr('Victory Points')}</span>
            <span className={styles.infoValue}>{victoryPoints} {tr('points to win')}</span>
          </div>

          <div className={styles.infoRow}>
            <span className={styles.infoLabel}>{tr('Turn Timer')}</span>
            <span className={styles.infoValue}>{formatTurnTimer(turnTimer)}</span>
          </div>

          <div className={styles.infoRow}>
            <span className={styles.infoLabel}>{tr('Current Turn')}</span>
            <span className={styles.infoValue}>{tr(`Turn ${turnNumber}`)}</span>
          </div>
        </div>
      </div>

      <div className={styles.sectionDivider} />

      <div className={styles.section}>
        <h3 className={styles.sectionTitle}>{tr('Players')}</h3>
        <div className={styles.playersList}>
          {players.map((player) => (
            <div key={player.id} className={styles.playerRow}>
              <div
                className={styles.playerColor}
                style={{ backgroundColor: playerHex(player.color as PlayerColor | null) }}
              />
              <span className={styles.playerName}>{player.name}</span>
              {player.isHost && (
                <span className={`${styles.playerBadge} ${styles.hostBadge}`}>
                  {tr('Host')}
                </span>
              )}
              {player.id === localPlayerId && (
                <span className={`${styles.playerBadge} ${styles.youBadge}`}>
                  {tr('You')}
                </span>
              )}
              <div className={styles.playerStatus}>
                <div
                  className={`${styles.statusDot} ${
                    player.isConnected ? styles.statusConnected : styles.statusDisconnected
                  }`}
                />
                <span className={styles.statusText}>
                  {player.isConnected ? tr('Connected') : tr('Disconnected')}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className={styles.sectionDivider} />

      <div className={styles.dangerZone}>
        <h4 className={styles.dangerTitle}>{tr('Danger Zone')}</h4>
        <p className={styles.dangerDescription}>
          {tr('Leaving the game will remove you from the match. The game will continue without you.')}
          {isHost && tr(' As host, another player will become the new host.')}
        </p>
        <button
          className={styles.dangerButton}
          onClick={onLeaveGame}
          type="button"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" />
            <polyline points="16 17 21 12 16 7" />
            <line x1="21" y1="12" x2="9" y2="12" />
          </svg>
          {tr('Leave Game')}
        </button>
      </div>
    </div>
  );
};

/**
 * In-game settings modal with tabbed interface
 *
 * Tabs:
 * - Audio: Volume, sound effects, music toggles
 * - Display: Fullscreen, tooltips, colorblind mode, animation speed
 * - Controls: Keyboard shortcuts reference
 * - Game Info: Room code, game mode, players list, leave game
 *
 * @param isOpen - Whether modal is visible
 * @param onClose - Callback to close modal
 */
export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState('audio');
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const { isHost, closeSettings } = useSettings();
  const { leaveRoom } = usePartyConnection();
  const { goToLanding } = useGameNavigation();

  const handleLeaveClick = useCallback(() => {
    setShowLeaveConfirm(true);
  }, []);

  const handleLeaveConfirm = useCallback(() => {
    setShowLeaveConfirm(false);
    onClose();
    leaveRoom();
    goToLanding();
  }, [leaveRoom, goToLanding, onClose]);

  const handleLeaveCancel = useCallback(() => {
    setShowLeaveConfirm(false);
  }, []);

  const handleClose = useCallback(() => {
    closeSettings();
    onClose();
  }, [closeSettings, onClose]);

  const tabs: Tab[] = [
    {
      id: 'audio',
      label: tr('Audio'),
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
          <path d="M19.07 4.93a10 10 0 010 14.14M15.54 8.46a5 5 0 010 7.07" />
        </svg>
      ),
      content: <AudioTab />,
    },
    {
      id: 'display',
      label: tr('Display'),
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
          <line x1="8" y1="21" x2="16" y2="21" />
          <line x1="12" y1="17" x2="12" y2="21" />
        </svg>
      ),
      content: <DisplayTab />,
    },
    {
      id: 'controls',
      label: tr('Controls'),
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="2" y="4" width="20" height="16" rx="2" ry="2" />
          <path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01" />
          <path d="M8 12h8" />
          <path d="M6 16h.01M10 16h.01M14 16h.01M18 16h.01" />
        </svg>
      ),
      content: <ControlsTab />,
    },
    {
      id: 'game-info',
      label: tr('Game Info'),
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="16" x2="12" y2="12" />
          <line x1="12" y1="8" x2="12.01" y2="8" />
        </svg>
      ),
      content: <GameInfoTab onLeaveGame={handleLeaveClick} />,
    },
  ];

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={handleClose}
        title={tr('Settings')}
        size="large"
        className={styles.settingsModal}
        footer={
          <div className={styles.modalFooter}>
            <div className={styles.footerLeft} />
            <div className={styles.footerRight}>
              <button
                className={styles.closeButton}
                onClick={handleClose}
                type="button"
              >
                {tr('Close')}
              </button>
            </div>
          </div>
        }
      >
        <Tabs
          tabs={tabs}
          activeTab={activeTab}
          onChange={setActiveTab}
          align="stretch"
        />
      </Modal>

      <LeaveGameConfirm
        isOpen={showLeaveConfirm}
        onClose={handleLeaveCancel}
        onConfirm={handleLeaveConfirm}
        isHost={isHost}
      />
    </>
  );
};

export default SettingsModal;

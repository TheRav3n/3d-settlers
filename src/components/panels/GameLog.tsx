import { RESOURCE_TYPES } from '@/types';
import { language, tr } from '@/i18n';
import React, { useEffect, useRef } from 'react';
import styles from './GameLog.module.css';
import type { PlayerColor } from '@/types';
import type { LogEntry as GlobalLogEntry, LogEntryType } from '@/types';

/**
 * Re-export LogEntry type from types (uses 'type' field with hyphenated values)
 */
export type LogEntry = GlobalLogEntry;

/**
 * Legacy event type alias for backwards compatibility
 */
export type LogEventType = LogEntryType;

/**
 * Log entry visibility
 */
export type LogVisibility = 'public' | 'private' | 'self' | 'all' | 'involved';

interface GameLogProps {
  /** Log entries to display */
  entries: LogEntry[];
  /** Current player's ID (for visibility filtering) */
  myPlayerId: string;
}

/**
 * Player color mapping
 */
const playerColorMap: Record<PlayerColor, string> = {
  red: '#e53935',
  blue: '#1e88e5',
  orange: '#fb8c00',
  white: '#f5f5f5',
  green: '#43a047',
  purple: '#8e24aa',
  black: '#424242',
  bronze: '#cd7f32',
  gold: '#ffd700',
  silver: '#c0c0c0',
  pink: '#ec407a',
  mysticblue: '#5c6bc0',
};

/**
 * Get asset icon path based on log entry type and player color
 */
const getIconPath = (type: string | undefined, playerColor?: PlayerColor): string | null => {
  if (!type) return null;

  const color = playerColor || 'red';

  // Building actions - use player-colored building icons
  if (type === 'built-settlement' || type === 'build') {
    return `/assets/buildings/settlement_${color}.svg`;
  }
  if (type === 'built-city') {
    return `/assets/buildings/city_${color}.svg`;
  }
  if (type === 'built-road') {
    return `/assets/buildings/road_${color}.svg`;
  }

  // Robber
  if (type.includes('robber')) {
    return '/assets/icons/icon_robber.svg';
  }

  // Dev cards
  if (type === 'bought-dev-card') {
    return '/assets/icons/icon_buy_dev_card.svg';
  }

  // Achievements
  if (type === 'longest-road') {
    return '/assets/icons/icon_longest_road.svg';
  }
  if (type === 'largest-army') {
    return '/assets/icons/icon_largest_army.svg';
  }

  // Victory/trophy
  if (type === 'victory' || type === 'game-end') {
    return '/assets/icons/icon_trophy.svg';
  }

  // Knights
  if (type.includes('knight')) {
    return `/assets/pieces/knight_level1_active_${color}.svg`;
  }

  return null;
};

/**
 * Resource type -> card icon path
 */
const resourceIconMap: Record<string, string> = {
  brick: '/assets/cards/card_brick.svg',
  lumber: '/assets/cards/card_lumber.svg',
  ore: '/assets/cards/card_ore.svg',
  grain: '/assets/cards/card_grain.svg',
  wool: '/assets/cards/card_wool.svg',
};

/**
 * Format a timestamp as a short time label (e.g. "08:53 PM")
 */
const formatTime = (timestamp: number): string =>
  new Date(timestamp).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });

/**
 * Bucket a timestamp by minute, used to group consecutive entries under one
 * time divider instead of showing a new divider for every single entry.
 */
const minuteBucket = (timestamp: number): number => Math.floor(timestamp / 60000);

/**
 * Strip player name from message to avoid double-display
 */
const stripPlayerName = (message: string, playerName?: string): string => {
  if (!playerName || !message) return message;
  // Remove player name from start of message (with possible space)
  const patterns = [
    new RegExp(`^${playerName}\\s+`, 'i'),
    new RegExp(`^${playerName}:?\\s*`, 'i'),
  ];
  let result = message;
  for (const pattern of patterns) {
    result = result.replace(pattern, '');
  }
  return result;
};

/**
 * Replace text with inline SVG icons in messages
 */
const replaceTextWithIcons = (message: string, playerColor?: PlayerColor): React.ReactNode => {
  const color = playerColor || 'red';

  // Define replacements with their corresponding icon paths
  const replacements: Array<{pattern: RegExp, iconPath: string, alt: string}> = [
    // Building replacements - handle plural forms and articles
    { pattern: /\b(a )?settlement(s)?\b/gi, iconPath: `/assets/buildings/settlement_${color}.svg`, alt: 'settlement' },
    { pattern: /\b(a )?city\b/gi, iconPath: `/assets/buildings/city_${color}.svg`, alt: 'city' },
    { pattern: /\bcities\b/gi, iconPath: `/assets/buildings/city_${color}.svg`, alt: 'cities' },
    { pattern: /(?<!Longest )\b(a )?road(s)?\b/gi, iconPath: `/assets/buildings/road_${color}.svg`, alt: 'road' },

    // Robber/Knight replacements
    { pattern: /\b(the )?robber\b/gi, iconPath: '/assets/icons/icon_robber.svg', alt: 'robber' },
    { pattern: /\bknight(s)?\b/gi, iconPath: `/assets/pieces/knight_level1_active_${color}.svg`, alt: 'knight' },

    // Trading replacements
    { pattern: /\btrade(d)?\b/gi, iconPath: '/assets/icons/icon_trade.svg', alt: 'trade' },

    // Dev card replacements
    { pattern: /\bdevelopment card(s)?\b/gi, iconPath: '/assets/icons/icon_buy_dev_card.svg', alt: tr('development card') },
    { pattern: /\bdev card(s)?\b/gi, iconPath: '/assets/icons/icon_buy_dev_card.svg', alt: tr('dev card') },
  ];

  // Other languages have one way of saying each of them, kept with their texts
  if (language !== 'en') {
    const shown: [string, string][] = [
      ['a settlement', `/assets/buildings/settlement_${color}.svg`],
      ['a city', `/assets/buildings/city_${color}.svg`],
      ['a road', `/assets/buildings/road_${color}.svg`],
      ['the robber', '/assets/icons/icon_robber.svg'],
      ['a development card', '/assets/icons/icon_buy_dev_card.svg'],
    ];
    replacements.splice(
      0,
      replacements.length,
      ...shown.map(([text, iconPath]) => ({
        pattern: new RegExp(`(?<!\\p{L})${tr(text)}(?!\\p{L})`, 'giu'),
        iconPath,
        alt: tr(text),
      }))
    );
  }

  // Collect all matches with their positions
  interface Match {
    start: number;
    end: number;
    iconPath: string;
    originalText: string;
  }

  const allMatches: Match[] = [];

  // Find all matches from all patterns
  replacements.forEach(({ pattern, iconPath, alt }) => {
    const matches = [...message.matchAll(new RegExp(pattern.source, pattern.flags))];
    matches.forEach(match => {
      if (match.index !== undefined) {
        allMatches.push({
          start: match.index,
          end: match.index + match[0].length,
          iconPath,
          originalText: match[0]
        });
      }
    });
  });

  // Sort matches by start position
  allMatches.sort((a, b) => a.start - b.start);

  // Build result with text and icons
  const result: React.ReactNode[] = [];
  let currentIndex = 0;
  let keyIndex = 0;

  allMatches.forEach(match => {
    // Add text before this match
    if (match.start > currentIndex) {
      result.push(message.substring(currentIndex, match.start));
    }

    // Add the icon
    result.push(
      <img
        key={`icon-${keyIndex++}`}
        src={match.iconPath}
        alt={match.originalText}
        className={styles.inlineIcon}
      />
    );

    currentIndex = match.end;
  });

  // Add any remaining text
  if (currentIndex < message.length) {
    result.push(message.substring(currentIndex));
  }

  // If no replacements were made, return the original message
  if (result.length === 0) {
    return message;
  }

  return <>{result}</>;
};

/**
 * GameLog - Event log panel
 *
 * Displays game events with filtering based on visibility.
 * Auto-scrolls to the latest entry. Uses SVG icons from assets.
 */
export const GameLog: React.FC<GameLogProps> = ({ entries, myPlayerId }) => {
  const scrollRef = useRef<HTMLDivElement>(null);

  /**
   * Filter entries based on visibility rules
   */
  const visibleEntries = (entries || []).filter((entry) => {
    const visibility = entry.visibility;
    if (visibility === 'public' || visibility === 'all') return true;
    if (visibility === 'self' && entry.playerId === myPlayerId) return true;
    if (visibility === 'involved') {
      return (
        entry.playerId === myPlayerId ||
        entry.data?.victimId === myPlayerId ||
        entry.data?.tradePartnerId === myPlayerId
      );
    }
    if (visibility === 'private') {
      if (Array.isArray(entry.data?.visibleTo)) {
        return (entry.data.visibleTo as string[]).includes(myPlayerId);
      }
    }
    return false;
  });

  /**
   * Show newest events first so the latest event is always visible
   * without needing to scroll.
   */
  const orderedEntries = [...visibleEntries].reverse();

  /**
   * Keep the view pinned to the top (latest event) when new entries arrive.
   */
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [visibleEntries.length]);

  return (
    <div className={styles.gameLog}>
      <div className={styles.entries} ref={scrollRef}>
        {orderedEntries.length === 0 && (
          <div className={styles.empty}>{tr('No events yet')}</div>
        )}

        {orderedEntries.map((entry, idx) => {
          const prevEntry = orderedEntries[idx - 1];
          const showDivider =
            idx > 0 && prevEntry && minuteBucket(prevEntry.timestamp) !== minuteBucket(entry.timestamp);

          const playerColor = entry.playerColor ? playerColorMap[entry.playerColor] : '#888';
          const cleanMessage = stripPlayerName(tr(entry.message), entry.playerName);
          const entryClassName = `${styles.entry} ${entry.playerId === myPlayerId ? styles.myEntry : ''}`;

          // Dice rolls: show the two actual die-face icons instead of generic text
          if (entry.type === 'dice-roll' && Array.isArray(entry.data?.diceValues)) {
            const [die1, die2] = entry.data!.diceValues as [number, number];
            return (
              <React.Fragment key={entry.id}>
                {showDivider && (
                  <div className={styles.timeDivider}>
                    <span>{formatTime(entry.timestamp)}</span>
                  </div>
                )}
                <div className={entryClassName}>
                  <span className={styles.content}>
                    {entry.playerName && (
                      <span className={styles.playerName} style={{ color: `color-mix(in srgb, ${playerColor}, white 40%)` }}>
                        {entry.playerName}{' '}
                      </span>
                    )}
                    <span className={styles.message}>{tr('rolled')} </span>
                    <span className={styles.diceRow}>
                      <img src={`/assets/dice/dice_red_${die1}.svg`} alt={`${die1}`} className={styles.diceIcon} />
                      <img src={`/assets/dice/dice_${die2}.svg`} alt={`${die2}`} className={styles.diceIcon} />
                    </span>
                  </span>
                </div>
              </React.Fragment>
            );
          }

          // Resource gains: show an icon + amount per resource, or "nothing"
          if (entry.type === 'resource-gain') {
            const resources = (entry.data?.resources || {}) as Record<string, number>;
            const gained = RESOURCE_TYPES.map((r) => [r, resources[r] ?? 0] as const).filter(([, amt]) => amt > 0);

            return (
              <React.Fragment key={entry.id}>
                {showDivider && (
                  <div className={styles.timeDivider}>
                    <span>{formatTime(entry.timestamp)}</span>
                  </div>
                )}
                <div className={entryClassName}>
                  <span className={styles.content}>
                    {entry.playerName && (
                      <span className={styles.playerName} style={{ color: `color-mix(in srgb, ${playerColor}, white 40%)` }}>
                        {entry.playerName}{' '}
                      </span>
                    )}
                    <span className={styles.message}>{tr('gets')} </span>
                    {gained.length > 0 ? (
                      <span className={styles.resourceRow}>
                        {gained.map(([res, amt]) => (
                          <span key={res} className={styles.resourceChip}>
                            {amt}
                            {resourceIconMap[res] && (
                              <img src={resourceIconMap[res]} alt={tr(res)} className={styles.resourceIcon} />
                            )}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className={styles.message}>{tr('nothing')}</span>
                    )}
                  </span>
                </div>
              </React.Fragment>
            );
          }

          const iconPath = getIconPath(entry.type, entry.playerColor);

          return (
            <React.Fragment key={entry.id}>
              {showDivider && (
                <div className={styles.timeDivider}>
                  <span>{formatTime(entry.timestamp)}</span>
                </div>
              )}
              <div className={entryClassName}>
                {iconPath && (
                  <img
                    src={iconPath}
                    alt=""
                    className={styles.icon}
                  />
                )}
                <span className={styles.content}>
                  {entry.playerName && (
                    <>
                      <span
                        className={styles.playerName}
                        style={{ color: `color-mix(in srgb, ${playerColor}, white 40%)` }}
                      >
                        {entry.playerName}
                      </span>{' '}
                    </>
                  )}
                  <span className={styles.message}>
                    {replaceTextWithIcons(cleanMessage, entry.playerColor)}
                  </span>
                </span>
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};

export default GameLog;

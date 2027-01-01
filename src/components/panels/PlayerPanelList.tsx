/** Everybody's score, in turn order. */

import React, { useEffect, useMemo, useState } from 'react';
import { tr } from '@/i18n';
import { useAppSelector } from '@/hooks/useAppSelector';
import { selectPlayers, selectTurnOrder } from '@/game/state/slices/playersSlice';
import {
  selectCurrentPlayerId,
  selectGameSettings,
  selectLargestArmy,
  selectLongestRoad,
} from '@/game/state/slices/gameSlice';
import { selectLocalPlayerId } from '@/game/state/slices/lobbySlice';
import { COLOR_CONFIG, playerPaint } from '@/types';
import { handSize } from '@/utils/placement';
import styles from './hud.module.css';

export const PlayerPanelList: React.FC<{ settled?: boolean; compact?: boolean }> = ({ settled = true, compact = false }) => {
  const latest = useAppSelector(selectPlayers);
  // Card counts wait for the dice to land
  const [held, setHeld] = useState(latest);
  useEffect(() => {
    if (settled) setHeld(latest);
  }, [latest, settled]);
  const players = settled ? latest : held;
  const turnOrder = useAppSelector(selectTurnOrder);
  const currentId = useAppSelector(selectCurrentPlayerId);
  const localId = useAppSelector(selectLocalPlayerId);
  const longestRoad = useAppSelector(selectLongestRoad);
  const largestArmy = useAppSelector(selectLargestArmy);
  const goal = useAppSelector(selectGameSettings).victoryPoints;

  const ordered = useMemo(
    () => [...players].sort((a, b) => turnOrder.indexOf(a.id) - turnOrder.indexOf(b.id)),
    [players, turnOrder]
  );

  return (
    <div className={styles.players} data-many={ordered.length > 4} data-compact={compact}>
      {ordered.map((p) => {
        const isMe = p.id === localId;
        const unplayed = p.developmentCards.filter((c) => !c.isPlayed);
        // Point cards stay secret until the game ends
        const points =
          p.victoryPoints + (isMe ? unplayed.filter((c) => c.type === 'victoryPoint').length : 0);
        return (
          <div
            key={p.id}
            className={styles.player}
            data-turn={p.id === currentId}
            data-away={!p.isConnected}
            style={{ '--player': COLOR_CONFIG[p.color].hex, '--paint': playerPaint(p.color) } as React.CSSProperties}
          >
            <div className={styles.points} title={tr(`${points} of ${goal} points`)}>
              <b key={points}>{points}</b>
            </div>
            <div className={styles.info}>
              <div className={styles.name}>
                {p.name}
                {isMe && <small>{tr('you')}</small>}
                {!p.isConnected && <small>{tr('away')}</small>}
              </div>
              <div className={styles.stats}>
                <span title={tr('Resource cards')}>
                  <img src="/assets/cards/card_rescardback.svg" alt={tr('Resource cards')} />{handSize(p)}
                </span>
                <span title={tr('Development cards')}>
                  <img src="/assets/cards/card_devcardback.svg" alt={tr('Development cards')} />{unplayed.length}
                </span>
                <span data-best={largestArmy?.playerId === p.id} title={tr('Knights played')}>
                  <img src="/assets/icons/icon_largest_army.svg" alt={tr('Knights played')} />{p.armySize}
                </span>
                <span data-best={longestRoad?.playerId === p.id} title={tr('Longest road')}>
                  <img src="/assets/icons/icon_longest_road.svg" alt={tr('Longest road')} />{p.longestRoadLength}
                </span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default PlayerPanelList;

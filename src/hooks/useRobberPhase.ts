/**
 * useRobberPhase - discarding and stealing after a 7 or a knight.
 */

import { useMemo } from 'react';
import { useSelector } from 'react-redux';
import type { RootState } from '../game/state/store';
import type { PlayerColor } from '../types/common';
import { handSize, stealVictims } from '../utils/placement';

export type RobberPhaseType = 'discard' | 'move' | 'steal' | null;

export interface StealTarget {
  id: string;
  name: string;
  color: PlayerColor;
  cardCount: number;
}

const PHASES: Record<string, RobberPhaseType> = {
  discard: 'discard',
  'robber-move': 'move',
  'robber-steal': 'steal',
};

export function useRobberPhase() {
  const game = useSelector((state: RootState) => state.game);
  const board = useSelector((state: RootState) => state.board);
  const players = useSelector((state: RootState) => state.players.players);
  const localPlayerId = useSelector((state: RootState) => state.lobby.localPlayerId);

  return useMemo(() => {
    const phase = PHASES[game.phase] ?? null;
    const me = players.find((p) => p.id === localPlayerId);
    const isActivePlayer = game.currentPlayerId === localPlayerId;
    const mustDiscard = phase === 'discard' && game.pendingDiscard.includes(localPlayerId ?? '');
    const stealTargets: StealTarget[] =
      phase === 'steal' && isActivePlayer && localPlayerId
        ? stealVictims(board, players, board.robberLocation, localPlayerId).map((p) => ({
            id: p.id,
            name: p.name,
            color: p.color,
            cardCount: handSize(p),
          }))
        : [];

    return {
      phase,
      isActivePlayer,
      mustDiscard,
      discardCount: mustDiscard && me ? Math.floor(handSize(me) / 2) : 0,
      waitingForDiscard: players.filter((p) => game.pendingDiscard.includes(p.id)),
      stealTargets,
    };
  }, [game, board, players, localPlayerId]);
}

export type UseRobberPhaseReturn = ReturnType<typeof useRobberPhase>;
export default useRobberPhase;

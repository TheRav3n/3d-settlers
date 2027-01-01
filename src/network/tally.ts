/**
 * Counts what happens during a game, for the statistics at the end.
 *
 * The host compares the state before and after every action. The result lives
 * in the game state, so it reaches everybody and survives a change of host.
 */

import type { ResourceType } from '@/types';
import type { RootState } from '@/game/state/store';
import type { GameTally } from '@/game/state/slices/gameSlice';

const RESOURCES: ResourceType[] = ['brick', 'lumber', 'ore', 'grain', 'wool'];

export const NO_TALLY: GameTally = {
  collected: { brick: 0, lumber: 0, ore: 0, grain: 0, wool: 0 },
  trades: 0,
  devCards: 0,
  knights: 0,
  robberMoves: 0,
  seconds: 0,
};

/** Actions where cards come out of the bank for free. Trades and thefts only move them around. */
const PRODUCES = ['ROLL_DICE', 'BUILD_SETTLEMENT', 'PLAY_YEAR_OF_PLENTY'];

const tradesMade = (state: RootState) => state.players.players.reduce((sum, p) => sum + p.totalTradesMade, 0);

export function countAction(type: string, before: RootState, after: RootState): GameTally {
  const old = before.game.tally ?? NO_TALLY;
  const collected = { ...old.collected };
  // In a blind game the first cards are dealt when the island is revealed
  const revealed = !!before.board.tiles[0]?.isFog && !after.board.tiles[0]?.isFog;
  if (revealed || PRODUCES.includes(type)) {
    for (const p of after.players.players) {
      const had = before.players.players.find((x) => x.id === p.id)?.resources;
      for (const r of RESOURCES) collected[r] += Math.max(0, p.resources[r] - (had?.[r] ?? 0));
    }
  }
  return {
    ...old,
    collected,
    trades: old.trades + (tradesMade(after) > tradesMade(before) ? 1 : 0),
    devCards: old.devCards + (type === 'BUY_DEVELOPMENT_CARD' ? 1 : 0),
    knights: old.knights + (type === 'PLAY_KNIGHT' ? 1 : 0),
    robberMoves: old.robberMoves + (type === 'MOVE_ROBBER' ? 1 : 0),
  };
}

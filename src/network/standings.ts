/**
 * Keeps awards and victory points in step with the board.
 *
 * The host runs this after every action, so no single action has to remember
 * to update scores, and it always works on the state after the action.
 */

import type { AppDispatch, RootState } from '../game/state/store';
import type { AchievementState } from '../types/game';
import { setLargestArmy, setLongestRoad, setWinner } from '../game/state/slices/gameSlice';
import { updateLongestRoadLength, updatePlayer } from '../game/state/slices/playersSlice';
import { addLogEntry, createLogEntry } from '../game/state/slices/logSlice';
import { longestRoadLength } from '../utils/placement';

const MIN_ROAD = 5;
const MIN_ARMY = 3;
const AWARD_POINTS = 2;

/**
 * The holder keeps the award on a tie. If the holder no longer qualifies and
 * several others tie, nobody has it.
 */
export function awardHolder(
  current: AchievementState | null,
  values: Record<string, number>,
  minimum: number
): AchievementState | null {
  const best = Math.max(0, ...Object.values(values));
  if (best < minimum) return null;
  const leaders = Object.keys(values).filter((id) => values[id] === best);
  const holder =
    current && leaders.includes(current.playerId)
      ? current.playerId
      : leaders.length === 1
        ? leaders[0]
        : null;
  return holder ? { playerId: holder, value: best } : null;
}

export function updateStandings(getState: () => RootState, dispatch: AppDispatch): void {
  const { game, board, players } = getState();
  if (game.phase === 'ended' || game.phase === 'lobby') return;

  const roads: Record<string, number> = {};
  const armies: Record<string, number> = {};
  for (const p of players.players) {
    roads[p.id] = longestRoadLength(board, p.id);
    armies[p.id] = p.armySize;
    if (p.longestRoadLength !== roads[p.id]) {
      dispatch(updateLongestRoadLength({ playerId: p.id, length: roads[p.id] }));
    }
  }

  const announce = (
    type: 'longest-road' | 'largest-army',
    label: string,
    before: AchievementState | null,
    after: AchievementState | null
  ) => {
    if (!after || after.playerId === before?.playerId) return;
    const p = players.players.find((x) => x.id === after.playerId)!;
    dispatch(
      addLogEntry(
        createLogEntry(type, game.turn, `${p.name} now has ${label} (${after.value}).`, {
          playerId: p.id,
          playerName: p.name,
          playerColor: p.color,
          visibility: 'all',
        })
      )
    );
  };

  const road = awardHolder(game.longestRoad, roads, MIN_ROAD);
  const army = awardHolder(game.largestArmy, armies, MIN_ARMY);
  dispatch(setLongestRoad(road));
  dispatch(setLargestArmy(army));
  announce('longest-road', 'the Longest Road', game.longestRoad, road);
  announce('largest-army', 'the Largest Army', game.largestArmy, army);

  const totals: Record<string, number> = {};
  for (const p of players.players) {
    const visible =
      board.buildings
        .filter((b) => b.playerId === p.id)
        .reduce((sum, b) => sum + (b.type === 'city' ? 2 : 1), 0) +
      (road?.playerId === p.id ? AWARD_POINTS : 0) +
      (army?.playerId === p.id ? AWARD_POINTS : 0);
    if (p.victoryPoints !== visible) {
      dispatch(updatePlayer({ playerId: p.id, updates: { victoryPoints: visible } }));
    }
    // Point cards stay secret until they win the game
    totals[p.id] = visible + p.developmentCards.filter((c) => c.type === 'victoryPoint').length;
  }

  // A player can only win during their own turn
  const active = game.currentPlayerId;
  const isSetup = game.phase.startsWith('setup-');
  if (active && !isSetup && totals[active] >= game.settings.victoryPoints) {
    dispatch(setWinner({ winnerId: active, finalScores: totals }));
  }
}

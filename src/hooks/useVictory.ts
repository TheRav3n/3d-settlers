/**
 * useVictory Hook - Victory state and navigation for end game
 *
 * Provides:
 * - Victory detection and winner info
 * - Final scores and rankings
 * - VP breakdown for each player
 * - Navigation callbacks (return to lobby, create new room)
 */

import { useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePartyConnection } from '../network/hooks';
import { useAppSelector } from './useAppSelector';
import { useAppDispatch } from './useAppDispatch';
import {
  selectPhase,
  selectDiceCounts,
  selectTally,
  selectWinnerId,
  selectFinalScores,
  selectLongestRoad,
  selectLargestArmy,
} from '../game/state/slices/gameSlice';
import { selectPlayers } from '../game/state/slices/playersSlice';
import { selectBuildings } from '../game/state/slices/boardSlice';
import { NO_TALLY } from '../network/tally';
import { resetStats } from '../game/state/slices/statsSlice';
import type { Player, PlayerColor, Building } from '../types';
import type { VPBreakdown, GameStats } from '../game/engine/statsTracker';
import type { VictoryPlayer } from '../components/overlays/VictoryScreen';

/**
 * Return type for useVictory hook
 */
export interface UseVictoryReturn {
  /** Whether the game has ended */
  isGameOver: boolean;
  /** Whether the victory screen should be shown */
  showVictoryScreen: boolean;
  /** The winning player (if game is over) */
  winner: VictoryPlayer | null;
  /** All players with their final scores and VP breakdown */
  finalPlayers: VictoryPlayer[];
  /** Final scores by player ID */
  finalScores: Record<string, number>;
  /** Complete game statistics for victory screen */
  gameStats: GameStats;
  /** Navigate back to lobby */
  returnToLobby: () => void;
  /** Create a new game room */
  createNewRoom: () => void;
}

/**
 * Calculate VP breakdown for a player
 */
function calculateVPBreakdown(
  player: Player,
  buildings: Building[],
  longestRoadHolderId: string | null,
  largestArmyHolderId: string | null
): VPBreakdown {
  const playerId = player.id;

  // Count settlements
  const settlements = buildings.filter(
    (b) => b.playerId === playerId && b.type === 'settlement'
  );
  const settlementCount = settlements.length;

  // Count cities
  const cities = buildings.filter(
    (b) => b.playerId === playerId && b.type === 'city'
  );
  const cityCount = cities.length;

  // Check for longest road
  const hasLongestRoad = longestRoadHolderId === playerId;

  // Check for largest army
  const hasLargestArmy = largestArmyHolderId === playerId;

  // Count VP cards
  const vpCards = player.developmentCards.filter(
    (c) => c.type === 'victoryPoint' && !c.isPlayed
  );
  const vpCardCount = vpCards.length;

  // Count metropolises
  const metropolises = cities.filter((c) => c.hasMetropolis);
  const metropolisCount = metropolises.length;

  const total =
    settlementCount +
    cityCount * 2 +
    (hasLongestRoad ? 2 : 0) +
    (hasLargestArmy ? 2 : 0) +
    vpCardCount +
    metropolisCount * 2;

  return {
    settlements: settlementCount,
    settlementCount,
    cities: cityCount * 2,
    cityCount,
    longestRoad: hasLongestRoad ? 2 : 0,
    largestArmy: hasLargestArmy ? 2 : 0,
    victoryPointCards: vpCardCount,
    vpCardCount,
    metropolis: metropolisCount * 2,
    metropolisCount,
    total,
  };
}

/**
 * Hook for accessing victory state and navigation
 */
export function useVictory(): UseVictoryReturn {
  const dispatch = useAppDispatch();
  const { leaveRoom } = usePartyConnection();
  // Note: useNavigate may not be available if not using react-router
  // In that case, we'll provide a fallback
  let navigate: ((path: string) => void) | null = null;
  try {
    navigate = useNavigate();
  } catch {
    // Not in a router context
  }

  // Select game state
  const phase = useAppSelector(selectPhase);
  const rollCounts = useAppSelector(selectDiceCounts);
  const winnerId = useAppSelector(selectWinnerId);
  const storeScores = useAppSelector(selectFinalScores);
  const players = useAppSelector(selectPlayers);
  const buildings = useAppSelector(selectBuildings);
  const longestRoad = useAppSelector(selectLongestRoad);
  const largestArmy = useAppSelector(selectLargestArmy);

  const tally = useAppSelector(selectTally) ?? NO_TALLY;

  // Determine if game is over
  const isGameOver = phase === 'ended';
  const showVictoryScreen = isGameOver && winnerId !== null;

  // Calculate final scores if not already set
  const finalScores = useMemo(() => {
    if (storeScores) return storeScores;

    const scores: Record<string, number> = {};
    players.forEach((player) => {
      const breakdown = calculateVPBreakdown(
        player,
        buildings,
        longestRoad?.playerId || null,
        largestArmy?.playerId || null
      );
      scores[player.id] = breakdown.total;
    });
    return scores;
  }, [storeScores, players, buildings, longestRoad, largestArmy]);

  // Build victory players array
  const finalPlayers: VictoryPlayer[] = useMemo(() => {
    return players.map((player) => ({
      id: player.id,
      name: player.name,
      color: player.color,
      victoryPoints: finalScores[player.id] || 0,
      vpBreakdown: calculateVPBreakdown(
        player,
        buildings,
        longestRoad?.playerId || null,
        largestArmy?.playerId || null
      ),
    }));
  }, [players, finalScores, buildings, longestRoad, largestArmy]);

  // Get winner
  const winner = useMemo<VictoryPlayer | null>(() => {
    if (!winnerId) return null;
    return finalPlayers.find((p) => p.id === winnerId) || null;
  }, [winnerId, finalPlayers]);

  const gameStats: GameStats = useMemo(() => {
    const rolls = Object.entries(rollCounts).map(([value, count]) => ({ value: Number(value), count }));
    return {
      totalTurns: rolls.reduce((sum, r) => sum + r.count, 0),
      diceRolls: rollCounts,
      mostCommonRoll: rolls.reduce((best, r) => (r.count > best.count ? r : best), { value: 7, count: 0 }),
      resourcesCollected: tally.collected,
      tradesCompleted: tally.trades,
      developmentCardsBought: tally.devCards,
      knightsPlayed: tally.knights,
      robberMoves: tally.robberMoves,
      gameDuration: tally.seconds,
      longestRoadLength: longestRoad?.value ?? 0,
    };
  }, [rollCounts, tally, longestRoad]);

  // Navigation callbacks
  const returnToLobby = useCallback(() => {
    leaveRoom();
    dispatch(resetStats());

    // Navigate to lobby
    if (navigate) {
      navigate('/');
    } else {
      // Fallback: reload the page
      window.location.href = '/';
    }
  }, [dispatch, leaveRoom, navigate]);

  const createNewRoom = useCallback(() => {
    leaveRoom();
    dispatch(resetStats());

    // Navigate to create room
    if (navigate) {
      navigate('/create');
    } else {
      // Fallback: reload to create page
      window.location.href = '/create';
    }
  }, [dispatch, leaveRoom, navigate]);

  return {
    isGameOver,
    showVictoryScreen,
    winner,
    finalPlayers,
    finalScores,
    gameStats,
    returnToLobby,
    createNewRoom,
  };
}

export default useVictory;

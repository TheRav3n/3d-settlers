/**
 * useGameBoard - what the board shows and what can be clicked on it.
 *
 * The highlighted spots come from the same rules the host checks against
 * (utils/placement), so everything that lights up can actually be used.
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useAppDispatch, useAppSelector } from '@/hooks';
import {
  clearSelectedAction,
  selectBuildMode,
  selectBuildings,
  selectCurrentPlayer,
  selectCurrentPlayerId,
  selectGameSettings,
  selectLastPlacedSettlement,
  selectLocalPlayerId,
  selectPhase,
  selectPlayers,
  selectPorts,
  selectRoads,
  selectRobberLocation,
  selectTiles,
  setBuildMode,
} from '@/game/state';
import { useGameActions } from '@/network/hooks/useGameActions';
import type { BuildMode } from '@/game/state/slices/uiSlice';
import type { EdgeCoord, HexCoord, VertexCoord } from '@/types/coordinates';
import {
  validCities,
  validRoads,
  validRobberHexes as robberHexes,
  validSettlements,
  validSetupRoads,
  validSetupSettlements,
} from '@/utils/placement';

/** What the player could build right now, going by turn, cards and pieces left. */
export type Affordable = Record<'road' | 'settlement' | 'city', boolean>;

/** Long enough that a double click doesn't also turn the new settlement into a city */
const QUICK_PAUSE_MS = 700;

/** With `quick`, everything affordable can be built by clicking the board directly. */
export function useGameBoard(quick: Affordable) {
  const dispatch = useAppDispatch();
  const tiles = useAppSelector(selectTiles);
  const buildings = useAppSelector(selectBuildings);
  const roads = useAppSelector(selectRoads);
  const ports = useAppSelector(selectPorts);
  const robberLocation = useAppSelector(selectRobberLocation);
  const buildMode = useAppSelector(selectBuildMode);
  const phase = useAppSelector(selectPhase);
  const players = useAppSelector(selectPlayers);
  const settings = useAppSelector(selectGameSettings);
  const currentPlayerId = useAppSelector(selectCurrentPlayerId);
  const localPlayerId = useAppSelector(selectLocalPlayerId);
  const lastPlacedSettlement = useAppSelector(selectLastPlacedSettlement);
  const currentPlayer = useAppSelector(selectCurrentPlayer);
  const { buildSettlement, buildCity, buildRoad, moveRobber } = useGameActions();

  const isMyTurn = !!localPlayerId && currentPlayerId === localPlayerId;
  const board = useMemo(() => ({ tiles, buildings, roads }), [tiles, buildings, roads]);

  const spots = useMemo(() => {
    const none = {
      settlements: [] as VertexCoord[],
      cities: [] as VertexCoord[],
      roads: [] as EdgeCoord[],
      robber: [] as HexCoord[],
    };
    if (!isMyTurn || !localPlayerId) return none;

    if (phase.startsWith('setup-settlement')) {
      return { ...none, settlements: validSetupSettlements(board) };
    }
    if (phase.startsWith('setup-road')) {
      return {
        ...none,
        roads: lastPlacedSettlement ? validSetupRoads(board, lastPlacedSettlement) : [],
      };
    }
    if (phase === 'road-building') return { ...none, roads: validRoads(board, localPlayerId) };
    if (phase === 'robber-move') {
      return {
        ...none,
        robber: robberHexes(
          board,
          players,
          robberLocation,
          localPlayerId,
          settings.friendlyRobber
        ),
      };
    }
    if (phase !== 'main') return none;
    if (buildMode === 'settlement') {
      return { ...none, settlements: validSettlements(board, localPlayerId) };
    }
    if (buildMode === 'city') return { ...none, cities: validCities(board, localPlayerId) };
    if (buildMode === 'road') return { ...none, roads: validRoads(board, localPlayerId) };
    return {
      ...none,
      settlements: quick.settlement ? validSettlements(board, localPlayerId) : [],
      cities: quick.city ? validCities(board, localPlayerId) : [],
      roads: quick.road ? validRoads(board, localPlayerId) : [],
    };
  }, [
    isMyTurn, localPlayerId, phase, board, lastPlacedSettlement, players, robberLocation,
    settings.friendlyRobber, buildMode, quick.road, quick.settlement, quick.city,
  ]);
  const quietSpots = phase === 'main' && buildMode === 'none';

  // A build mode left over from last turn shouldn't surprise anybody
  useEffect(() => {
    if (buildMode !== 'none' && (!isMyTurn || phase !== 'main')) dispatch(clearSelectedAction());
  }, [buildMode, isMyTurn, phase, dispatch]);

  const cancelBuildMode = useCallback(() => dispatch(clearSelectedAction()), [dispatch]);

  const lastPlaced = useRef(0);
  const place = useCallback(
    (build: () => void) => {
      const now = Date.now();
      if (quietSpots && now - lastPlaced.current < QUICK_PAUSE_MS) return;
      lastPlaced.current = now;
      build();
      cancelBuildMode();
    },
    [quietSpots, cancelBuildMode]
  );
  const handlePlaceSettlement = useCallback(
    (vertex: VertexCoord) => place(() => buildSettlement(vertex)),
    [buildSettlement, place]
  );
  const handlePlaceCity = useCallback(
    (vertex: VertexCoord) => place(() => buildCity(vertex)),
    [buildCity, place]
  );
  const handlePlaceRoad = useCallback(
    (edge: EdgeCoord) => place(() => buildRoad(edge)),
    [buildRoad, place]
  );
  const handleSetBuildMode = useCallback(
    (mode: BuildMode) => dispatch(setBuildMode(mode)),
    [dispatch]
  );

  return {
    tiles,
    buildings,
    roads,
    ports,
    robberLocation,
    currentPlayerColor: currentPlayer?.color,
    buildMode,
    validSettlementVertices: spots.settlements,
    validCityVertices: spots.cities,
    validRoadEdges: spots.roads,
    validRobberHexes: spots.robber,
    quietSpots,
    handlePlaceSettlement,
    handlePlaceCity,
    handlePlaceRoad,
    handleMoveRobber: moveRobber,
    setBuildMode: handleSetBuildMode,
    cancelBuildMode,
    isMyTurn,
    disabled: !isMyTurn || phase === 'ended' || phase === 'lobby',
  };
}

export type UseGameBoardReturn = ReturnType<typeof useGameBoard>;
export default useGameBoard;

/**
 * usePartyConnection - joining, leaving and starting a room from React.
 *
 * What the room sends is handled once, in peerManager; this hook only follows
 * the connection itself.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { store, type AppDispatch, type RootState } from '@/game/state/store';
import type { LobbyPlayer } from '@/types/network';
import type { GameSettings } from '@/types/game';
import {
  resetLobby,
  setConnectionStatus,
  setErrorMessage,
  setLocalPlayer,
  setRoomCode,
} from '@/game/state/slices/lobbySlice';
import { resetGame } from '@/game/state/slices/gameSlice';
import { resetPlayers } from '@/game/state/slices/playersSlice';
import { resetBoard } from '@/game/state/slices/boardSlice';
import { clearAllOffers } from '@/game/state/slices/tradeSlice';
import { syncLog } from '@/game/state/slices/logSlice';
import { partyClient, type ConnectionState } from '../partyClient';
import { hostManager } from '../hostManager';
import '../peerManager';
import { generateRoomCode } from '../constants';

export interface UsePartyConnectionReturn {
  connectionState: ConnectionState;
  isConnected: boolean;
  isConnecting: boolean;
  isHost: boolean;
  roomCode: string | null;
  playerId: string | null;
  players: LobbyPlayer[];
  error: string | null;
  createRoom: (
    playerName: string,
    roomCode?: string,
    settings?: Partial<GameSettings>
  ) => Promise<string>;
  joinRoom: (roomCode: string, playerName: string) => Promise<void>;
  leaveRoom: () => void;
  reconnect: () => Promise<boolean>;
  startGame: () => void;
}

/** Forget everything about the previous room in this tab. */
function clearRoomState() {
  hostManager.stop();
  const { dispatch } = store;
  dispatch(resetLobby());
  dispatch(resetGame());
  dispatch(resetPlayers());
  dispatch(resetBoard());
  dispatch(clearAllOffers());
  dispatch(syncLog({ log: [], chat: [] }));
}

export function usePartyConnection(): UsePartyConnectionReturn {
  const dispatch = useDispatch<AppDispatch>();
  const { players, localPlayerId, isHost, roomCode, errorMessage } = useSelector(
    (state: RootState) => state.lobby
  );
  const [connectionState, setConnectionState] = useState<ConnectionState>(
    () => partyClient.connectionState
  );

  useEffect(() => {
    const follow = () => {
      const state = partyClient.connectionState;
      setConnectionState(state);
      dispatch(setConnectionStatus(state === 'reconnecting' ? 'connecting' : state));
    };
    const type = 'CONNECTION_STATE_CHANGE';
    partyClient.on(type as never, follow);
    return () => partyClient.off(type, follow);
  }, [dispatch]);

  // A room is created by being the first to join it
  const joinRoom = useCallback(
    async (code: string, playerName: string) => {
      partyClient.disconnect();
      clearRoomState();
      dispatch(setConnectionStatus('connecting'));
      dispatch(setRoomCode(code.toUpperCase()));
      try {
        await partyClient.connect(code, playerName);
        dispatch(
          setLocalPlayer({ playerId: partyClient.playerId ?? '', isHost: partyClient.isHost })
        );
        dispatch(setConnectionStatus('connected'));
      } catch (error) {
        dispatch(setErrorMessage(error instanceof Error ? error.message : 'Failed to join room'));
        throw error;
      }
    },
    [dispatch]
  );

  const createRoom = useCallback(
    async (playerName: string, code?: string, settings?: Partial<GameSettings>) => {
      const newCode = code?.toUpperCase() || generateRoomCode();
      await joinRoom(newCode, playerName);
      if (settings && partyClient.isHost) {
        partyClient.send({ type: 'UPDATE_SETTINGS', settings } as never);
      }
      return newCode;
    },
    [joinRoom]
  );

  const leaveRoom = useCallback(() => {
    partyClient.disconnect();
    clearRoomState();
  }, []);

  const reconnect = useCallback(async () => {
    if (!roomCode) return false;
    try {
      await partyClient.reconnect(roomCode);
      return true;
    } catch {
      return false;
    }
  }, [roomCode]);

  const startGame = useCallback(() => {
    if (partyClient.isConnected) partyClient.send({ type: 'START_GAME' } as never);
  }, []);

  return useMemo(
    () => ({
      connectionState,
      isConnected: connectionState === 'connected',
      isConnecting: connectionState === 'connecting' || connectionState === 'reconnecting',
      isHost,
      roomCode,
      playerId: localPlayerId,
      players,
      error: errorMessage,
      createRoom,
      joinRoom,
      leaveRoom,
      reconnect,
      startGame,
    }),
    [
      connectionState, isHost, roomCode, localPlayerId, players, errorMessage,
      createRoom, joinRoom, leaveRoom, reconnect, startGame,
    ]
  );
}

export default usePartyConnection;

/**
 * PeerManager - keeps this client's store in step with the room.
 *
 * Handles everything the room sends, for hosts and other players alike, and
 * sends this player's actions to the host.
 */

import { store } from '@/game/state/store';
import { syncBoard } from '@/game/state/slices/boardSlice';
import { syncGame } from '@/game/state/slices/gameSlice';
import {
  setErrorMessage,
  setLocalPlayerId,
  startGame,
  syncLobbyState,
  transferHost,
  type LobbySettings,
} from '@/game/state/slices/lobbySlice';
import { addChatMessage, syncLog } from '@/game/state/slices/logSlice';
import { syncPlayers } from '@/game/state/slices/playersSlice';
import { syncOffers } from '@/game/state/slices/tradeSlice';
import { addToast } from '@/game/state/slices/uiSlice';
import { hostManager, type SyncedState } from './hostManager';
import { partyClient } from './partyClient';

/* eslint-disable @typescript-eslint/no-explicit-any */

const fromServerSettings = (s: any): LobbySettings => ({
  mode: s.mode,
  playerCount: s.maxPlayers,
  victoryPoints: s.victoryPoints,
  turnTimer: s.turnTimer,
  discardLimit: s.discardLimit,
  friendlyRobber: s.friendlyRobber,
  hideBankCards: s.hideBankCards ?? false,
  randomTurnOrder: s.randomTurnOrder ?? true,
  blind: s.blind ?? false,
  mapType: s.mapType ?? 'random',
  customBoard: s.customBoard,
});

class PeerManager {
  private version = 0;

  constructor() {
    const on = (type: string, handler: (message: any) => void) =>
      partyClient.on(type as never, handler);

    on('WELCOME', (m) => {
      this.version = 0;
      store.dispatch(setLocalPlayerId(m.playerId));
      this.syncRole();
      // Back after a dropped connection: catch the others up
      if (hostManager.isHost) hostManager.broadcastState();
    });

    on('LOBBY_STATE', ({ state }) => {
      store.dispatch(
        syncLobbyState({
          roomCode: state.roomCode,
          players: state.players,
          settings: fromServerSettings(state.settings),
          gameStarted: store.getState().lobby.gameStarted,
        })
      );
    });

    on('GAME_STATE', ({ state }) => this.apply(state));

    on('GAME_STARTED', ({ turnOrder, resumed }) => {
      if (resumed) this.syncRole();
      else if (partyClient.isHost) hostManager.startGame(turnOrder ?? []);
      store.dispatch(startGame());
    });

    on('HOST_MIGRATED', ({ newHostId, newHostName }) => {
      store.dispatch(transferHost(newHostId));
      this.version = 0;
      this.syncRole();
      if (store.getState().lobby.gameStarted) {
        const isMe = newHostId === partyClient.playerId;
        store.dispatch(
          addToast({ message: `${isMe ? 'You are' : `${newHostName} is`} now the host`, type: 'info' })
        );
      }
    });

    on('PLAYER_CONNECTED', (m) => hostManager.setConnected(m.playerId, true));
    on('PLAYER_DISCONNECTED', (m) => hostManager.setConnected(m.playerId, false));

    on('ACTION_RESULT', (m) => {
      if (!m.success) {
        store.dispatch(addToast({ message: m.error || 'That is not possible', type: 'warning' }));
      }
    });

    on('ERROR', (m) => {
      if (partyClient.isConnected) store.dispatch(addToast({ message: m.message, type: 'error' }));
      else store.dispatch(setErrorMessage(m.message));
    });

    on('CHAT_BROADCAST', (m) => {
      store.dispatch(
        addChatMessage({
          id: `chat-${m.timestamp}-${m.from}`,
          playerId: m.from,
          playerName: m.fromName,
          playerColor: m.fromColor ?? 'white',
          message: m.text,
          timestamp: m.timestamp,
        } as any)
      );
    });
  }

  sendAction(action: { type: string }): void {
    if (!partyClient.isConnected) {
      store.dispatch(addToast({ message: 'Reconnecting – try again in a moment', type: 'warning' }));
      return;
    }
    partyClient.send({ type: 'GAME_ACTION', action } as never);
  }

  requestSync(): void {
    if (partyClient.isConnected) partyClient.send({ type: 'REQUEST_STATE' } as never);
  }

  /** Start or stop running the rules here when the room hands over the host role. */
  private syncRole(): void {
    const inGame = store.getState().game.phase !== 'lobby';
    if (partyClient.isHost && inGame && !hostManager.isHost) hostManager.resume(this.version);
    else if (!partyClient.isHost && hostManager.isHost) hostManager.stop();
  }

  private apply(state: SyncedState): void {
    // The host's own store is always newer than what the room sends back
    if (hostManager.isHost || !state?.game || state.version <= this.version) return;
    this.version = state.version;

    const { dispatch } = store;
    dispatch(syncBoard(state.board));
    dispatch(syncPlayers({ players: state.players.players, turnOrder: state.players.turnOrder }));
    dispatch(syncOffers(state.offers));
    const { chat } = store.getState().log;
    dispatch(syncLog({ log: state.log, chat: chat.length ? chat : state.chat }));
    dispatch(syncGame(state.game));
  }
}

export const peerManager = new PeerManager();
export default peerManager;

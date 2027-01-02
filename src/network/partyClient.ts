/**
 * PartyClient - this tab's connection to its room.
 *
 * PartySocket reopens the socket by itself when the connection drops. Every
 * time it opens we join again with our session token, and the room gives us
 * our old seat back.
 */

import PartySocket from 'partysocket';
import type { ClientMessage, HostMessage, ServerMessage } from '@/types/network';
import {
  clearRoomSession,
  getPlayerColor,
  getPlayerName,
  getSessionToken,
  saveSessionOnJoin,
  setPlayerColor,
  setSessionToken,
} from './session';
import { CONNECTION_TIMEOUT_MS, PARTYKIT_HOST, PARTYKIT_PARTY, PING_INTERVAL_MS } from './constants';

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
export type MessageHandler<T extends HostMessage | ServerMessage = HostMessage | ServerMessage> = (
  data: T
) => void;

// Answered by the platform without waking the room, so it has to match exactly
const PING = '{"type":"PING"}';

class PartyClient {
  private socket: PartySocket | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private handlers = new Map<string, Set<(data: any) => void>>();
  private state: ConnectionState = 'disconnected';
  private ping: ReturnType<typeof setInterval> | null = null;
  private joining: { resolve: () => void; reject: (error: Error) => void } | null = null;
  private _roomCode: string | null = null;
  private _playerId: string | null = null;
  private _isHost = false;

  get isConnected() {
    return this.state === 'connected';
  }
  get connectionState() {
    return this.state;
  }
  get roomCode() {
    return this._roomCode;
  }
  get playerId() {
    return this._playerId;
  }
  get isHost() {
    return this._isHost;
  }

  /** Join a room. Rejects with the room's reason if it turns us away. */
  connect(roomCode: string, playerName: string): Promise<void> {
    if (this.socket) this.disconnect();
    this._roomCode = roomCode.toUpperCase();
    this.setState('connecting');

    const socket = new PartySocket({
      host: PARTYKIT_HOST,
      protocol: window.location.protocol === 'https:' ? 'wss' : 'ws',
      party: PARTYKIT_PARTY,
      room: this._roomCode,
    });
    this.socket = socket;

    socket.addEventListener('open', () => {
      socket.send(
        JSON.stringify({
          type: 'JOIN_ROOM',
          playerName,
          sessionToken: getSessionToken(),
          color: getPlayerColor(),
        })
      );
    });
    socket.addEventListener('message', (event) => {
      if (this.socket === socket) this.receive(event.data as string, playerName);
    });
    socket.addEventListener('close', () => {
      if (this.socket !== socket) return;
      this.stopPing();
      if (this.state === 'connected') this.setState('reconnecting');
    });

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => this.giveUp('Could not reach the game server'),
        CONNECTION_TIMEOUT_MS
      );
      this.joining = {
        resolve: () => {
          clearTimeout(timeout);
          resolve();
        },
        reject: (error) => {
          clearTimeout(timeout);
          reject(error);
        },
      };
    });
  }

  /** Try again right away, e.g. from the "connection lost" screen. */
  reconnect(roomCode: string): Promise<void> {
    if (this.socket && this._roomCode === roomCode.toUpperCase()) {
      if (!this.isConnected) this.socket.reconnect();
      return Promise.resolve();
    }
    return this.connect(roomCode, getPlayerName() || 'Player');
  }

  /** Leave the room for good. */
  disconnect(): void {
    if (this.isConnected) this.send({ type: 'LEAVE_ROOM' });
    this.close();
    clearRoomSession();
  }

  send(message: ClientMessage): void {
    if (!this.socket || !this.isConnected) throw new Error('Not connected to server');
    this.socket.send(JSON.stringify(message));
    // Only what they chose: a color they got because theirs was taken doesn't replace it
    if (message.type === 'SELECT_COLOR') setPlayerColor(message.color);
  }

  on<T extends (HostMessage | ServerMessage)['type']>(
    type: T,
    handler: (data: Extract<HostMessage | ServerMessage, { type: T }>) => void
  ): void {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type)!.add(handler);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  off(type: string, handler: (data: any) => void): void {
    this.handlers.get(type)?.delete(handler);
  }

  // ---------------------------------------------------------------------------

  private receive(data: string, playerName: string): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let message: any;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }

    switch (message.type) {
      case 'WELCOME':
        this._playerId = message.playerId;
        this._isHost = message.isHost;
        setSessionToken(message.sessionToken);
        saveSessionOnJoin(message.playerId, this._roomCode!, playerName);
        this.setState('connected');
        this.startPing();
        this.joining?.resolve();
        this.joining = null;
        break;

      case 'LOBBY_STATE':
        this._isHost = message.state.hostId === this._playerId;
        if (!getPlayerColor()) {
          const me = message.state.players.find((p: { id: string }) => p.id === this._playerId);
          if (me?.color) setPlayerColor(me.color);
        }
        break;

      case 'HOST_MIGRATED':
        this._isHost = message.newHostId === this._playerId;
        break;

      case 'ERROR':
        if (this.joining || message.code === 'KICKED' || !this.isConnected) {
          this.emit(message);
          this.giveUp(message.message);
          return;
        }
        break;
    }
    this.emit(message);
  }

  private giveUp(reason: string): void {
    const { joining } = this;
    this.joining = null;
    this.close();
    joining?.reject(new Error(reason));
  }

  private close(): void {
    this.stopPing();
    const { socket } = this;
    this.socket = null;
    socket?.close();
    this._playerId = null;
    this._roomCode = null;
    this._isHost = false;
    this.setState('disconnected');
  }

  private startPing(): void {
    this.stopPing();
    this.ping = setInterval(() => this.isConnected && this.socket?.send(PING), PING_INTERVAL_MS);
  }

  private stopPing(): void {
    if (this.ping) clearInterval(this.ping);
    this.ping = null;
  }

  private setState(state: ConnectionState): void {
    if (this.state === state) return;
    this.state = state;
    this.emit({ type: 'CONNECTION_STATE_CHANGE', state });
  }

  private emit(message: { type: string; [key: string]: unknown }): void {
    // Copied first, since a handler may remove itself
    for (const handler of [...(this.handlers.get(message.type) ?? [])]) {
      try {
        handler(message);
      } catch (error) {
        console.error(`Handling ${message.type} failed`, error);
      }
    }
  }
}

export const partyClient = new PartyClient();
export default partyClient;

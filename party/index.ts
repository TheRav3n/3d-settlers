/// <reference types="@cloudflare/workers-types" />
/**
 * Game server: one Durable Object per room.
 *
 * The room owns seats, the lobby and message routing. The rules run in the
 * host player's browser (see src/network/hostManager.ts):
 *
 *   player --GAME_ACTION--> room --> host --GAME_STATE--> room --> everyone else
 *
 * Seats and the latest game state are kept in storage, so a room survives
 * deploys, hibernation and everybody reloading at once. Between messages the
 * room hibernates: sockets stay open without the object running.
 */

import { Server, routePartykitRequest } from 'partyserver';
import type { Connection } from 'partyserver';
import {
  MAX_PLAYERS,
  MIN_PLAYERS,
  RECONNECT_TIMEOUT_MS,
  ROOM_EXPIRATION_MS,
} from './types';
import type {
  ClientMessage,
  GameSettings,
  LobbyState,
  PlayerColor,
  PlayerConnection,
  ServerMessage,
} from './types';
import {
  generatePlayerId,
  generateSessionToken,
  parseMessage,
  shuffle,
  validatePlayerName,
} from './utils';
import { withPreview } from './preview';

const ALL_PLAYER_COLORS: PlayerColor[] = [
  'red', 'blue', 'orange', 'white', 'green', 'purple',
  'black', 'bronze', 'gold', 'silver', 'pink', 'mysticblue',
];

const DEFAULT_GAME_SETTINGS: GameSettings = {
  mode: 'base',
  maxPlayers: 4,
  victoryPoints: 10,
  turnTimer: 90,
  discardLimit: 7,
  mapType: 'random',
  friendlyRobber: false,
  hideBankCards: false,
  randomTurnOrder: true,
  blind: false,
};

const MAX_CUSTOM_TILES = 60;
const MAX_CHAT_LENGTH = 500;
/** Once somebody has left for good, the others have this long to come back to the game */
const ABANDONED_AFTER_MS = 5 * 60 * 1000;

interface Room {
  hostId: string | null;
  players: PlayerConnection[];
  gameStarted: boolean;
  turnOrder: string[];
  joinCounter: number;
  settings: GameSettings;
  /** When the last player disconnected, or null while someone is here */
  emptySince: number | null;
}

type SeatState = { playerId?: string };

type Env = {
  Game: DurableObjectNamespace<OpenCatanServer>;
  ASSETS?: Fetcher;
};

const newRoom = (): Room => ({
  hostId: null,
  players: [],
  gameStarted: false,
  turnOrder: [],
  joinCounter: 0,
  settings: { ...DEFAULT_GAME_SETTINGS },
  emptySince: null,
});

/** Keeps only known settings with sane values; anything else is ignored. */
function cleanSettings(current: GameSettings, input: Partial<GameSettings>): GameSettings {
  const next = { ...current };
  const int = (value: unknown, min: number, max: number, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value)
      ? Math.min(max, Math.max(min, Math.round(value)))
      : fallback;
  const bool = (value: unknown, fallback: boolean) =>
    typeof value === 'boolean' ? value : fallback;

  next.maxPlayers = int(input.maxPlayers, MIN_PLAYERS, MAX_PLAYERS, current.maxPlayers);
  next.victoryPoints = int(input.victoryPoints, 3, 20, current.victoryPoints);
  next.turnTimer = input.turnTimer === 0 ? 0 : int(input.turnTimer, 15, 300, current.turnTimer);
  next.discardLimit =
    input.discardLimit === 0 ? 0 : int(input.discardLimit, 5, 25, current.discardLimit);
  next.friendlyRobber = bool(input.friendlyRobber, current.friendlyRobber);
  next.hideBankCards = bool(input.hideBankCards, current.hideBankCards);
  next.randomTurnOrder = bool(input.randomTurnOrder, current.randomTurnOrder);
  next.blind = bool(input.blind, current.blind ?? false);
  if (['duel', 'random', 'expansion', 'custom'].includes(input.mapType as string)) {
    next.mapType = input.mapType as string;
  }
  if (Array.isArray(input.customBoard) && input.customBoard.length <= MAX_CUSTOM_TILES) {
    next.customBoard = input.customBoard
      .filter((t) => t && Number.isInteger(t.q) && Number.isInteger(t.r) && typeof t.t === 'string')
      .map((t) => ({
        q: t.q,
        r: t.r,
        t: t.t.slice(0, 16),
        ...(Number.isInteger(t.n) ? { n: t.n } : {}),
      }));
  }
  return next;
}

export class OpenCatanServer extends Server<Env> {
  static options = { hibernate: true };

  private room: Room = newRoom();

  async onStart() {
    this.room = (await this.ctx.storage.get<Room>('room')) ?? newRoom();
    // Keep-alive pings are answered without waking the room up
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair('{"type":"PING"}', '{"type":"PONG"}')
    );
  }

  async onMessage(conn: Connection<SeatState>, raw: string) {
    const message = parseMessage<ClientMessage>(raw);
    if (!message || typeof message.type !== 'string') {
      return this.fail(conn, 'INVALID_MESSAGE', 'Invalid message format');
    }

    if (message.type === 'JOIN_ROOM') {
      return this.join(conn, message.playerName, message.sessionToken, message.color);
    }
    if (message.type === 'PING') return this.send(conn, { type: 'PONG' });

    const player = this.playerOf(conn);
    if (!player) return this.fail(conn, 'NOT_JOINED', 'Not joined to room');
    const isHost = player.id === this.room.hostId;

    // --- During the game ---------------------------------------------------
    switch (message.type) {
      case 'GAME_ACTION': {
        if (!this.room.gameStarted || isHost) return;
        const host = this.connectionOf(this.room.hostId);
        if (!host) return this.fail(conn, 'HOST_DISCONNECTED', 'Waiting for the host to return');
        // The room decides who the action is from, so it can't be spoofed
        return this.send(host, {
          type: 'GAME_ACTION',
          action: { ...message.action, playerId: player.id },
        });
      }

      case 'GAME_STATE':
        if (!isHost || !this.room.gameStarted) return;
        this.broadcastMessage({ type: 'GAME_STATE', state: message.state }, conn.id);
        await this.ctx.storage.put('game', message.state);
        return;

      case 'ACTION_RESULT': {
        const target = isHost && this.connectionOf(message.toPlayerId);
        if (target) {
          this.send(target, {
            type: 'ACTION_RESULT',
            success: message.success,
            error: message.error,
            actionType: message.actionType,
          });
        }
        return;
      }

      case 'REQUEST_STATE': {
        const state = await this.ctx.storage.get('game');
        if (state) this.send(conn, { type: 'GAME_STATE', state });
        return;
      }

      case 'CHAT_MESSAGE': {
        const text = String(message.text ?? '').trim().slice(0, MAX_CHAT_LENGTH);
        if (!text) return;
        return this.broadcastMessage({
          type: 'CHAT_BROADCAST',
          from: player.id,
          fromName: player.name,
          fromColor: player.color,
          text,
          timestamp: Date.now(),
        });
      }

      case 'LEAVE_ROOM':
        player.hasLeft = true;
        await this.vacate(player, conn, !this.room.gameStarted);
        conn.setState({});
        conn.close(1000, 'Left');
        return;
    }

    // --- Lobby only --------------------------------------------------------
    if (this.room.gameStarted) return;

    switch (message.type) {
      case 'SELECT_COLOR':
        if (!ALL_PLAYER_COLORS.includes(message.color)) return;
        if (this.room.players.some((p) => p.id !== player.id && p.color === message.color)) {
          return this.fail(conn, 'COLOR_TAKEN', 'Color already taken');
        }
        player.color = message.color;
        player.isReady = false;
        break;

      case 'MARK_READY':
        player.isReady = player.color !== null;
        break;

      case 'UNMARK_READY':
        player.isReady = false;
        break;

      case 'UPDATE_SETTINGS':
        if (!isHost) return this.fail(conn, 'NOT_HOST', 'Only the host can change settings');
        this.room.settings = cleanSettings(this.room.settings, message.settings ?? {});
        break;

      case 'KICK_PLAYER': {
        if (!isHost || message.playerId === player.id) return;
        const target = this.room.players.find((p) => p.id === message.playerId);
        if (!target) return;
        const socket = this.connectionOf(target.id);
        await this.vacate(target, socket, true);
        if (socket) {
          this.fail(socket, 'KICKED', 'The host removed you from the room');
          socket.setState({});
          socket.close(1000, 'Kicked');
        }
        return;
      }

      case 'START_GAME':
        return this.start(conn, isHost);

      default:
        return this.fail(conn, 'UNKNOWN_MESSAGE_TYPE', 'Unknown message type');
    }

    await this.save();
    this.broadcastLobby();
  }

  async onClose(conn: Connection<SeatState>) {
    const player = this.playerOf(conn);
    if (!player) return;
    // A reload opens the new socket before the old one closes
    const replaced = [...this.getConnections<SeatState>()].some(
      (c) => c.id !== conn.id && c.state?.playerId === player.id
    );
    if (!replaced) await this.vacate(player, conn, false);
  }

  onError(_conn: Connection, error: unknown) {
    console.error(`[Room ${this.name}]`, error);
  }

  async onAlarm() {
    const now = Date.now();
    const { room } = this;

    if (room.emptySince !== null && now - room.emptySince >= ROOM_EXPIRATION_MS) {
      await this.ctx.storage.deleteAll();
      this.room = newRoom();
      return;
    }

    // Seats are only given away in the lobby; in a game they are kept for good
    if (!room.gameStarted) {
      const before = room.players.length;
      room.players = room.players.filter(
        (p) => p.isConnected || now - p.lastSeen < RECONNECT_TIMEOUT_MS
      );
      if (room.players.length !== before) {
        this.assignHost();
        this.broadcastLobby();
      }
    }
    await this.save();
  }

  // --- Seats ---------------------------------------------------------------

  private async join(conn: Connection<SeatState>, name: string, token?: string, wanted?: PlayerColor) {
    if (await this.isOver()) {
      // Same code, new game: the lobby opens again with the rules they used
      this.room = { ...newRoom(), settings: this.room.settings };
      await this.ctx.storage.delete('game');
    }
    const { room } = this;
    const returning = token ? room.players.find((p) => p.sessionToken === token) : undefined;
    let player: PlayerConnection;

    if (returning) {
      player = returning;
    } else {
      if (room.gameStarted) {
        return this.fail(conn, 'GAME_IN_PROGRESS', 'This game has already started');
      }
      if (room.players.length >= room.settings.maxPlayers) {
        return this.fail(conn, 'ROOM_FULL', 'This room is full');
      }
      const checked = validatePlayerName(String(name ?? ''));
      if (!checked.valid) {
        return this.fail(conn, 'INVALID_NAME', checked.error ?? 'Invalid player name');
      }
      const free = shuffle(
        ALL_PLAYER_COLORS.filter((c) => !room.players.some((p) => p.color === c))
      );
      player = {
        id: generatePlayerId(),
        name: checked.sanitized,
        // The colour they had last time, unless somebody here already has it
        color: free.find((c) => c === wanted) ?? free[0] ?? null,
        sessionToken: generateSessionToken(),
        isConnected: true,
        isReady: false,
        joinOrder: room.joinCounter++,
        lastSeen: Date.now(),
      };
      room.players.push(player);
    }

    player.isConnected = true;
    player.hasLeft = false;
    player.lastSeen = Date.now();
    room.emptySince = null;
    conn.setState({ playerId: player.id });
    const previousHost = room.hostId;
    this.assignHost();

    this.send(conn, {
      type: 'WELCOME',
      playerId: player.id,
      sessionToken: player.sessionToken,
      roomCode: this.name.toUpperCase(),
      isHost: player.id === room.hostId,
    });
    this.broadcastMessage(
      {
        type: 'PLAYER_CONNECTED',
        playerId: player.id,
        playerName: player.name,
        isReconnect: !!returning,
      },
      conn.id
    );
    if (previousHost && previousHost !== room.hostId) this.announceHost();

    if (room.gameStarted) {
      this.send(conn, { type: 'LOBBY_STATE', state: this.lobbyState() });
      const state = await this.ctx.storage.get('game');
      if (state) this.send(conn, { type: 'GAME_STATE', state });
      this.send(conn, { type: 'GAME_STARTED', turnOrder: room.turnOrder, resumed: !!state });
    } else {
      this.broadcastLobby();
    }
    await this.save();
  }

  /** True when nobody is coming back to the game: it was won, or everybody left it. */
  private async isOver(): Promise<boolean> {
    const { gameStarted, players } = this.room;
    if (!gameStarted || players.some((p) => p.isConnected)) return false;
    const gone = (p: PlayerConnection) => p.hasLeft || Date.now() - p.lastSeen > ABANDONED_AFTER_MS;
    if (players.some((p) => p.hasLeft) && players.every(gone)) return true;
    const state = await this.ctx.storage.get<{ game?: { phase?: string } }>('game');
    return state?.game?.phase === 'ended';
  }

  /** Marks a seat as empty, or removes it altogether. */
  private async vacate(
    player: PlayerConnection,
    conn: Connection<SeatState> | undefined,
    remove: boolean
  ) {
    const { room } = this;
    player.isConnected = false;
    player.lastSeen = Date.now();
    if (remove) room.players = room.players.filter((p) => p !== player);
    if (!room.players.some((p) => p.isConnected)) room.emptySince = Date.now();

    this.broadcastMessage(
      { type: 'PLAYER_DISCONNECTED', playerId: player.id, playerName: player.name },
      conn?.id
    );
    const previousHost = room.hostId;
    this.assignHost();
    if (previousHost !== room.hostId) this.announceHost();
    if (!room.gameStarted) this.broadcastLobby();
    await this.save();
  }

  /** The host stays as long as they are here; otherwise the longest-seated player takes over. */
  private assignHost() {
    const { room } = this;
    if (room.players.some((p) => p.id === room.hostId && p.isConnected)) return;
    const next = room.players
      .filter((p) => p.isConnected)
      .sort((a, b) => a.joinOrder - b.joinOrder)[0];
    if (next) room.hostId = next.id;
    else if (!room.players.some((p) => p.id === room.hostId)) room.hostId = null;
  }

  private announceHost() {
    const host = this.room.players.find((p) => p.id === this.room.hostId);
    if (!host?.isConnected) return;
    this.broadcastMessage({ type: 'HOST_MIGRATED', newHostId: host.id, newHostName: host.name });
  }

  private async start(conn: Connection<SeatState>, isHost: boolean) {
    const { room } = this;
    if (!isHost) return this.fail(conn, 'NOT_HOST', 'Only the host can start the game');
    const seated = room.players
      .filter((p) => p.isConnected)
      .sort((a, b) => a.joinOrder - b.joinOrder);
    if (seated.length < MIN_PLAYERS) {
      return this.fail(conn, 'NOT_ENOUGH_PLAYERS', `You need at least ${MIN_PLAYERS} players`);
    }
    if (!seated.every((p) => p.isReady && p.color)) {
      return this.fail(conn, 'NOT_ALL_READY', 'Everyone has to be ready');
    }

    room.players = seated;
    room.gameStarted = true;
    const ids = seated.map((p) => p.id);
    room.turnOrder = room.settings.randomTurnOrder ? shuffle(ids) : ids;
    await this.ctx.storage.delete('game');
    await this.save();
    this.broadcastMessage({ type: 'LOBBY_STATE', state: this.lobbyState() });
    this.broadcastMessage({ type: 'GAME_STARTED', turnOrder: room.turnOrder, resumed: false });
  }

  // --- Helpers -------------------------------------------------------------

  private async save() {
    const { room } = this;
    await this.ctx.storage.put('room', room);

    const deadlines: number[] = [];
    if (room.emptySince !== null) deadlines.push(room.emptySince + ROOM_EXPIRATION_MS);
    if (!room.gameStarted) {
      for (const p of room.players) {
        if (!p.isConnected) deadlines.push(p.lastSeen + RECONNECT_TIMEOUT_MS);
      }
    }
    if (deadlines.length) await this.ctx.storage.setAlarm(Math.min(...deadlines) + 50);
    else await this.ctx.storage.deleteAlarm();
  }

  private lobbyState(): LobbyState {
    const { room } = this;
    const players = [...room.players]
      .sort((a, b) => a.joinOrder - b.joinOrder)
      .map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        isReady: p.isReady,
        isHost: p.id === room.hostId,
        isConnected: p.isConnected,
      }));
    const here = players.filter((p) => p.isConnected);
    return {
      roomCode: this.name.toUpperCase(),
      players,
      hostId: room.hostId ?? '',
      settings: room.settings,
      allReady: here.length >= MIN_PLAYERS && here.every((p) => p.isReady && p.color !== null),
      takenColors: players.flatMap((p) => (p.color ? [p.color] : [])),
    };
  }

  private playerOf(conn: Connection<SeatState>) {
    const id = conn.state?.playerId;
    return id ? this.room.players.find((p) => p.id === id) : undefined;
  }

  private connectionOf(playerId: string | null): Connection<SeatState> | undefined {
    // The newest socket wins if a player is briefly connected twice
    return [...this.getConnections<SeatState>()]
      .filter((c) => playerId && c.state?.playerId === playerId)
      .pop();
  }

  private send(conn: Connection, message: ServerMessage) {
    try {
      conn.send(JSON.stringify(message));
    } catch {
      // The socket closed in the meantime; onClose takes care of the seat
    }
  }

  private fail(conn: Connection, code: string, message: string) {
    this.send(conn, { type: 'ERROR', code, message });
  }

  private broadcastLobby() {
    this.broadcastMessage({ type: 'LOBBY_STATE', state: this.lobbyState() });
  }

  /** Sends to everybody who has a seat. */
  private broadcastMessage(message: ServerMessage, except?: string) {
    const data = JSON.stringify(message);
    for (const conn of this.getConnections<SeatState>()) {
      if (conn.id === except || !conn.state?.playerId) continue;
      try {
        conn.send(data);
      } catch {
        // See send()
      }
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const response = await routePartykitRequest(request, env);
    if (response) return response;
    return env.ASSETS ? withPreview(request, await env.ASSETS.fetch(request)) : new Response('Not Found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;

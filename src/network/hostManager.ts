/**
 * HostManager - runs the rules when this player is the host.
 *
 * Validates and applies every action, keeps the scores up to date, enforces
 * the turn timer and sends the resulting state to the other players. Whoever
 * is host can change during a game: the new host simply carries on from the
 * state they already have.
 */

import type { ResourceType } from '@/types/common';
import type { HexCoord } from '@/types/coordinates';
import { store } from '@/game/state/store';
import { resetBoard, setPorts, setTiles, syncBoard } from '@/game/state/slices/boardSlice';
import type { RootState } from '@/game/state/store';
import {
  setSetupState,
  setTally,
  setUndo,
  startGame,
  syncGame,
  updateTimer,
  type UndoableMove,
} from '@/game/state/slices/gameSlice';
import { setPlayerConnected, setPlayers, setTurnOrder, syncPlayers } from '@/game/state/slices/playersSlice';
import { addLogEntry, clearLog, createLogEntry } from '@/game/state/slices/logSlice';
import { countAction, NO_TALLY } from './tally';
import { resetTrade, syncOffers } from '@/game/state/slices/tradeSlice';
import { addToast } from '@/game/state/slices/uiSlice';
import { createPlayer } from '@/types/player';
import { createPorts, createTiles, deckSize, hideTiles, initialBank } from '@/utils/boardSetup';
import {
  handSize,
  hexId,
  stealVictims,
  validRobberHexes,
  validSetupRoads,
  validSetupSettlements,
} from '@/utils/placement';
import { getHexVertices, vertexKey } from '@/utils/hex';
import { partyClient } from './partyClient';
import { processActionAsHost, validateAction } from './host';
import { updateStandings } from './standings';

/** Log entries sent along with the state; older ones stay on the host */
const SYNCED_LOG_ENTRIES = 150;
/** A player who has been gone this long no longer holds up the game */
const ABSENT_AFTER_MS = 45_000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAction = { type: string; [key: string]: any };

export interface SyncedState {
  version: number;
  game: ReturnType<typeof store.getState>['game'];
  board: ReturnType<typeof store.getState>['board'];
  players: ReturnType<typeof store.getState>['players'];
  offers: ReturnType<typeof store.getState>['trade']['outgoingOffers'];
  log: ReturnType<typeof store.getState>['log']['log'];
  chat: ReturnType<typeof store.getState>['log']['chat'];
}

/** Moves that can be taken back: nothing in them is drawn at random or shows anything new */
const UNDOABLE: Record<string, UndoableMove['what']> = {
  BUILD_ROAD: 'road',
  BUILD_SETTLEMENT: 'settlement',
  BUILD_CITY: 'city',
  BANK_TRADE: 'trade',
};

interface Step extends UndoableMove {
  before: RootState;
  at: number;
}

const pick = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)];

class HostManager {
  private active = false;
  private version = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTick = 0;
  private absentSince = new Map<string, number>();
  /** One player's latest moves, newest last. Lost when the host changes. */
  private steps: Step[] = [];

  constructor() {
    // Actions from the other players, relayed by the room
    partyClient.on('GAME_ACTION' as never, (message: { action: AnyAction }) => {
      this.handleAction(message.action.playerId, message.action);
    });
  }

  get isHost(): boolean {
    return this.active;
  }

  /** Create the board and deal everybody in. */
  startGame(turnOrder: string[]): void {
    const { lobby } = store.getState();
    const { settings } = lobby;
    const seated = lobby.players.filter((p) => p.color);
    const order = turnOrder.length ? turnOrder : seated.map((p) => p.id);

    const dealt = createTiles(settings.mapType, seated.length, settings.customBoard);
    const tiles = settings.blind ? hideTiles(dealt) : dealt;
    const { dispatch } = store;
    // Nothing from an earlier game may linger
    dispatch(resetBoard());
    dispatch(resetTrade());
    dispatch(clearLog());
    dispatch(
      startGame({
        settings: {
          mode: settings.mode,
          playerCount: seated.length,
          victoryPoints: settings.victoryPoints,
          turnTimer: settings.turnTimer,
          discardLimit: settings.discardLimit,
          map: settings.mapType,
          friendlyRobber: settings.friendlyRobber,
          hideBankCards: settings.hideBankCards,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
        firstPlayerId: order[0],
        bank: initialBank(tiles.length),
        developmentDeckCount: deckSize(tiles.length),
      })
    );
    dispatch(setTiles(tiles));
    dispatch(setPorts(createPorts(tiles)));
    dispatch(
      setPlayers(seated.map((p) => ({ ...createPlayer(p.id, p.name, p.color!), isHost: p.isHost })))
    );
    dispatch(setTurnOrder(order));
    dispatch(
      setSetupState({
        currentPlacementIndex: 0,
        lastPlacedSettlement: null,
        placementsComplete: false,
        playerPlacements: Object.fromEntries(
          order.map((id) => [
            id,
            { settlement1: null, road1: null, settlement2: null, road2: null },
          ])
        ),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any)
    );

    this.version = 0;
    this.activate();
  }

  /** Take over, or carry on after a reload, from the state we already have. */
  resume(version: number): void {
    this.version = Math.max(this.version, version);
    this.activate();
  }

  stop(): void {
    this.active = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  handleAction(
    playerId: string,
    action: AnyAction,
    automatic = false
  ): { success: boolean; error?: string } {
    if (!this.active) return { success: false, error: 'Not the host' };
    if (action.type === 'UNDO') return this.undo(playerId);

    const full = { ...action, playerId };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const check = validateAction(full as any, store.getState());
    const before = store.getState();
    const result = check.isValid
      ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
        processActionAsHost(full as any, store.getState(), store.dispatch)
      : { success: false, error: check.error };

    if (!result.success) {
      this.reject(playerId, action.type, result.error ?? 'That is not possible right now');
      return { success: false, error: result.error };
    }

    const after = store.getState();
    store.dispatch(setTally(countAction(action.type, before, after)));
    updateStandings(store.getState, store.dispatch);
    this.remember(playerId, automatic ? undefined : UNDOABLE[action.type], before, after);
    this.broadcastState();
    return { success: true };
  }

  /** Keeps the state from before a move, or forgets the earlier ones once there is no way back. */
  private remember(
    playerId: string,
    what: UndoableMove['what'] | undefined,
    before: RootState,
    after: RootState
  ): void {
    const revealed = before.board.tiles[0]?.isFog !== after.board.tiles[0]?.isFog;
    if (store.getState().game.phase === 'ended' || revealed) this.steps = [];
    else if (what) {
      const own = this.steps.filter((s) => s.playerId === playerId);
      this.steps = [...own, { playerId, what, before, at: Date.now() }];
    } else if (
      before.game !== after.game ||
      before.board !== after.board ||
      before.players !== after.players
    ) {
      this.steps = [];
    }
    this.showUndo();
  }

  private showUndo(): void {
    const last = this.steps.at(-1);
    store.dispatch(setUndo(last ? { playerId: last.playerId, what: last.what } : null));
  }

  private undo(playerId: string): { success: boolean; error?: string } {
    const step = this.steps.at(-1);
    const { game, players } = store.getState();
    // The clock keeps running, so nobody gains time by building and taking back
    const left = step
      ? step.before.game.turnTimeRemaining - Math.floor((Date.now() - step.at) / 1000)
      : 0;
    if (!step || step.playerId !== playerId || (game.settings.turnTimer > 0 && left <= 0)) {
      const error = 'That can no longer be undone';
      this.reject(playerId, 'UNDO', error);
      return { success: false, error };
    }
    this.steps.pop();

    const { before } = step;
    const { dispatch } = store;
    dispatch(syncBoard(before.board));
    dispatch(
      syncPlayers({
        ...before.players,
        // Who is here has nothing to do with the move
        players: before.players.players.map((p) => ({
          ...p,
          isConnected: players.players.find((x) => x.id === p.id)?.isConnected ?? p.isConnected,
        })),
      })
    );
    dispatch(
      syncGame({
        ...before.game,
        turnTimeRemaining: Math.max(0, left),
        tally: { ...(before.game.tally ?? NO_TALLY), seconds: game.tally?.seconds ?? 0 },
      })
    );
    const player = players.players.find((p) => p.id === playerId);
    dispatch(
      addLogEntry(
        createLogEntry(
          step.what === 'trade' ? 'bank-trade' : `built-${step.what}`,
          before.game.turn,
          `${player?.name} took back a ${step.what === 'trade' ? 'trade with the bank' : step.what}.`,
          { playerId, playerName: player?.name, playerColor: player?.color, visibility: 'all' }
        )
      )
    );
    this.showUndo();
    this.broadcastState();
    return { success: true };
  }

  setConnected(playerId: string, isConnected: boolean): void {
    if (!this.active) return;
    store.dispatch(setPlayerConnected({ playerId, isConnected }));
    this.broadcastState();
  }

  broadcastState(): void {
    if (!this.active || !partyClient.isConnected) return;
    const { game, board, players, trade, log } = store.getState();
    const state: SyncedState = {
      version: ++this.version,
      game,
      board,
      players,
      offers: trade.outgoingOffers,
      log: log.log.slice(-SYNCED_LOG_ENTRIES),
      chat: log.chat.slice(-50),
    };
    partyClient.send({ type: 'GAME_STATE', state } as never);
  }

  // --- Clock -----------------------------------------------------------------

  private activate(): void {
    this.active = true;
    this.absentSince.clear();
    this.steps = [];
    this.showUndo();
    this.lastTick = Date.now();
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 1000);
    this.broadcastState();
  }

  private tick(): void {
    const { game, players, trade } = store.getState();
    if (game.phase === 'ended' || game.phase === 'lobby') return;

    // Measured on the clock, since browsers slow down timers in hidden tabs
    const now = Date.now();
    const seconds = Math.floor((now - this.lastTick) / 1000);
    if (seconds < 1) return;
    this.lastTick += seconds * 1000;
    const tally = game.tally ?? NO_TALLY;
    store.dispatch(setTally({ ...tally, seconds: tally.seconds + seconds }));

    const timed = game.settings.turnTimer > 0;
    const remaining = Math.max(0, game.turnTimeRemaining - seconds);
    if (timed && remaining !== game.turnTimeRemaining) store.dispatch(updateTimer(remaining));

    const open = trade.outgoingOffers.filter((o) => now - o.createdAt < o.timeoutMs);
    if (open.length !== trade.outgoingOffers.length) {
      store.dispatch(syncOffers(open));
      this.broadcastState();
    }

    for (const p of players.players) {
      if (p.isConnected) this.absentSince.delete(p.id);
      else if (!this.absentSince.has(p.id)) this.absentSince.set(p.id, now);
    }
    const isAbsent = (id: string) => now - (this.absentSince.get(id) ?? now) > ABSENT_AFTER_MS;
    const waitingFor = game.phase === 'discard' ? game.pendingDiscard : [game.currentPlayerId ?? ''];
    for (const id of waitingFor) {
      if ((timed && remaining === 0) || isAbsent(id)) this.playFor(id);
    }
  }

  /** Makes the simplest legal move for a player who ran out of time or left. */
  private playFor(playerId: string): void {
    const { game, board, players } = store.getState();
    const player = players.players.find((p) => p.id === playerId);
    if (!player) return;
    const act = (type: string, payload: object = {}) =>
      this.handleAction(playerId, { type, ...payload }, true);

    switch (game.phase) {
      case 'setup-settlement-1':
      case 'setup-settlement-2': {
        // The free corner that produces the most
        const value = new Map<string, number>();
        for (const tile of board.tiles) {
          // On a hidden island all that counts is how much land there is around
          const pips = tile.isFog ? 1 : tile.number ? 6 - Math.abs(7 - tile.number) : 0;
          for (const v of getHexVertices(tile.coord)) {
            value.set(vertexKey(v), (value.get(vertexKey(v)) ?? 0) + pips);
          }
        }
        const score = (v: Parameters<typeof vertexKey>[0]) => value.get(vertexKey(v)) ?? 0;
        const spots = validSetupSettlements(board);
        const best = Math.max(...spots.map(score));
        const vertex = pick(spots.filter((v) => score(v) === best));
        if (vertex) act('BUILD_SETTLEMENT', { vertex });
        break;
      }
      case 'setup-road-1':
      case 'setup-road-2': {
        const from = game.setupState?.lastPlacedSettlement;
        const edges = from ? validSetupRoads(board, from) : [];
        if (edges.length) act('BUILD_ROAD', { edge: pick(edges) });
        break;
      }
      case 'roll':
        act('ROLL_DICE');
        break;
      case 'discard': {
        const cards = Object.entries(player.resources).flatMap(([type, count]) =>
          Array<ResourceType>(count).fill(type as ResourceType)
        );
        const resources: Partial<Record<ResourceType, number>> = {};
        for (let left = Math.floor(handSize(player) / 2); left > 0; left--) {
          const [card] = cards.splice(Math.floor(Math.random() * cards.length), 1);
          resources[card] = (resources[card] ?? 0) + 1;
        }
        act('DISCARD_RESOURCES', { resources });
        break;
      }
      case 'robber-move': {
        const hexes = validRobberHexes(
          board,
          players.players,
          board.robberLocation,
          playerId,
          game.settings.friendlyRobber
        );
        const own = new Set(
          board.buildings
            .filter((b) => b.playerId === playerId)
            .flatMap((b) =>
              board.tiles
                .filter((t) => getHexVertices(t.coord).some((v) => vertexKey(v) === vertexKey(b.vertex)))
                .map((t) => t.id)
            )
        );
        const harmless = hexes.filter((h: HexCoord) => !own.has(hexId(h)));
        act('MOVE_ROBBER', { hex: pick(harmless.length ? harmless : hexes) });
        break;
      }
      case 'robber-steal': {
        const victims = stealVictims(board, players.players, board.robberLocation, playerId);
        if (victims.length) act('STEAL_RESOURCE', { victimId: pick(victims).id });
        else act('SKIP_STEAL');
        break;
      }
      case 'road-building':
        act('FINISH_ROAD_BUILDING');
        break;
      case 'main':
        act('END_TURN');
        break;
    }
  }

  private reject(playerId: string, actionType: string, error: string): void {
    if (playerId === store.getState().lobby.localPlayerId) {
      store.dispatch(addToast({ message: error, type: 'warning' }));
    } else if (partyClient.isConnected) {
      partyClient.send({
        type: 'ACTION_RESULT',
        toPlayerId: playerId,
        success: false,
        error,
        actionType,
      } as never);
    }
  }
}

export const hostManager = new HostManager();
export default hostManager;

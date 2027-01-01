// @ts-nocheck
// TODO: Fix TypeScript errors in this file
/**
 * Host-specific logic for OpenCatan
 *
 * The host's browser runs the authoritative game logic.
 * This module provides functions for:
 * - Validating and processing game actions
 * - Broadcasting state to all peers
 * - Managing player connections
 * - Handling host migration
 */

import type { GameState, Player, GameSettings, PlayerColor } from '../types/game';
import type {
  GameAction,
  LobbyState,
  LobbyPlayer,
  HostMessage,
  ClientMessage,
  GameActionMessage,
} from './messages';
import type { RootState, AppDispatch } from '../game/state/store';
import { placeBuilding, placeRoad, setTiles, moveRobber as moveRobberAction, upgradeToCity } from '../game/state/slices/boardSlice';
import { setPhase, setLastPlacedSettlement, setCurrentPlayer, setDiceRoll, nextTurn, addToBank, removeFromBank, setRoadBuildingRemaining, decrementDevDeck, setPendingDiscard, removePendingDiscard, updateTimer, setDevCardPlayedThisTurn } from '../game/state/slices/gameSlice';
import { addLogEntry, createLogEntry } from '../game/state/slices/logSlice';
import { addResources, removeResources, markCardPlayed, incrementArmySize, addCard, incrementTradesMade, incrementTimesRobbed, incrementTimesWasRobbed, updatePieceCount, resetTurnFlags } from '../game/state/slices/playersSlice';
import {
  addOutgoingOffer,
  addIncomingOffer,
  updateOutgoingOfferStatus,
  updateIncomingOfferStatus,
  addDeclinedBy,
  addAcceptedBy,
  addCounterOffer as addCounterOfferAction,
  removeOutgoingOffer,
  removeIncomingOffer,
  clearAllOffers,
  type TradeOfferExtended,
} from '../game/state/slices/tradeSlice';
import type { HexTile } from '../types/board';
import type { DevelopmentCard, DevelopmentCardType } from '../types/cards';
import { v4 as uuidv4 } from 'uuid';
import type { ResourceType, ResourceCounts, VertexCoord, EdgeCoord, HexCoord, TradeOffer } from '../types';
import { getAdjacentHexes } from '../utils/vertex';
import { vertexKey, edgeKey } from '../utils/hex';
import {
  stealVictims,
  validCities,
  validRoads,
  validRobberHexes,
  validSettlements,
  validSetupRoads,
  validSetupSettlements,
} from '../utils/placement';
import { drawDevCard, revealTiles } from '../utils/boardSetup';

// Helper: Map terrain to resource
const TERRAIN_TO_RESOURCE: Record<string, ResourceType | null> = {
  hills: 'brick',
  forest: 'lumber',
  mountains: 'ore',
  fields: 'grain',
  pasture: 'wool',
  desert: null,
  water: null,
};

/** One card for every tile around a player's second settlement. */
function giveStartingResources(
  player: { id: string; name: string },
  vertex: VertexCoord,
  tiles: HexTile[],
  dispatch: AppDispatch
): void {
  const resources: Partial<Record<ResourceType, number>> = {};
  for (const hex of getAdjacentHexes(vertex)) {
    const tile = tiles.find((t) => t.coord.q === hex.q && t.coord.r === hex.r);
    const resource = tile && TERRAIN_TO_RESOURCE[tile.terrain];
    if (resource) resources[resource] = (resources[resource] ?? 0) + 1;
  }
  if (!Object.keys(resources).length) return;
  dispatch(addResources({ playerId: player.id, resources }));
  dispatch(removeFromBank(resources));
}

/** Ends the setup of a blind game: deals the island and the cards everybody is owed. */
function revealIsland(state: RootState, dispatch: AppDispatch): void {
  const tiles = revealTiles(
    state.board.tiles,
    state.game.settings.map === 'custom' ? state.lobby.settings.customBoard : undefined
  );
  dispatch(setTiles(tiles));
  for (const player of state.players.players) {
    const second = state.board.buildings.filter((b) => b.playerId === player.id)[1];
    if (second) giveStartingResources(player, second.vertex as VertexCoord, tiles, dispatch);
  }
  dispatch(addLogEntry(createLogEntry(
    'system',
    state.game.turn,
    'Everybody has settled – the island is revealed!',
    { visibility: 'all' }
  )));
}

// Human-readable labels for resources (used in log messages)
const RESOURCE_LABELS: Record<ResourceType, string> = {
  brick: 'brick',
  lumber: 'wood',
  ore: 'ore',
  grain: 'wheat',
  wool: 'sheep',
};

// Build costs (kept in sync with the deduction logic in processActionAsHost)
const BUILD_COSTS = {
  settlement: { brick: 1, lumber: 1, grain: 1, wool: 1 } as Partial<ResourceCounts>,
  road: { brick: 1, lumber: 1 } as Partial<ResourceCounts>,
  city: { ore: 3, grain: 2 } as Partial<ResourceCounts>,
  devCard: { ore: 1, grain: 1, wool: 1 } as Partial<ResourceCounts>,
};

// Helper: Check if a player's resources cover a given cost
function hasEnoughResources(resources: ResourceCounts, cost: Partial<ResourceCounts>): boolean {
  return Object.entries(cost).every(
    ([resource, amount]) => (resources[resource as ResourceType] || 0) >= (amount || 0)
  );
}

// Trade amounts come from other clients: only non-negative whole numbers of
// real resources are accepted, and at least one card in total.
function isValidAmounts(amounts: unknown): amounts is Partial<ResourceCounts> {
  if (!amounts || typeof amounts !== 'object') return false;
  const entries = Object.entries(amounts as Record<string, unknown>);
  return (
    entries.every(
      ([res, n]) => res in RESOURCE_LABELS && Number.isInteger(n) && (n as number) >= 0
    ) && entries.some(([, n]) => (n as number) > 0)
  );
}

// Offering and requesting the same resource would be a gift in disguise
function isValidDeal(offer: { offering?: unknown; requesting?: unknown } | undefined): boolean {
  if (!offer || !isValidAmounts(offer.offering) || !isValidAmounts(offer.requesting)) return false;
  const { offering, requesting } = offer;
  return !Object.keys(offering).some((res) => offering[res] > 0 && requesting[res] > 0);
}

/** Asks for cards without saying what is given; the others answer with a counter-offer. */
export function isOpenRequest(offer: { offering: Partial<ResourceCounts> }): boolean {
  return !Object.values(offer.offering).some((n) => n);
}

export const TRADE_OFFER_TIMEOUT_MS = 60000;

// Cards can be played before rolling, in which case the player still has to
// roll once the card has been resolved.
function phaseAfterCard(game: RootState['game']): 'roll' | 'main' {
  return game.lastRoll ? 'main' : 'roll';
}

const CARD_ACTIONS: Record<string, DevelopmentCardType> = {
  PLAY_KNIGHT: 'knight',
  PLAY_ROAD_BUILDING: 'roadBuilding',
  PLAY_YEAR_OF_PLENTY: 'yearOfPlenty',
  PLAY_MONOPOLY: 'monopoly',
};

// ============================================================================
// Types
// ============================================================================

export interface ValidationResult {
  isValid: boolean;
  error?: string;
}

export interface ActionResult {
  success: boolean;
  error?: string;
  newState?: Partial<RootState>;
}

export interface HostState {
  isHost: boolean;
  lobbyState: LobbyState | null;
  sequence: number;
  pendingActions: Map<string, GameAction>;
  connectedPlayers: Set<string>;
  disconnectedPlayers: Map<string, { timestamp: number; timeout: ReturnType<typeof setTimeout> }>;
}

export type BroadcastFn = (message: HostMessage, excludePlayerId?: string) => void;
export type SendToPlayerFn = (playerId: string, message: HostMessage) => void;

// ============================================================================
// Host State Management
// ============================================================================

/**
 * Create initial host state
 */
export function createHostState(): HostState {
  return {
    isHost: false,
    lobbyState: null,
    sequence: 0,
    pendingActions: new Map(),
    connectedPlayers: new Set(),
    disconnectedPlayers: new Map(),
  };
}

// ============================================================================
// Action Validation
// ============================================================================

/**
 * Validate a game action before applying it
 * Returns validation result with error message if invalid
 */
export function validateAction(
  action: GameAction,
  state: RootState
): ValidationResult {
  const gameState = state.game;
  const playersState = state.players;

  // Check if it's this player's turn (for most actions)
  const turnBasedActions = [
    'ROLL_DICE',
    'BUILD_SETTLEMENT',
    'BUILD_CITY',
    'BUILD_ROAD',
    'BUILD_SHIP',
    'BUY_DEVELOPMENT_CARD',
    'PLAY_KNIGHT',
    'PLAY_ROAD_BUILDING',
    'PLAY_YEAR_OF_PLENTY',
    'PLAY_MONOPOLY',
    'FINISH_ROAD_BUILDING',
    'MOVE_ROBBER',
    'STEAL_RESOURCE',
    'SKIP_STEAL',
    'END_TURN',
    'OFFER_TRADE',
    'BANK_TRADE',
    'MOVE_KNIGHT',
    'ACTIVATE_KNIGHT',
    'UPGRADE_KNIGHT',
    'BUILD_CITY_IMPROVEMENT',
    'MOVE_SHIP',
  ];

  if (turnBasedActions.includes(action.type)) {
    if (gameState.currentPlayerId !== action.playerId) {
      return { isValid: false, error: 'Not your turn' };
    }
  }

  // Validate based on action type
  switch (action.type) {
    case 'ROLL_DICE':
      return validateRollDice(action, state);

    case 'BUILD_SETTLEMENT':
      return validateBuildSettlement(action, state);

    case 'BUILD_CITY':
      return validateBuildCity(action, state);

    case 'BUILD_ROAD':
      return validateBuildRoad(action, state);

    case 'BUILD_SHIP':
      return validateBuildShip(action, state);

    case 'BUY_DEVELOPMENT_CARD':
      return validateBuyDevCard(action, state);

    case 'PLAY_KNIGHT':
    case 'PLAY_ROAD_BUILDING':
    case 'PLAY_YEAR_OF_PLENTY':
    case 'PLAY_MONOPOLY':
      return validatePlayDevCard(action, state);

    case 'MOVE_ROBBER':
      return validateMoveRobber(action, state);

    case 'STEAL_RESOURCE':
      return validateStealResource(action, state);

    case 'SKIP_STEAL':
      return validateSkipSteal(action, state);

    case 'DISCARD_RESOURCES':
      return validateDiscardResources(action, state);

    case 'END_TURN':
      return validateEndTurn(action, state);

    case 'FINISH_ROAD_BUILDING':
      return state.game.phase === 'road-building'
        ? { isValid: true }
        : { isValid: false, error: 'You are not placing free roads' };

    case 'OFFER_TRADE':
      return validateTradeOffer(action, state);

    case 'ACCEPT_TRADE':
    case 'CONFIRM_TRADE':
    case 'DECLINE_TRADE':
    case 'COUNTER_OFFER':
    case 'CANCEL_TRADE':
      return validateTradeResponse(action, state);

    case 'BANK_TRADE':
      return validateBankTrade(action, state);

    case 'ACTIVATE_KNIGHT':
    case 'MOVE_KNIGHT':
    case 'UPGRADE_KNIGHT':
      return validateKnightAction(action, state);

    case 'BUILD_CITY_IMPROVEMENT':
      return validateCityImprovement(action, state);

    case 'MOVE_SHIP':
      return validateMoveShip(action, state);

    default:
      return { isValid: false, error: 'Unknown action type' };
  }
}

// Individual action validators
function validateRollDice(action: GameAction, state: RootState): ValidationResult {
  if (state.game.phase !== 'roll') {
    return { isValid: false, error: 'Cannot roll dice in this phase' };
  }
  if (state.game.lastRoll !== null) {
    return { isValid: false, error: 'Dice already rolled this turn' };
  }
  return { isValid: true };
}

function validateBuildSettlement(action: GameAction, state: RootState): ValidationResult {
  if (state.game.phase !== 'main' && !state.game.phase.startsWith('setup-settlement')) {
    return { isValid: false, error: 'Cannot build settlement in this phase' };
  }
  const vertex = (action as any).vertex as VertexCoord | undefined;
  const playerId = (action as any).playerId as string | undefined;
  if (!vertex || !playerId) {
    return { isValid: false, error: 'Missing vertex or player' };
  }

  const player = state.players.players.find((p) => p.id === playerId);
  if (!player) {
    return { isValid: false, error: 'Player not found' };
  }
  if ((player.settlementsRemaining ?? 0) <= 0) {
    return { isValid: false, error: 'No settlements remaining' };
  }
  // Settlements are free during the setup phase
  if (state.game.phase === 'main' && !hasEnoughResources(player.resources, BUILD_COSTS.settlement)) {
    return { isValid: false, error: 'Not enough resources to build a settlement' };
  }

  const isSetup = state.game.phase !== 'main';
  const allowed = isSetup
    ? validSetupSettlements(state.board)
    : validSettlements(state.board, playerId);
  if (!allowed.some((v) => vertexKey(v) === vertexKey(vertex))) {
    return {
      isValid: false,
      error: isSetup
        ? 'Too close to another building'
        : 'A settlement needs your road and two edges of distance',
    };
  }

  return { isValid: true };
}

function validateBuildCity(action: GameAction, state: RootState): ValidationResult {
  if (state.game.phase !== 'main') {
    return { isValid: false, error: 'Cannot build city in this phase' };
  }
  const vertex = (action as any).vertex as VertexCoord | undefined;
  const playerId = (action as any).playerId as string | undefined;
  if (!vertex || !playerId) {
    return { isValid: false, error: 'Missing vertex or player' };
  }

  const player = state.players.players.find((p) => p.id === playerId);
  if (!player) {
    return { isValid: false, error: 'Player not found' };
  }
  if ((player.citiesRemaining ?? 0) <= 0) {
    return { isValid: false, error: 'No cities remaining' };
  }
  if (!hasEnoughResources(player.resources, BUILD_COSTS.city)) {
    return { isValid: false, error: 'Not enough resources to build a city' };
  }

  if (!validCities(state.board, playerId).some((v) => vertexKey(v) === vertexKey(vertex))) {
    return { isValid: false, error: 'Must upgrade your own settlement' };
  }
  return { isValid: true };
}

function validateBuildRoad(action: GameAction, state: RootState): ValidationResult {
  if (state.game.phase !== 'main' && !state.game.phase.startsWith('setup-road') && state.game.phase !== 'road-building') {
    return { isValid: false, error: 'Cannot build road in this phase' };
  }
  const edge = (action as any).edge as EdgeCoord | undefined;
  const playerId = (action as any).playerId as string | undefined;
  if (!edge || !playerId) {
    return { isValid: false, error: 'Missing edge or player' };
  }

  const player = state.players.players.find((p) => p.id === playerId);
  if (!player) {
    return { isValid: false, error: 'Player not found' };
  }
  if ((player.roadsRemaining ?? 0) <= 0) {
    return { isValid: false, error: 'No roads remaining' };
  }
  // Roads are free during setup and while playing a Road Building card
  const isFreeRoad = state.game.phase.startsWith('setup-road') || state.game.phase === 'road-building';
  if (!isFreeRoad && !hasEnoughResources(player.resources, BUILD_COSTS.road)) {
    return { isValid: false, error: 'Not enough resources to build a road' };
  }

  const isSetup = state.game.phase.startsWith('setup-road');
  const lastSettlement = state.game.setupState?.lastPlacedSettlement as VertexCoord | null | undefined;
  if (isSetup && !lastSettlement) {
    return { isValid: false, error: 'No settlement placed yet' };
  }
  const allowed = isSetup
    ? validSetupRoads(state.board, lastSettlement!)
    : validRoads(state.board, playerId);
  if (!allowed.some((e) => edgeKey(e) === edgeKey(edge))) {
    return {
      isValid: false,
      error: isSetup
        ? 'Road must connect to the settlement you just placed'
        : 'Road must connect to one of your roads or buildings',
    };
  }

  return { isValid: true };
}

function validateBuildShip(action: GameAction, state: RootState): ValidationResult {
  if (state.game.mode !== 'seafarers') {
    return { isValid: false, error: 'Ships only available in Seafarers mode' };
  }
  if (state.game.phase !== 'main') {
    return { isValid: false, error: 'Cannot build ship in this phase' };
  }
  return { isValid: true };
}

function validateBuyDevCard(action: GameAction, state: RootState): ValidationResult {
  if (state.game.phase !== 'main') {
    return { isValid: false, error: 'Cannot buy development card in this phase' };
  }
  if (state.game.developmentDeckCount <= 0) {
    return { isValid: false, error: 'No development cards remaining' };
  }
  const playerId = (action as any).playerId as string | undefined;
  const player = playerId ? state.players.players.find((p) => p.id === playerId) : undefined;
  if (!player) {
    return { isValid: false, error: 'Player not found' };
  }
  if (!hasEnoughResources(player.resources, BUILD_COSTS.devCard)) {
    return { isValid: false, error: 'Not enough resources to buy a development card' };
  }
  return { isValid: true };
}

function validatePlayDevCard(action: GameAction, state: RootState): ValidationResult {
  if (state.game.phase !== 'main' && state.game.phase !== 'roll') {
    return { isValid: false, error: 'Cannot play development card in this phase' };
  }
  const type = CARD_ACTIONS[action.type];
  const player = state.players.players.find((p) => p.id === (action as any).playerId);
  if (!player) return { isValid: false, error: 'Player not found' };
  if (player.hasPlayedDevCard) {
    return { isValid: false, error: 'You can only play one development card per turn' };
  }
  const held = player.developmentCards.filter((c) => c.type === type && !c.isPlayed);
  if (held.length === 0) return { isValid: false, error: 'You do not have that card' };
  if (held.every((c) => c.turnBought === state.game.turn)) {
    return { isValid: false, error: 'You cannot play a card the turn you bought it' };
  }

  if (type === 'roadBuilding') {
    if (player.roadsRemaining <= 0) return { isValid: false, error: 'No roads remaining' };
    if (validRoads(state.board, player.id).length === 0) {
      return { isValid: false, error: 'There is nowhere to build a road' };
    }
  }
  if (type === 'yearOfPlenty') {
    const picks = (action as any).resources as ResourceType[] | undefined;
    if (!Array.isArray(picks) || picks.length !== 2 || !picks.every((r) => r in RESOURCE_LABELS)) {
      return { isValid: false, error: 'Choose two resources' };
    }
    if (picks.some((r) => state.game.bank[r] < picks.filter((x) => x === r).length)) {
      return { isValid: false, error: 'The bank does not have those resources' };
    }
  }
  if (type === 'monopoly' && !((action as any).resource in RESOURCE_LABELS)) {
    return { isValid: false, error: 'Choose a resource' };
  }
  return { isValid: true };
}

function validateMoveRobber(action: GameAction, state: RootState): ValidationResult {
  if (state.game.phase !== 'robber-move') {
    return { isValid: false, error: 'Cannot move robber in this phase' };
  }
  const hex = (action as any).hex as HexCoord | undefined;
  const allowed = validRobberHexes(
    state.board,
    state.players.players,
    state.board.robberLocation,
    (action as any).playerId,
    state.game.settings.friendlyRobber
  );
  if (!hex || !allowed.some((h) => h.q === hex.q && h.r === hex.r)) {
    return { isValid: false, error: 'The robber cannot move there' };
  }
  return { isValid: true };
}

function validateStealResource(action: GameAction, state: RootState): ValidationResult {
  if (state.game.phase !== 'robber-steal') {
    return { isValid: false, error: 'Cannot steal in this phase' };
  }
  const victimId = (action as any).victimId;
  if (!victimId) {
    return { isValid: false, error: 'Must specify a victim to steal from' };
  }
  const victim = state.players.players.find(p => p.id === victimId);
  if (!victim) {
    return { isValid: false, error: 'Victim player not found' };
  }
  const targets = stealVictims(
    state.board,
    state.players.players,
    state.board.robberLocation,
    (action as any).playerId
  );
  if (!targets.some((p) => p.id === victimId)) {
    return { isValid: false, error: 'You cannot steal from that player' };
  }
  return { isValid: true };
}

function validateSkipSteal(action: GameAction, state: RootState): ValidationResult {
  if (state.game.phase !== 'robber-steal') {
    return { isValid: false, error: 'Cannot skip steal in this phase' };
  }
  return { isValid: true };
}

function validateDiscardResources(action: GameAction, state: RootState): ValidationResult {
  if (state.game.phase !== 'discard') {
    return { isValid: false, error: 'Cannot discard in this phase' };
  }
  const playerId = (action as any).playerId;
  const resourcesToDiscard = (action as any).resources as Partial<ResourceCounts>;

  if (!isValidAmounts(resourcesToDiscard)) {
    return { isValid: false, error: 'Invalid cards' };
  }

  // Check if this player needs to discard
  if (!state.game.pendingDiscard.includes(playerId)) {
    return { isValid: false, error: 'You do not need to discard' };
  }

  // Get player's current resources
  const player = state.players.players.find(p => p.id === playerId);
  if (!player) {
    return { isValid: false, error: 'Player not found' };
  }

  // Check that player has the resources they want to discard
  for (const [resource, amount] of Object.entries(resourcesToDiscard)) {
    if (amount && amount > 0) {
      const res = resource as ResourceType;
      if (player.resources[res] < amount) {
        return { isValid: false, error: `Not enough ${resource} to discard` };
      }
    }
  }

  // Check the correct amount is being discarded
  const cardCount = Object.values(player.resources).reduce((sum, c) => sum + c, 0);
  const expectedDiscard = Math.floor(cardCount / 2);
  const actualDiscard = Object.values(resourcesToDiscard).reduce((sum, c) => sum + (c || 0), 0);

  if (actualDiscard !== expectedDiscard) {
    return { isValid: false, error: `Must discard exactly ${expectedDiscard} cards, not ${actualDiscard}` };
  }

  return { isValid: true };
}

function validateEndTurn(action: GameAction, state: RootState): ValidationResult {
  if (state.game.phase !== 'main') {
    return { isValid: false, error: 'Cannot end turn in this phase' };
  }
  return { isValid: true };
}

function validateTradeOffer(action: GameAction, state: RootState): ValidationResult {
  if (state.game.phase !== 'main') {
    return { isValid: false, error: 'Cannot trade in this phase' };
  }
  const { offer, playerId } = action as any;
  const isOpen = offer?.offering && Object.keys(offer.offering).length === 0;
  if (isOpen ? !isValidAmounts(offer.requesting) : !isValidDeal(offer)) {
    return { isValid: false, error: 'Invalid trade offer' };
  }
  if (offer.toPlayerId === playerId) return { isValid: false, error: 'You cannot trade with yourself' };
  const player = state.players.players.find((p) => p.id === playerId);
  if (!player || !hasEnoughResources(player.resources, offer.offering)) {
    return { isValid: false, error: 'You do not have the resources you are offering' };
  }
  return { isValid: true };
}

function validateTradeResponse(action: GameAction, state: RootState): ValidationResult {
  const { playerId, offerId, originalOfferId, counterOffer } = action as any;
  const offer = state.trade.outgoingOffers.find((o) => o.id === (offerId ?? originalOfferId));
  if (!offer || offer.status !== 'pending') {
    return { isValid: false, error: 'That offer is no longer available' };
  }
  if (action.type === 'CANCEL_TRADE') {
    return offer.fromPlayerId === playerId
      ? { isValid: true }
      : { isValid: false, error: 'That is not your offer' };
  }
  if (action.type === 'CONFIRM_TRADE') {
    const { partnerId } = action as any;
    if (offer.fromPlayerId !== playerId) return { isValid: false, error: 'That is not your offer' };
    if (!offer.acceptedBy?.includes(partnerId)) {
      return { isValid: false, error: 'That player has not accepted your offer' };
    }
    const seller = state.players.players.find((p) => p.id === playerId);
    const partner = state.players.players.find((p) => p.id === partnerId);
    if (!seller || !partner) return { isValid: false, error: 'Player not found' };
    if (!hasEnoughResources(seller.resources, offer.offering)) {
      return { isValid: false, error: 'You no longer have those resources' };
    }
    return hasEnoughResources(partner.resources, offer.requesting)
      ? { isValid: true }
      : { isValid: false, error: `${partner.name} no longer has those resources` };
  }
  const isRecipient =
    offer.fromPlayerId !== playerId &&
    (offer.toPlayerId ? offer.toPlayerId === playerId : !offer.declinedBy.includes(playerId));
  if (!isRecipient) return { isValid: false, error: 'That offer is not for you' };

  const me = state.players.players.find((p) => p.id === playerId);
  const them = state.players.players.find((p) => p.id === offer.fromPlayerId);
  if (!me || !them) return { isValid: false, error: 'Player not found' };

  if (action.type === 'ACCEPT_TRADE') {
    if (isOpenRequest(offer)) {
      return { isValid: false, error: 'Say what you want for it with a counter-offer' };
    }
    if (!hasEnoughResources(me.resources, offer.requesting)) {
      return { isValid: false, error: 'You do not have the requested resources' };
    }
    if (!hasEnoughResources(them.resources, offer.offering)) {
      return { isValid: false, error: `${them.name} no longer has those resources` };
    }
  }
  if (action.type === 'COUNTER_OFFER') {
    if (!isValidDeal(counterOffer)) return { isValid: false, error: 'Invalid counter-offer' };
    if (!hasEnoughResources(me.resources, counterOffer.offering)) {
      return { isValid: false, error: 'You do not have the resources you are offering' };
    }
  }
  return { isValid: true };
}

/**
 * Get the best trade rate a player has for a specific resource.
 * Checks ports the player has access to via their buildings.
 *
 * @param state - Current root state
 * @param playerId - Player to check rates for
 * @param resource - Resource type to check
 * @returns Best trade rate (2, 3, or 4)
 */
function getPlayerBankRate(
  state: RootState,
  playerId: string,
  resource: ResourceType
): 2 | 3 | 4 {
  const boardState = state.board;

  // Get vertices where player has buildings
  const playerBuildings = boardState.buildings.filter(b => b.playerId === playerId);
  const playerVertexKeys = new Set(
    playerBuildings.map(b => vertexToKey(b.vertex))
  );

  // Start with default 4:1 rate
  let bestRate: 2 | 3 | 4 = 4;

  // Check each port for access
  for (const port of boardState.ports) {
    // Check if player has a building at any of the port's vertices
    const hasAccess = port.vertices?.some(v =>
      playerVertexKeys.has(vertexToKey(v))
    );

    if (hasAccess) {
      if (port.type === 'generic') {
        // Generic 3:1 port - applies to all resources
        if (bestRate > 3) {
          bestRate = 3;
        }
      } else if (port.type === resource) {
        // Specific 2:1 port for this resource
        if (bestRate > 2) {
          bestRate = 2;
        }
      }
    }
  }

  return bestRate;
}

function validateBankTrade(action: GameAction, state: RootState): ValidationResult {
  if (state.game.phase !== 'main') {
    return { isValid: false, error: 'Cannot trade with bank in this phase' };
  }

  const playerId = (action as any).playerId;
  const give = (action as any).give;
  const receive = (action as any).receive;

  if (!playerId || !give || !receive) {
    return { isValid: false, error: 'Invalid bank trade parameters' };
  }

  // Check that player has the resources to give
  const player = state.players.players.find(p => p.id === playerId);
  if (!player) {
    return { isValid: false, error: 'Player not found' };
  }

  const giveResource = give.resource as ResourceType;
  const giveAmount = give.amount as number;
  const receiveResource = receive.resource as ResourceType;
  const receiveAmount = receive.amount as number;

  if (
    !(giveResource in RESOURCE_LABELS) ||
    !(receiveResource in RESOURCE_LABELS) ||
    !Number.isInteger(giveAmount) ||
    giveAmount <= 0
  ) {
    return { isValid: false, error: 'Invalid bank trade' };
  }

  // Cannot trade same resource for itself
  if (giveResource === receiveResource) {
    return { isValid: false, error: 'Cannot trade a resource for itself' };
  }

  // Check player has enough of the give resource
  if (player.resources[giveResource] < giveAmount) {
    return { isValid: false, error: `Not enough ${giveResource} to trade` };
  }

  // Get the player's best rate for this resource
  const rate = getPlayerBankRate(state, playerId, giveResource);

  // Validate the trade ratio
  const expectedReceive = Math.floor(giveAmount / rate);
  if (receiveAmount !== expectedReceive) {
    return {
      isValid: false,
      error: `Invalid trade ratio. With ${rate}:1 rate, giving ${giveAmount} ${giveResource} should receive ${expectedReceive}, not ${receiveAmount}`
    };
  }

  // Check that the amount being given is a multiple of the rate (no waste)
  if (giveAmount % rate !== 0) {
    return { isValid: false, error: `Give amount must be a multiple of ${rate}` };
  }

  // Check bank has enough of the receive resource
  if (state.game.bank[receiveResource] < receiveAmount) {
    return { isValid: false, error: `Bank does not have enough ${receiveResource}` };
  }

  return { isValid: true };
}

function validateKnightAction(action: GameAction, state: RootState): ValidationResult {
  if (state.game.mode !== 'cities-knights') {
    return { isValid: false, error: 'Knights only available in Cities & Knights mode' };
  }
  return { isValid: true };
}

function validateCityImprovement(action: GameAction, state: RootState): ValidationResult {
  if (state.game.mode !== 'cities-knights') {
    return { isValid: false, error: 'City improvements only available in Cities & Knights mode' };
  }
  if (state.game.phase !== 'main') {
    return { isValid: false, error: 'Cannot build city improvement in this phase' };
  }
  return { isValid: true };
}

function validateMoveShip(action: GameAction, state: RootState): ValidationResult {
  if (state.game.mode !== 'seafarers') {
    return { isValid: false, error: 'Ships only available in Seafarers mode' };
  }
  if (state.game.phase !== 'main') {
    return { isValid: false, error: 'Cannot move ship in this phase' };
  }
  return { isValid: true };
}

// ============================================================================
// Resource Distribution
// ============================================================================

/**
 * Get all vertices adjacent to a hex tile.
 * Each hex has 6 vertices that can hold buildings.
 */
function getVerticesAdjacentToHex(hex: HexCoord): VertexCoord[] {
  const { q, r } = hex;
  return [
    // Top and bottom vertices of this hex
    { hex: { q, r }, direction: 'N' as const },
    { hex: { q, r }, direction: 'S' as const },
    // Top vertex of the hex below-left
    { hex: { q: q - 1, r: r + 1 }, direction: 'N' as const },
    // Top vertex of the hex below-right
    { hex: { q, r: r + 1 }, direction: 'N' as const },
    // Bottom vertex of the hex above-left
    { hex: { q, r: r - 1 }, direction: 'S' as const },
    // Bottom vertex of the hex above-right
    { hex: { q: q + 1, r: r - 1 }, direction: 'S' as const },
  ];
}

/**
 * Create a unique key for a vertex coordinate
 */
function vertexToKey(vertex: VertexCoord): string {
  return `${vertex.hex.q},${vertex.hex.r},${vertex.direction}`;
}

/**
 * Distributes resources to all players based on a dice roll.
 *
 * This function:
 * 1. Finds all tiles that match the rolled number (excluding robber-blocked tiles)
 * 2. For each producing tile, finds all adjacent buildings
 * 3. Gives 1 resource per settlement, 2 per city
 * 4. Takes resources from bank and adds to players
 *
 * Handles bank shortages according to Catan rules:
 * - If only one player would receive a resource, they get what's available
 * - If multiple players would receive the same resource, nobody gets any
 */
function distributeResourcesForRoll(
  roll: number,
  state: RootState,
  dispatch: AppDispatch
): void {
  const boardState = state.board;
  const gameState = state.game;

  // Find all tiles that produce for this roll
  const producingTiles = boardState.tiles.filter(tile => {
    // Tile must have the matching number
    if (tile.number !== roll) return false;

    // Robber blocks production
    if (tile.hasRobber) return false;

    // Must be a producing terrain type
    const resource = TERRAIN_TO_RESOURCE[tile.terrain];
    if (!resource) return false;

    return true;
  });

  if (producingTiles.length === 0) {
    console.log(`No tiles produce for roll ${roll}`);
  }

  // Calculate resources for each player
  const playerResources: Record<string, Partial<Record<ResourceType, number>>> = {};

  // Initialize for all players
  for (const player of state.players.players) {
    playerResources[player.id] = {};
  }

  // For each producing tile, find adjacent buildings
  for (const tile of producingTiles) {
    const resource = TERRAIN_TO_RESOURCE[tile.terrain];
    if (!resource) continue;

    const adjacentVertices = getVerticesAdjacentToHex(tile.coord);

    for (const vertex of adjacentVertices) {
      const vKey = vertexToKey(vertex);

      // Find building at this vertex
      const building = boardState.buildings.find(b =>
        vertexToKey(b.vertex) === vKey
      );

      if (building) {
        // Determine amount based on building type (city = 2, settlement = 1)
        const amount = building.type === 'city' ? 2 : 1;

        if (!playerResources[building.playerId]) {
          playerResources[building.playerId] = {};
        }
        playerResources[building.playerId][resource] =
          (playerResources[building.playerId][resource] || 0) + amount;
      }
    }
  }

  // Check for bank shortages and apply Catan shortage rules
  const resourceTypes: ResourceType[] = ['brick', 'lumber', 'ore', 'grain', 'wool'];
  const actualDistributions: Record<string, Partial<Record<ResourceType, number>>> = {};

  // Initialize actual distributions
  for (const playerId of Object.keys(playerResources)) {
    actualDistributions[playerId] = {};
  }

  for (const resource of resourceTypes) {
    // Calculate total needed for this resource
    let totalNeeded = 0;
    const playersReceiving: { playerId: string; amount: number }[] = [];

    for (const [playerId, resources] of Object.entries(playerResources)) {
      const amount = resources[resource] || 0;
      if (amount > 0) {
        totalNeeded += amount;
        playersReceiving.push({ playerId, amount });
      }
    }

    if (totalNeeded === 0) continue;

    const bankAvailable = gameState.bank[resource];

    if (totalNeeded <= bankAvailable) {
      // Bank has enough - distribute normally
      for (const { playerId, amount } of playersReceiving) {
        actualDistributions[playerId][resource] = amount;
      }
    } else if (playersReceiving.length === 1) {
      // Only one player - they get what's available
      const { playerId } = playersReceiving[0];
      actualDistributions[playerId][resource] = Math.min(
        playersReceiving[0].amount,
        bankAvailable
      );
      console.log(`Bank shortage: ${resource} - player ${playerId} receives ${actualDistributions[playerId][resource]} of ${playersReceiving[0].amount} requested`);
    } else {
      // Multiple players and not enough in bank - nobody gets any (Catan rule)
      console.log(`Bank shortage: ${resource} - multiple players need ${totalNeeded}, bank has ${bankAvailable} - nobody receives`);
    }
  }

  // Apply distributions: add to players and remove from bank
  for (const [playerId, resources] of Object.entries(actualDistributions)) {
    const hasResources = Object.values(resources).some(v => v && v > 0);
    if (hasResources) {
      // Add resources to player
      dispatch(addResources({ playerId, resources }));

      // Remove resources from bank
      dispatch(removeFromBank(resources));

      const player = state.players.players.find(p => p.id === playerId);
      console.log(`Gave resources to ${player?.name || playerId}:`, resources);
    }
  }

  // Log what every player received (or that they got nothing) this roll
  for (const player of state.players.players) {
    const resources = actualDistributions[player.id] || {};
    const gained = Object.entries(resources).filter(
      ([, amt]) => (amt || 0) > 0
    ) as [ResourceType, number][];

    if (gained.length > 0) {
      const resourceStr = gained
        .map(([res, amt]) => `${amt} ${RESOURCE_LABELS[res]}`)
        .join(', ');
      dispatch(addLogEntry(createLogEntry(
        'resource-gain',
        gameState.turn,
        `${player.name} gets ${resourceStr}.`,
        {
          playerId: player.id,
          playerName: player.name,
          playerColor: player.color,
          visibility: 'all',
          data: { resources: Object.fromEntries(gained) },
        }
      )));
    } else {
      dispatch(addLogEntry(createLogEntry(
        'resource-gain',
        gameState.turn,
        `${player.name} gets nothing.`,
        {
          playerId: player.id,
          playerName: player.name,
          playerColor: player.color,
          visibility: 'all',
          data: { resources: {} },
        }
      )));
    }
  }
}

// ============================================================================
// Action Processing
// ============================================================================

/**
 * Process a game action as the host
 * Validates and applies the action, returning the result
 */
export function processActionAsHost(
  action: GameAction,
  state: RootState,
  dispatch: AppDispatch
): ActionResult {
  // First validate the action
  const validation = validateAction(action, state);

  if (!validation.isValid) {
    return {
      success: false,
      error: validation.error,
    };
  }

  // Apply the action
  // This would dispatch appropriate Redux actions
  try {
    applyAction(action, state, dispatch);

    return {
      success: true,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to apply action',
    };
  }
}

/**
 * Apply a validated action to the game state
 */
function applyAction(
  action: GameAction,
  state: RootState,
  dispatch: AppDispatch
): void {
  const gameState = state.game;
  const playersState = state.players;

  switch (action.type) {
    case 'ROLL_DICE': {
      // Generate dice roll and dispatch
      const die1 = Math.floor(Math.random() * 6) + 1;
      const die2 = Math.floor(Math.random() * 6) + 1;
      const total = die1 + die2;
      console.log(`Dice roll: ${die1} + ${die2} = ${total}`);
      dispatch(setDiceRoll({ die1, die2, total }));

      const rollingPlayerId = (action as any).playerId || gameState.currentPlayerId;
      const rollingPlayer = playersState.players.find(p => p.id === rollingPlayerId);

      // Log the dice roll
      dispatch(addLogEntry(createLogEntry(
        'dice-roll',
        gameState.turn,
        `${rollingPlayer?.name || 'Player'} rolled ${total}`,
        {
          playerId: rollingPlayerId,
          playerName: rollingPlayer?.name,
          playerColor: rollingPlayer?.color,
          visibility: 'all',
          data: { diceValues: [die1, die2], diceTotal: total },
        }
      )));

      // Check for 7 (robber activation)
      if (total === 7) {
        // Find players who need to discard (more than 7 cards based on discardLimit)
        const discardLimit = gameState.settings.discardLimit || 7;
        const playersToDiscard: string[] = [];

        for (const player of playersState.players) {
          const cardCount = Object.values(player.resources).reduce((sum, c) => sum + c, 0);
          if (cardCount > discardLimit) {
            playersToDiscard.push(player.id);
            const discardAmount = Math.floor(cardCount / 2);
            console.log(`Player ${player.name} has ${cardCount} cards, must discard ${discardAmount}`);
          }
        }

        if (playersToDiscard.length > 0) {
          // Set pending discard and enter discard phase
          dispatch(setPendingDiscard(playersToDiscard));
          dispatch(setPhase('discard'));
          // Give everyone a fair chance to pick cards even late in the turn
          if (gameState.settings.turnTimer > 0) {
            dispatch(updateTimer(Math.max(gameState.turnTimeRemaining, 30)));
          }

          // Log discard required
          dispatch(addLogEntry(createLogEntry(
            'robber-activated',
            gameState.turn,
            `A 7 was rolled! ${playersToDiscard.length} player(s) must discard half their cards.`,
            {
              playerId: rollingPlayerId,
              playerName: rollingPlayer?.name,
              playerColor: rollingPlayer?.color,
              visibility: 'all',
              data: { playersToDiscard },
            }
          )));

          console.log(`Entered discard phase. Players needing to discard: ${playersToDiscard.join(', ')}`);
        } else {
          // No one needs to discard, go directly to robber move phase
          dispatch(setPhase('robber-move'));

          // Log robber move required
          dispatch(addLogEntry(createLogEntry(
            'robber-activated',
            gameState.turn,
            `A 7 was rolled! ${rollingPlayer?.name || 'Player'} must move the robber.`,
            {
              playerId: rollingPlayerId,
              playerName: rollingPlayer?.name,
              playerColor: rollingPlayer?.color,
              visibility: 'all',
            }
          )));

          console.log('No discard needed, entering robber-move phase');
        }
      } else {
        // Distribute resources for the roll
        distributeResourcesForRoll(total, state, dispatch);
        dispatch(setPhase('main'));
      }
      break;
    }

    case 'BUILD_SETTLEMENT': {
      const vertex = (action as any).vertex;
      const playerId = (action as any).playerId;
      const player = playersState.players.find(p => p.id === playerId);
      const isSetupPhase = gameState.phase.startsWith('setup-settlement');

      if (vertex && playerId && player) {
        // Deduct resources if not in setup phase
        if (!isSetupPhase) {
          const settlementCost = { brick: 1, lumber: 1, grain: 1, wool: 1 };
          dispatch(removeResources({ playerId, resources: settlementCost }));
          dispatch(addToBank(settlementCost));
        }

        // Take a settlement piece from the player's remaining supply
        dispatch(updatePieceCount({ playerId, piece: 'settlements', delta: -1 }));

        // Create a new building
        const building = {
          id: uuidv4(),
          type: 'settlement' as const,
          playerId,
          playerColor: player.color,
          vertex,
        };

        dispatch(placeBuilding(building));
        console.log(`Placed settlement at vertex`, vertex);

        // Log the settlement placement
        dispatch(addLogEntry(createLogEntry(
          'build',
          gameState.turn,
          `${player.name} built a settlement.`,
          {
            playerId,
            playerName: player.name,
            playerColor: player.color,
            visibility: 'all',
            data: { buildingType: 'settlement', vertex },
          }
        )));

        // During setup, transition to road placement phase
        if (gameState.phase.startsWith('setup-settlement')) {
          dispatch(setLastPlacedSettlement(vertex));

          // For second settlement (setup-settlement-2), give starting resources
          if (gameState.phase === 'setup-settlement-2') {
            giveStartingResources(player, vertex, state.board.tiles, dispatch);
          }

          // Transition from setup-settlement-1 to setup-road-1, etc.
          const newPhase = gameState.phase.replace('settlement', 'road');
          dispatch(setPhase(newPhase as any));
          console.log(`Phase changed to: ${newPhase}`);
        }
      }
      break;
    }

    case 'BUILD_ROAD': {
      const edge = (action as any).edge;
      const playerId = (action as any).playerId;
      const player = playersState.players.find(p => p.id === playerId);
      const isSetupPhase = gameState.phase.startsWith('setup-road');
      const isRoadBuilding = gameState.phase === 'road-building';

      if (edge && playerId && player) {
        // Deduct resources if not in setup phase or road building card phase
        if (!isSetupPhase && !isRoadBuilding) {
          const roadCost = { brick: 1, lumber: 1 };
          dispatch(removeResources({ playerId, resources: roadCost }));
          dispatch(addToBank(roadCost));
        }

        // Take a road piece from the player's remaining supply
        dispatch(updatePieceCount({ playerId, piece: 'roads', delta: -1 }));

        // Create a new road
        const road = {
          id: uuidv4(),
          type: 'road' as const,
          playerId,
          playerColor: player.color,
          edge,
        };

        dispatch(placeRoad(road));
        console.log(`Placed road at edge`, edge);

        // Log the road placement (only if not in setup or road building phase to avoid spam)
        if (!isSetupPhase) {
          dispatch(addLogEntry(createLogEntry(
            'build',
            gameState.turn,
            `${player.name} built a road.`,
            {
              playerId,
              playerName: player.name,
              playerColor: player.color,
              visibility: 'all',
              data: { buildingType: 'road', edge },
            }
          )));
        }

        // During setup, transition to next player or settlement phase
        if (gameState.phase.startsWith('setup-road')) {
          const currentPhase = gameState.phase; // e.g., 'setup-road-1' or 'setup-road-2'
          const isRound1 = currentPhase === 'setup-road-1';
          const playerCount = playersState.players.length;
          const turnOrder = playersState.turnOrder;
          const currentPlayerIndex = turnOrder.indexOf(playerId);

          if (isRound1) {
            // Round 1: Go to next player for settlement-1
            const nextPlayerIndex = currentPlayerIndex + 1;
            if (nextPlayerIndex < playerCount) {
              // More players to go in round 1
              dispatch(setCurrentPlayer(turnOrder[nextPlayerIndex]));
              dispatch(setPhase('setup-settlement-1'));
              console.log(`Moving to next player for round 1: ${turnOrder[nextPlayerIndex]}`);
            } else {
              // Round 1 done, start round 2 (reverse order)
              dispatch(setCurrentPlayer(turnOrder[playerCount - 1]));
              dispatch(setPhase('setup-settlement-2'));
              console.log(`Starting round 2 with player: ${turnOrder[playerCount - 1]}`);
            }
          } else {
            // Round 2: Go in reverse order
            const prevPlayerIndex = currentPlayerIndex - 1;
            if (prevPlayerIndex >= 0) {
              // More players to go in round 2
              dispatch(setCurrentPlayer(turnOrder[prevPlayerIndex]));
              dispatch(setPhase('setup-settlement-2'));
              console.log(`Moving to previous player for round 2: ${turnOrder[prevPlayerIndex]}`);
            } else {
              // Setup complete! Start the game
              if (state.board.tiles.some((t) => t.isFog)) revealIsland(state, dispatch);
              dispatch(setCurrentPlayer(turnOrder[0]));
              dispatch(setPhase('roll'));
              console.log('Setup complete! Starting main game.');
            }
          }

          // Each placement gets its own turn timer
          dispatch(updateTimer(gameState.settings.turnTimer || 0));
        } else if (gameState.phase === 'road-building') {
          // During Road Building card phase
          const remaining = gameState.roadBuildingRemaining - 1;
          dispatch(setRoadBuildingRemaining(remaining));
          console.log(`Road Building: ${remaining} roads remaining`);

          const boardAfter = { ...state.board, roads: [...state.board.roads, road] };
          if (
            remaining <= 0 ||
            player.roadsRemaining <= 1 ||
            validRoads(boardAfter, playerId).length === 0
          ) {
            dispatch(setRoadBuildingRemaining(0));
            dispatch(setPhase(phaseAfterCard(gameState)));
            console.log('Road Building complete, returning to main phase');
          }
        }
      }
      break;
    }

    case 'BUILD_CITY': {
      const vertex = (action as any).vertex;
      const playerId = (action as any).playerId;
      const player = playersState.players.find(p => p.id === playerId);

      if (vertex && playerId && player) {
        // Find the existing settlement at this vertex to upgrade
        const existingSettlement = state.board.buildings.find(
          b => b.playerId === playerId &&
               b.type === 'settlement' &&
               b.vertex.hex.q === vertex.hex.q &&
               b.vertex.hex.r === vertex.hex.r &&
               b.vertex.direction === vertex.direction
        );

        if (existingSettlement) {
          // Deduct resources for city upgrade
          const cityCost = { ore: 3, grain: 2 };
          dispatch(removeResources({ playerId, resources: cityCost }));
          dispatch(addToBank(cityCost));

          // Take a city piece from supply; the settlement piece returns to supply
          dispatch(updatePieceCount({ playerId, piece: 'cities', delta: -1 }));
          dispatch(updatePieceCount({ playerId, piece: 'settlements', delta: 1 }));

          // Use upgradeToCity action from boardSlice to change settlement to city
          dispatch(upgradeToCity(existingSettlement.id));
          console.log(`Upgraded settlement to city at vertex`, vertex);

          // Log the city upgrade
          dispatch(addLogEntry(createLogEntry(
            'build',
            gameState.turn,
            `${player.name} upgraded a settlement to a city.`,
            {
              playerId,
              playerName: player.name,
              playerColor: player.color,
              visibility: 'all',
              data: { buildingType: 'city', vertex },
            }
          )));
        } else {
          console.log('No settlement found at vertex to upgrade');
        }
      }
      break;
    }

    case 'FINISH_ROAD_BUILDING': {
      dispatch(setRoadBuildingRemaining(0));
      dispatch(setPhase(phaseAfterCard(gameState)));
      break;
    }

    case 'END_TURN': {
      // Get the current turn order and find the next player
      const turnOrder = playersState.turnOrder;
      const currentIndex = turnOrder.indexOf(gameState.currentPlayerId || '');
      const nextIndex = (currentIndex + 1) % turnOrder.length;
      const nextPlayerId = turnOrder[nextIndex];

      const endingPlayer = playersState.players.find(p => p.id === gameState.currentPlayerId);
      if (endingPlayer) {
        dispatch(addLogEntry(createLogEntry(
          'turn-ended',
          gameState.turn,
          `${endingPlayer.name} ends their turn.`,
          {
            playerId: endingPlayer.id,
            playerName: endingPlayer.name,
            playerColor: endingPlayer.color,
            visibility: 'all',
          }
        )));
      }

      // Dev card limits and open offers only last for the turn
      if (endingPlayer) dispatch(resetTurnFlags(endingPlayer.id));
      dispatch(clearAllOffers());

      // Advance turn and set next player
      dispatch(nextTurn());
      dispatch(setCurrentPlayer(nextPlayerId));
      dispatch(setPhase('roll'));
      console.log(`End turn - moving to player: ${nextPlayerId}`);
      break;
    }

    case 'OFFER_TRADE': {
      const offer = (action as any).offer;
      const playerId = (action as any).playerId;

      if (offer) {
        // Create an extended trade offer with tracking info
        const extendedOffer: TradeOfferExtended = {
          id: uuidv4(),
          fromPlayerId: playerId,
          toPlayerId: offer.toPlayerId, // null means to all players
          offering: offer.offering || {},
          requesting: offer.requesting || {},
          isActive: true,
          declinedBy: [],
          createdAt: Date.now(),
          timeoutMs: TRADE_OFFER_TIMEOUT_MS,
          counterOffers: {},
          respondedBy: [],
          status: 'pending',
        };

        // Add to outgoing offers for the sender
        dispatch(addOutgoingOffer(extendedOffer));

        // Add to incoming offers for recipients
        // If toPlayerId is null, it goes to all other players
        // If toPlayerId is specific, it only goes to that player
        dispatch(addIncomingOffer(extendedOffer));

        // Log the trade offer
        const offeringPlayer = playersState.players.find(p => p.id === playerId);
        const targetPlayer = offer.toPlayerId
          ? playersState.players.find(p => p.id === offer.toPlayerId)
          : null;

        const offeringStr = Object.entries(extendedOffer.offering)
          .filter(([, amt]) => (amt || 0) > 0)
          .map(([res, amt]) => `${amt} ${res}`)
          .join(', ');

        const requestingStr = Object.entries(extendedOffer.requesting)
          .filter(([, amt]) => (amt || 0) > 0)
          .map(([res, amt]) => `${amt} ${res}`)
          .join(', ');

        const targetStr = targetPlayer ? targetPlayer.name : 'all players';

        dispatch(addLogEntry(createLogEntry(
          'trade-offer',
          gameState.turn,
          isOpenRequest(extendedOffer)
            ? `${offeringPlayer?.name || 'Player'} asks ${targetStr} for ${requestingStr}.`
            : `${offeringPlayer?.name || 'Player'} offers ${offeringStr} for ${requestingStr} to ${targetStr}.`,
          {
            playerId,
            playerName: offeringPlayer?.name,
            playerColor: offeringPlayer?.color,
            visibility: 'all',
            data: {
              offerId: extendedOffer.id,
              offering: extendedOffer.offering,
              requesting: extendedOffer.requesting,
              targetPlayerId: offer.toPlayerId,
            },
          }
        )));

        console.log('Trade offer created:', {
          id: extendedOffer.id,
          from: extendedOffer.fromPlayerId,
          to: extendedOffer.toPlayerId || 'all players',
          offering: extendedOffer.offering,
          requesting: extendedOffer.requesting,
        });
      }
      break;
    }

    case 'ACCEPT_TRADE':
    case 'CONFIRM_TRADE': {
      const offerId = (action as any).offerId;
      const confirming = action.type === 'CONFIRM_TRADE';
      const acceptingPlayerId = confirming ? (action as any).partnerId : (action as any).playerId;

      // The player whose turn it is has the last word: a yes from anyone else
      // only tells them who is ready
      if (!confirming && acceptingPlayerId !== gameState.currentPlayerId) {
        dispatch(addAcceptedBy({ offerId, playerId: acceptingPlayerId }));
        break;
      }

      if (offerId && acceptingPlayerId) {
        // Find the trade offer in the trade state
        const tradeState = state.trade;
        const offer = tradeState.outgoingOffers.find(o => o.id === offerId) ||
                      tradeState.incomingOffers.find(o => o.id === offerId);

        if (offer && offer.isActive && offer.status === 'pending') {
          const fromPlayerId = offer.fromPlayerId;
          const offering = offer.offering;
          const requesting = offer.requesting;

          // Verify both players have enough resources
          const fromPlayer = playersState.players.find(p => p.id === fromPlayerId);
          const toPlayer = playersState.players.find(p => p.id === acceptingPlayerId);

          if (fromPlayer && toPlayer) {
            // Check if the offering player has the resources they're offering
            const canFromAfford = Object.entries(offering).every(([resource, amount]) => {
              const res = resource as ResourceType;
              return (fromPlayer.resources[res] || 0) >= (amount || 0);
            });

            // Check if the accepting player has the resources being requested
            const canToAfford = Object.entries(requesting).every(([resource, amount]) => {
              const res = resource as ResourceType;
              return (toPlayer.resources[res] || 0) >= (amount || 0);
            });

            if (canFromAfford && canToAfford) {
              // Execute the trade: Transfer resources
              // Remove offering from sender, add to accepter
              dispatch(removeResources({ playerId: fromPlayerId, resources: offering as Partial<ResourceCounts> }));
              dispatch(addResources({ playerId: acceptingPlayerId, resources: offering as Partial<ResourceCounts> }));

              // Remove requesting from accepter, add to sender
              dispatch(removeResources({ playerId: acceptingPlayerId, resources: requesting as Partial<ResourceCounts> }));
              dispatch(addResources({ playerId: fromPlayerId, resources: requesting as Partial<ResourceCounts> }));

              // Update trade stats
              dispatch(incrementTradesMade(fromPlayerId));
              dispatch(incrementTradesMade(acceptingPlayerId));

              // Taking a counter-offer also settles the offer it answered, and
              // the other answers to it
              const original = offer.originalOfferId ?? offerId;
              const settled = tradeState.outgoingOffers
                .filter((o) => o.originalOfferId === original)
                .map((o) => o.id);
              for (const id of new Set([offerId, original, ...settled])) {
                dispatch(removeOutgoingOffer(id));
                dispatch(removeIncomingOffer(id));
              }

              // Log the accepted trade
              const offeredStr = Object.entries(offering)
                .filter(([, amt]) => (amt || 0) > 0)
                .map(([res, amt]) => `${amt} ${res}`)
                .join(', ');

              const requestedStr = Object.entries(requesting)
                .filter(([, amt]) => (amt || 0) > 0)
                .map(([res, amt]) => `${amt} ${res}`)
                .join(', ');

              dispatch(addLogEntry(createLogEntry(
                'trade-accept',
                gameState.turn,
                `${toPlayer.name} accepted trade with ${fromPlayer.name}: gave ${requestedStr} for ${offeredStr}.`,
                {
                  playerId: acceptingPlayerId,
                  playerName: toPlayer.name,
                  playerColor: toPlayer.color,
                  visibility: 'all',
                  data: {
                    offerId,
                    tradePartnerId: fromPlayerId,
                    tradePartnerName: fromPlayer.name,
                    offering,
                    requesting,
                  },
                }
              )));

              console.log('Trade accepted:', {
                offerId,
                from: fromPlayerId,
                acceptedBy: acceptingPlayerId,
                offered: offering,
                requested: requesting,
              });
            } else {
              console.log('Trade failed: insufficient resources', { canFromAfford, canToAfford });
            }
          }
        }
      }
      break;
    }

    case 'DECLINE_TRADE': {
      const offerId = (action as any).offerId;
      const decliningPlayerId = (action as any).playerId;

      if (offerId && decliningPlayerId) {
        const offer = state.trade.outgoingOffers.find((o) => o.id === offerId)!;
        const others = playersState.players.filter((p) => p.id !== offer.fromPlayerId);
        const everyoneDeclined =
          offer.toPlayerId !== null ||
          others.every((p) => p.id === decliningPlayerId || offer.declinedBy.includes(p.id));

        if (everyoneDeclined) {
          dispatch(removeOutgoingOffer(offerId));
          dispatch(removeIncomingOffer(offerId));
        } else {
          // Still open for the other players
          dispatch(addDeclinedBy({ offerId, playerId: decliningPlayerId }));
        }

        const decliner = playersState.players.find((p) => p.id === decliningPlayerId);
        dispatch(addLogEntry(createLogEntry(
          'trade-decline',
          gameState.turn,
          `${decliner?.name || 'Player'} declined the trade.`,
          {
            playerId: decliningPlayerId,
            playerName: decliner?.name,
            playerColor: decliner?.color,
            visibility: 'all',
          }
        )));

        console.log('Trade declined:', { offerId, by: decliningPlayerId });
      }
      break;
    }

    case 'COUNTER_OFFER': {
      const originalOfferId = (action as any).originalOfferId;
      const counterOffer = (action as any).counterOffer;
      const counteringPlayerId = (action as any).playerId;

      if (originalOfferId && counterOffer && counteringPlayerId) {
        // Find the original offer
        const tradeState = state.trade;
        const originalOffer = tradeState.outgoingOffers.find(o => o.id === originalOfferId) ||
                              tradeState.incomingOffers.find(o => o.id === originalOfferId);

        if (originalOffer) {
          // Create a new trade offer as a counter-offer
          const newCounterOffer: TradeOfferExtended = {
            id: uuidv4(),
            fromPlayerId: counteringPlayerId,
            toPlayerId: originalOffer.fromPlayerId, // Send back to original offerer
            offering: counterOffer.offering || {},
            requesting: counterOffer.requesting || {},
            isActive: true,
            declinedBy: [],
            createdAt: Date.now(),
            timeoutMs: TRADE_OFFER_TIMEOUT_MS,
            counterOffers: {},
            respondedBy: [],
            status: 'pending',
            originalOfferId: originalOfferId,
          };

          const nobodyLeft = state.players.players.every(
            (p) =>
              p.id === originalOffer.fromPlayerId ||
              p.id === counteringPlayerId ||
              originalOffer.declinedBy.includes(p.id)
          );
          if (originalOffer.toPlayerId || nobodyLeft) {
            dispatch(removeOutgoingOffer(originalOfferId));
            dispatch(removeIncomingOffer(originalOfferId));
          } else {
            dispatch(addDeclinedBy({ offerId: originalOfferId, playerId: counteringPlayerId }));
          }

          // Add the counter-offer as a new incoming offer for the original offerer
          dispatch(addOutgoingOffer(newCounterOffer));
          dispatch(addIncomingOffer(newCounterOffer));

          console.log('Counter-offer created:', {
            originalOfferId,
            newOfferId: newCounterOffer.id,
            from: counteringPlayerId,
            to: originalOffer.fromPlayerId,
            offering: newCounterOffer.offering,
            requesting: newCounterOffer.requesting,
          });
        }
      }
      break;
    }

    case 'CANCEL_TRADE': {
      const offerId = (action as any).offerId;
      const cancellingPlayerId = (action as any).playerId;

      if (offerId && cancellingPlayerId) {
        // Update status and remove the offer
        dispatch(updateOutgoingOfferStatus({ offerId, status: 'cancelled' }));
        dispatch(updateIncomingOfferStatus({ offerId, status: 'cancelled' }));

        dispatch(removeOutgoingOffer(offerId));
        dispatch(removeIncomingOffer(offerId));

        console.log('Trade cancelled:', { offerId, by: cancellingPlayerId });
      }
      break;
    }

    case 'BANK_TRADE': {
      const playerId = (action as any).playerId;
      const give = (action as any).give;
      const receive = (action as any).receive;

      if (playerId && give && receive) {
        // Remove resources from player
        dispatch(removeResources({
          playerId,
          resources: { [give.resource]: give.amount },
        }));

        // Add resources to bank
        dispatch(addToBank({ [give.resource]: give.amount }));

        // Add resources to player
        dispatch(addResources({
          playerId,
          resources: { [receive.resource]: receive.amount },
        }));

        // Remove resources from bank
        dispatch(removeFromBank({ [receive.resource]: receive.amount }));

        // Log the bank trade
        const bankTradePlayer = playersState.players.find(p => p.id === playerId);
        if (bankTradePlayer) {
          dispatch(addLogEntry(createLogEntry(
            'bank-trade',
            gameState.turn,
            `${bankTradePlayer.name} traded ${give.amount} ${give.resource} to the bank for ${receive.amount} ${receive.resource}.`,
            {
              playerId,
              playerName: bankTradePlayer.name,
              playerColor: bankTradePlayer.color,
              visibility: 'all',
              data: {
                give: { resource: give.resource, amount: give.amount },
                receive: { resource: receive.resource, amount: receive.amount },
              },
            }
          )));

          // Update trade stats
          dispatch(incrementTradesMade(playerId));
        }

        console.log(`Bank trade: ${give.amount} ${give.resource} for ${receive.amount} ${receive.resource}`);
      }
      break;
    }

    // ============================================================================
    // Development Card Actions
    // ============================================================================

    case 'BUY_DEVELOPMENT_CARD': {
      const playerId = (action as any).playerId || gameState.currentPlayerId;
      const player = playersState.players.find(p => p.id === playerId);

      if (player && gameState.developmentDeckCount > 0) {
        // Check if player can afford it (ore, grain, wool)
        if (player.resources.ore >= 1 && player.resources.grain >= 1 && player.resources.wool >= 1) {
          const cardType = drawDevCard(
            state.board.tiles.length,
            playersState.players.flatMap((p) => p.developmentCards.map((c) => c.type))
          );
          if (!cardType) break;

          // Create the development card
          const newCard: DevelopmentCard = {
            id: uuidv4(),
            type: cardType,
            turnBought: gameState.turn,
            isPlayed: false,
          };

          // Deduct resources from player
          dispatch(removeResources({
            playerId,
            resources: { ore: 1, grain: 1, wool: 1 },
          }));

          // Add resources to bank
          dispatch(addToBank({ ore: 1, grain: 1, wool: 1 }));

          // Add card to player's hand
          dispatch(addCard({ playerId, card: newCard }));

          // Decrement deck count
          dispatch(decrementDevDeck());

          dispatch(addLogEntry(createLogEntry(
            'dev-card-played',
            gameState.turn,
            `${player.name} bought a development card.`,
            {
              playerId,
              playerName: player.name,
              playerColor: player.color,
              visibility: 'all',
            }
          )));

        } else {
          console.log('Player cannot afford development card');
        }
      }
      break;
    }

    case 'PLAY_KNIGHT': {
      const playerId = (action as any).playerId || gameState.currentPlayerId;
      const player = playersState.players.find(p => p.id === playerId);

      if (player) {
        // Find an unplayed knight card that wasn't bought this turn
        const knightCard = player.developmentCards.find(
          c => c.type === 'knight' && !c.isPlayed && c.turnBought !== gameState.turn
        );

        if (knightCard) {
          // Mark card as played
          dispatch(setDevCardPlayedThisTurn(true));
          dispatch(markCardPlayed({ playerId, cardId: knightCard.id }));

          // Increment army size
          dispatch(incrementArmySize(playerId));

          const newArmySize = player.armySize + 1;

          // Log knight card played
          dispatch(addLogEntry(createLogEntry(
            'dev-card-played',
            gameState.turn,
            `${player.name} played a Knight card.`,
            {
              playerId,
              playerName: player.name,
              playerColor: player.color,
              visibility: 'all',
              data: { cardType: 'knight', armySize: newArmySize },
            }
          )));

          // Enter robber move phase (Knight does NOT trigger discard phase)
          dispatch(setPhase('robber-move'));

          console.log(`Player ${player.name} played Knight card (army size: ${newArmySize})`);
        } else {
          console.log('No playable knight card found');
        }
      }
      break;
    }

    case 'PLAY_ROAD_BUILDING': {
      const playerId = (action as any).playerId || gameState.currentPlayerId;
      const player = playersState.players.find(p => p.id === playerId);

      if (player) {
        // Find an unplayed road building card that wasn't bought this turn
        const rbCard = player.developmentCards.find(
          c => c.type === 'roadBuilding' && !c.isPlayed && c.turnBought !== gameState.turn
        );

        if (rbCard) {
          // Mark card as played
          dispatch(setDevCardPlayedThisTurn(true));
          dispatch(markCardPlayed({ playerId, cardId: rbCard.id }));

          // Set road building remaining to 2 (or fewer if player has fewer roads)
          const roadsToPlace = Math.min(2, player.roadsRemaining || 2);
          dispatch(setRoadBuildingRemaining(roadsToPlace));

          // Enter road building phase
          dispatch(setPhase('road-building'));

          dispatch(addLogEntry(createLogEntry(
            'dev-card-played',
            gameState.turn,
            `${player.name} played Road Building.`,
            {
              playerId,
              playerName: player.name,
              playerColor: player.color,
              visibility: 'all',
            }
          )));

        } else {
          console.log('No playable road building card found');
        }
      }
      break;
    }

    case 'PLAY_YEAR_OF_PLENTY': {
      const playerId = (action as any).playerId || gameState.currentPlayerId;
      const resources = (action as any).resources as [ResourceType, ResourceType];
      const player = playersState.players.find(p => p.id === playerId);

      if (player && resources && resources.length === 2) {
        // Find an unplayed year of plenty card that wasn't bought this turn
        const yopCard = player.developmentCards.find(
          c => c.type === 'yearOfPlenty' && !c.isPlayed && c.turnBought !== gameState.turn
        );

        if (yopCard) {
          const [res1, res2] = resources;

          // Check bank has resources
          const sameResource = res1 === res2;
          const bankHasEnough = sameResource
            ? gameState.bank[res1] >= 2
            : gameState.bank[res1] >= 1 && gameState.bank[res2] >= 1;

          if (bankHasEnough) {
            // Mark card as played
            dispatch(setDevCardPlayedThisTurn(true));
          dispatch(markCardPlayed({ playerId, cardId: yopCard.id }));

            // Add resources to player
            const resourcesToAdd: Partial<Record<ResourceType, number>> = {};
            resourcesToAdd[res1] = (resourcesToAdd[res1] || 0) + 1;
            resourcesToAdd[res2] = (resourcesToAdd[res2] || 0) + 1;
            dispatch(addResources({ playerId, resources: resourcesToAdd }));

            // Remove from bank
            dispatch(removeFromBank(resourcesToAdd));

          dispatch(addLogEntry(createLogEntry(
            'dev-card-played',
            gameState.turn,
            `${player.name} played Year of Plenty: ${RESOURCE_LABELS[res1]} and ${RESOURCE_LABELS[res2]}.`,
            {
              playerId,
              playerName: player.name,
              playerColor: player.color,
              visibility: 'all',
            }
          )));

          } else {
            console.log('Bank does not have enough resources for Year of Plenty');
          }
        } else {
          console.log('No playable Year of Plenty card found');
        }
      }
      break;
    }

    case 'PLAY_MONOPOLY': {
      const playerId = (action as any).playerId || gameState.currentPlayerId;
      const resource = (action as any).resource as ResourceType;
      const player = playersState.players.find(p => p.id === playerId);

      if (player && resource) {
        // Find an unplayed monopoly card that wasn't bought this turn
        const monCard = player.developmentCards.find(
          c => c.type === 'monopoly' && !c.isPlayed && c.turnBought !== gameState.turn
        );

        if (monCard) {
          // Mark card as played
          dispatch(setDevCardPlayedThisTurn(true));
          dispatch(markCardPlayed({ playerId, cardId: monCard.id }));

          // Calculate total resources to steal from all other players
          let totalStolen = 0;
          for (const otherPlayer of playersState.players) {
            if (otherPlayer.id !== playerId) {
              const amount = otherPlayer.resources[resource];
              if (amount > 0) {
                totalStolen += amount;
                // Remove resources from other player
                dispatch(removeResources({
                  playerId: otherPlayer.id,
                  resources: { [resource]: amount },
                }));
              }
            }
          }

          // Add stolen resources to monopoly player
          if (totalStolen > 0) {
            dispatch(addResources({
              playerId,
              resources: { [resource]: totalStolen },
            }));
          }

          dispatch(addLogEntry(createLogEntry(
            'dev-card-played',
            gameState.turn,
            `${player.name} played Monopoly and took ${totalStolen} ${RESOURCE_LABELS[resource]}.`,
            {
              playerId,
              playerName: player.name,
              playerColor: player.color,
              visibility: 'all',
            }
          )));

        } else {
          console.log('No playable Monopoly card found');
        }
      }
      break;
    }

    // ============================================================================
    // Robber-related Actions
    // ============================================================================

    case 'DISCARD_RESOURCES': {
      const playerId = (action as any).playerId;
      const resourcesToDiscard = (action as any).resources as Partial<ResourceCounts>;
      const player = playersState.players.find(p => p.id === playerId);

      if (player && resourcesToDiscard) {
        // Calculate expected discard amount
        const cardCount = Object.values(player.resources).reduce((sum, c) => sum + c, 0);
        const expectedDiscard = Math.floor(cardCount / 2);
        const actualDiscard = Object.values(resourcesToDiscard).reduce((sum, c) => sum + (c || 0), 0);

        // Validate discard amount
        if (actualDiscard !== expectedDiscard) {
          console.log(`Discard mismatch: expected ${expectedDiscard}, got ${actualDiscard}`);
          // Allow anyway for flexibility - the player may have counted differently
        }

        // Remove the discarded resources from player
        dispatch(removeResources({ playerId, resources: resourcesToDiscard }));

        // Add discarded resources back to bank
        dispatch(addToBank(resourcesToDiscard));

        // Remove this player from pending discard
        dispatch(removePendingDiscard(playerId));

        // Log the discard
        const discardedResourcesList = Object.entries(resourcesToDiscard)
          .filter(([_, amt]) => amt && amt > 0)
          .map(([res, amt]) => `${amt} ${res}`)
          .join(', ');

        dispatch(addLogEntry(createLogEntry(
          'discard',
          gameState.turn,
          `${player.name} discarded ${actualDiscard} cards (${discardedResourcesList})`,
          {
            playerId,
            playerName: player.name,
            playerColor: player.color,
            visibility: 'all',
            data: { resources: resourcesToDiscard, count: actualDiscard },
          }
        )));

        console.log(`Player ${player.name} discarded: ${discardedResourcesList}`);

        // Check if all players have finished discarding
        const updatedPendingDiscard = gameState.pendingDiscard.filter(id => id !== playerId);
        if (updatedPendingDiscard.length === 0) {
          // All done discarding, move to robber phase
          dispatch(setPhase('robber-move'));

          const currentPlayer = playersState.players.find(p => p.id === gameState.currentPlayerId);
          dispatch(addLogEntry(createLogEntry(
            'robber-move-start',
            gameState.turn,
            `${currentPlayer?.name || 'Player'} must move the robber.`,
            {
              playerId: gameState.currentPlayerId || undefined,
              playerName: currentPlayer?.name,
              playerColor: currentPlayer?.color,
              visibility: 'all',
            }
          )));

          console.log('All players have discarded. Entering robber-move phase.');
        }
      }
      break;
    }

    case 'MOVE_ROBBER': {
      const playerId = (action as any).playerId;
      const hex = (action as any).hex as HexCoord;
      const player = playersState.players.find(p => p.id === playerId);

      if (hex && player) {
        // Move the robber to the new hex
        dispatch(moveRobberAction(hex));

        // Log the robber move
        dispatch(addLogEntry(createLogEntry(
          'robber-move',
          gameState.turn,
          `${player.name} moved the robber.`,
          {
            playerId,
            playerName: player.name,
            playerColor: player.color,
            visibility: 'all',
            data: { hex },
          }
        )));

        console.log(`Robber moved to hex (${hex.q}, ${hex.r}) by ${player.name}`);

        const potentialVictims = stealVictims(state.board, playersState.players, hex, playerId).map(
          (p) => p.id
        );

        if (potentialVictims.length === 0) {
          // No one to steal from, go back to main phase
          dispatch(setPhase(phaseAfterCard(gameState)));

          dispatch(addLogEntry(createLogEntry(
            'robber-no-steal',
            gameState.turn,
            `${player.name} moved the robber but there is no one to steal from.`,
            {
              playerId,
              playerName: player.name,
              playerColor: player.color,
              visibility: 'all',
            }
          )));

          console.log('No potential victims, returning to main phase');
        } else if (potentialVictims.length === 1) {
          // Only one victim, auto-steal
          const victimId = potentialVictims[0];
          const victimPlayer = playersState.players.find(p => p.id === victimId);

          if (victimPlayer) {
            // Get victim's resources and pick a random one
            const victimResources = Object.entries(victimPlayer.resources)
              .filter(([_, amt]) => amt > 0);

            if (victimResources.length > 0) {
              // Pick a random resource
              const randomIndex = Math.floor(Math.random() * victimResources.length);
              const [stolenResource] = victimResources[randomIndex];

              // Transfer one of that resource
              dispatch(removeResources({
                playerId: victimId,
                resources: { [stolenResource]: 1 },
              }));
              dispatch(addResources({
                playerId,
                resources: { [stolenResource]: 1 },
              }));

              // Update stats
              dispatch(incrementTimesRobbed(playerId));
              dispatch(incrementTimesWasRobbed(victimId));

              // Log the steal (resource type visible only to involved parties)
              dispatch(addLogEntry(createLogEntry(
                'robber-steal',
                gameState.turn,
                `${player.name} stole 1 card from ${victimPlayer.name}.`,
                {
                  playerId,
                  playerName: player.name,
                  playerColor: player.color,
                  visibility: 'all',
                  data: { victimId, victimName: victimPlayer.name },
                }
              )));

              // Private log for the players involved showing what was stolen
              dispatch(addLogEntry(createLogEntry(
                'robber-steal-detail',
                gameState.turn,
                `${player.name} stole 1 ${stolenResource} from ${victimPlayer.name}.`,
                {
                  playerId,
                  playerName: player.name,
                  playerColor: player.color,
                  visibility: 'involved',
                  data: { victimId, resource: stolenResource },
                }
              )));

            }
          }

          dispatch(setPhase(phaseAfterCard(gameState)));
        } else {
          // Multiple potential victims, enter steal phase
          dispatch(setPhase('robber-steal'));
          console.log(`Multiple steal targets: ${potentialVictims.join(', ')}. Entering robber-steal phase.`);
        }
      }
      break;
    }

    case 'STEAL_RESOURCE': {
      const playerId = (action as any).playerId;
      const victimId = (action as any).victimId;
      const player = playersState.players.find(p => p.id === playerId);
      const victimPlayer = playersState.players.find(p => p.id === victimId);

      if (player && victimPlayer) {
        // Get victim's resources and pick a random one
        const victimResources = Object.entries(victimPlayer.resources)
          .filter(([_, amt]) => amt > 0);

        if (victimResources.length > 0) {
          // Pick a random resource
          const randomIndex = Math.floor(Math.random() * victimResources.length);
          const [stolenResource] = victimResources[randomIndex];

          // Transfer one of that resource
          dispatch(removeResources({
            playerId: victimId,
            resources: { [stolenResource]: 1 },
          }));
          dispatch(addResources({
            playerId,
            resources: { [stolenResource]: 1 },
          }));

          // Update stats
          dispatch(incrementTimesRobbed(playerId));
          dispatch(incrementTimesWasRobbed(victimId));

          // Log the steal
          dispatch(addLogEntry(createLogEntry(
            'robber-steal',
            gameState.turn,
            `${player.name} stole 1 card from ${victimPlayer.name}.`,
            {
              playerId,
              playerName: player.name,
              playerColor: player.color,
              visibility: 'all',
              data: { victimId, victimName: victimPlayer.name },
            }
          )));

          // Private log for the players involved showing what was stolen
          dispatch(addLogEntry(createLogEntry(
            'robber-steal-detail',
            gameState.turn,
            `${player.name} stole 1 ${stolenResource} from ${victimPlayer.name}.`,
            {
              playerId,
              playerName: player.name,
              playerColor: player.color,
              visibility: 'involved',
              data: { victimId, resource: stolenResource },
            }
          )));

        } else {
          console.log(`${victimPlayer.name} has no resources to steal`);
        }

        // Return to main phase
        dispatch(setPhase(phaseAfterCard(gameState)));
      }
      break;
    }

    case 'SKIP_STEAL': {
      const playerId = (action as any).playerId;
      const player = playersState.players.find(p => p.id === playerId);

      // Log skipping steal
      dispatch(addLogEntry(createLogEntry(
        'robber-skip-steal',
        gameState.turn,
        `${player?.name || 'Player'} chose not to steal.`,
        {
          playerId,
          playerName: player?.name,
          playerColor: player?.color,
          visibility: 'all',
        }
      )));

      console.log(`${player?.name} skipped stealing`);

      // Return to main phase
      dispatch(setPhase(phaseAfterCard(gameState)));
      break;
    }

    default:
      console.log(`Applying action: ${action.type}`);
  }
}

// ============================================================================
// State Broadcasting
// ============================================================================

/**
 * Create a game state message for broadcasting
 */
export function createGameStateMessage(
  state: GameState,
  sequence: number
): HostMessage {
  return {
    type: 'GAME_STATE',
    state,
    sequence,
  };
}

/**
 * Create a lobby state message for broadcasting
 */
export function createLobbyStateMessage(state: LobbyState): HostMessage {
  return {
    type: 'LOBBY_STATE',
    state,
  };
}

/**
 * Broadcast the current state to all connected peers
 */
export function broadcastState(
  state: RootState,
  hostState: HostState,
  broadcast: BroadcastFn
): number {
  hostState.sequence++;

  // Convert RootState to GameState for network transmission
  // This would need to extract the relevant parts of the state
  const gameState = extractGameState(state);

  const message = createGameStateMessage(gameState, hostState.sequence);
  broadcast(message);

  return hostState.sequence;
}

/**
 * Extract GameState from RootState for network transmission
 */
function extractGameState(state: RootState): GameState {
  // This would combine the various slices into a single GameState object
  // Implementation depends on actual slice structure
  return {
    roomCode: '', // From lobby state
    mode: state.game.mode,
    settings: state.game.settings,
    phase: state.game.phase,
    turn: state.game.turn,
    currentPlayerId: state.game.currentPlayerId || '',
    turnTimeRemaining: state.game.turnTimeRemaining,
    tiles: [], // From board state
    buildings: [], // From board state
    roads: [], // From board state
    ports: [], // From board state
    players: [], // From players state
    turnOrder: [], // From game state
    robberLocation: { q: 0, r: 0 }, // From board state
    developmentDeckCount: state.game.developmentDeckCount,
    bank: {
      brick: 19,
      lumber: 19,
      ore: 19,
      grain: 19,
      wool: 19,
    },
    longestRoad: null,
    largestArmy: null,
    log: [], // From log state
    chat: [], // From log state
  };
}

// ============================================================================
// Player Management
// ============================================================================

/**
 * Handle a player joining the room
 */
export function handlePlayerJoin(
  player: LobbyPlayer,
  hostState: HostState,
  broadcast: BroadcastFn
): LobbyState | null {
  if (!hostState.lobbyState) {
    return null;
  }

  // Add player to lobby
  hostState.lobbyState.players.push(player);
  hostState.connectedPlayers.add(player.id);

  // Clear any disconnect timeout
  const disconnectData = hostState.disconnectedPlayers.get(player.id);
  if (disconnectData) {
    clearTimeout(disconnectData.timeout);
    hostState.disconnectedPlayers.delete(player.id);
  }

  // Broadcast player connected
  broadcast({
    type: 'PLAYER_CONNECTED',
    player,
  });

  // Broadcast updated lobby state
  broadcast({
    type: 'LOBBY_STATE',
    state: hostState.lobbyState,
  });

  return hostState.lobbyState;
}

/**
 * Handle a player leaving the room
 */
export function handlePlayerLeave(
  playerId: string,
  hostState: HostState,
  broadcast: BroadcastFn,
  disconnectTimeoutMs: number = 60000
): void {
  if (!hostState.lobbyState) {
    return;
  }

  const player = hostState.lobbyState.players.find(p => p.id === playerId);
  if (!player) {
    return;
  }

  hostState.connectedPlayers.delete(playerId);

  // Set disconnect timeout
  const timeout = setTimeout(() => {
    // Remove player from lobby after timeout
    if (hostState.lobbyState) {
      hostState.lobbyState.players = hostState.lobbyState.players.filter(
        p => p.id !== playerId
      );
      hostState.disconnectedPlayers.delete(playerId);

      // Broadcast updated lobby state
      broadcast({
        type: 'LOBBY_STATE',
        state: hostState.lobbyState,
      });
    }
  }, disconnectTimeoutMs);

  hostState.disconnectedPlayers.set(playerId, {
    timestamp: Date.now(),
    timeout,
  });

  // Mark player as disconnected
  player.isConnected = false;

  // Broadcast disconnection
  broadcast({
    type: 'PLAYER_DISCONNECTED',
    playerId,
    playerName: player.name,
    timeoutSeconds: Math.floor(disconnectTimeoutMs / 1000),
  });
}

/**
 * Handle a player reconnecting
 */
export function handlePlayerReconnect(
  playerId: string,
  hostState: HostState,
  broadcast: BroadcastFn
): boolean {
  if (!hostState.lobbyState) {
    return false;
  }

  const player = hostState.lobbyState.players.find(p => p.id === playerId);
  if (!player) {
    return false;
  }

  // Clear disconnect timeout
  const disconnectData = hostState.disconnectedPlayers.get(playerId);
  if (disconnectData) {
    clearTimeout(disconnectData.timeout);
    hostState.disconnectedPlayers.delete(playerId);
  }

  // Mark as connected
  player.isConnected = true;
  hostState.connectedPlayers.add(playerId);

  // Broadcast reconnection
  broadcast({
    type: 'PLAYER_RECONNECTED',
    playerId,
    playerName: player.name,
  });

  return true;
}

// ============================================================================
// Host Migration
// ============================================================================

/**
 * Migrate host role to a new player
 * Called when current host disconnects
 */
export function migrateHost(
  newHostId: string,
  hostState: HostState,
  broadcast: BroadcastFn
): boolean {
  if (!hostState.lobbyState) {
    return false;
  }

  const previousHostId = hostState.lobbyState.hostId;
  const newHost = hostState.lobbyState.players.find(p => p.id === newHostId);

  if (!newHost) {
    return false;
  }

  // Update host in lobby state
  const previousHost = hostState.lobbyState.players.find(p => p.id === previousHostId);
  if (previousHost) {
    previousHost.isHost = false;
  }

  newHost.isHost = true;
  hostState.lobbyState.hostId = newHostId;

  // Broadcast host migration
  broadcast({
    type: 'HOST_MIGRATED',
    newHostId,
    newHostName: newHost.name,
    previousHostId,
  });

  return true;
}

/**
 * Select the next host from connected players
 * Uses join order to determine priority
 */
export function selectNextHost(hostState: HostState): string | null {
  if (!hostState.lobbyState) {
    return null;
  }

  // Find the next connected player by join order
  const connectedPlayers = hostState.lobbyState.players
    .filter(p => p.isConnected && hostState.connectedPlayers.has(p.id))
    .sort((a, b) => a.joinOrder - b.joinOrder);

  if (connectedPlayers.length === 0) {
    return null;
  }

  return connectedPlayers[0].id;
}

// ============================================================================
// Lobby Management
// ============================================================================

/**
 * Initialize lobby state when creating a room
 */
export function initializeLobbyState(
  roomCode: string,
  hostPlayer: LobbyPlayer,
  settings: GameSettings
): LobbyState {
  return {
    roomCode,
    hostId: hostPlayer.id,
    players: [hostPlayer],
    settings,
    isStarting: false,
  };
}

/**
 * Update lobby settings (host only)
 */
export function updateLobbySettings(
  settings: Partial<GameSettings>,
  hostState: HostState,
  broadcast: BroadcastFn
): LobbyState | null {
  if (!hostState.lobbyState) {
    return null;
  }

  hostState.lobbyState.settings = {
    ...hostState.lobbyState.settings,
    ...settings,
  };

  broadcast({
    type: 'LOBBY_STATE',
    state: hostState.lobbyState,
  });

  return hostState.lobbyState;
}

/**
 * Handle player color selection
 */
export function handleColorSelection(
  playerId: string,
  color: PlayerColor,
  hostState: HostState,
  broadcast: BroadcastFn
): boolean {
  if (!hostState.lobbyState) {
    return false;
  }

  // Check if color is already taken
  const colorTaken = hostState.lobbyState.players.some(
    p => p.id !== playerId && p.color === color
  );

  if (colorTaken) {
    return false;
  }

  const player = hostState.lobbyState.players.find(p => p.id === playerId);
  if (!player) {
    return false;
  }

  player.color = color;

  broadcast({
    type: 'LOBBY_STATE',
    state: hostState.lobbyState,
  });

  return true;
}

/**
 * Handle player ready status change
 */
export function handleReadyStatus(
  playerId: string,
  isReady: boolean,
  hostState: HostState,
  broadcast: BroadcastFn
): void {
  if (!hostState.lobbyState) {
    return;
  }

  const player = hostState.lobbyState.players.find(p => p.id === playerId);
  if (!player) {
    return;
  }

  player.isReady = isReady;

  broadcast({
    type: 'LOBBY_STATE',
    state: hostState.lobbyState,
  });
}

/**
 * Check if game can start (all players ready, valid player count)
 */
export function canStartGame(hostState: HostState): boolean {
  if (!hostState.lobbyState) {
    return false;
  }

  const { players, settings } = hostState.lobbyState;

  // Check minimum players
  if (players.length < 3) {
    return false;
  }

  // Check maximum players
  if (players.length > settings.playerCount) {
    return false;
  }

  // Check all players have colors and are ready
  const allReady = players.every(p => p.color !== null && p.isReady);

  return allReady;
}

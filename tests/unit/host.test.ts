import { beforeEach, describe, expect, it } from 'vitest';
import { store } from '@/game/state';
import { addPlayer, resetLobby, setSettings } from '@/game/state/slices/lobbySlice';
import { getAdjacentHexes } from '@/utils/vertex';
import { hostManager } from '@/network/hostManager';
import { validRoads, validSetupRoads, validSetupSettlements } from '@/utils/placement';

/* eslint-disable @typescript-eslint/no-explicit-any */
const state = () => store.getState() as any;
const player = (id: string) => state().players.players.find((p: any) => p.id === id);
const act = (id: string, action: any) => hostManager.handleAction(id, action);
const give = (playerId: string, resources: any) =>
  store.dispatch({ type: 'players/addResources', payload: { playerId, resources } });
const setPhase = (phase: string) => store.dispatch({ type: 'game/setPhase', payload: phase });
const card = (playerId: string, type: string, turnBought = -1) =>
  store.dispatch({
    type: 'players/addCard',
    payload: { playerId, card: { id: `${type}-1`, type, turnBought, purchasedTurn: turnBought, isPlayed: false } },
  });
const total = (id: string) =>
  ['brick', 'lumber', 'ore', 'grain', 'wool'].reduce((n, r) => n + player(id).resources[r], 0);

beforeEach(() => {
  hostManager.stop();
  store.dispatch(resetLobby());
  store.dispatch(setSettings({ mapType: 'random' }));
  for (const [id, name, color] of [['a', 'Alma', 'red'], ['b', 'Bo', 'blue'], ['c', 'Cai', 'green']]) {
    store.dispatch(
      addPlayer({ id, name, color, isReady: true, isConnected: true, isHost: id === 'a' } as any)
    );
  }
  hostManager.startGame(['a', 'b', 'c']);
  hostManager.stop();
  (hostManager as any).active = true;
  setPhase('main');
});

const offer = (toPlayerId: string | null = null) =>
  act('a', { type: 'OFFER_TRADE', offer: { toPlayerId, offering: { brick: 1 }, requesting: { ore: 2 } } });
const openOffers = () => state().trade.outgoingOffers;

describe('trading', () => {
  beforeEach(() => {
    give('a', { brick: 4 });
    give('b', { ore: 3 });
  });

  it('lets the seller choose between those who accept', () => {
    give('c', { ore: 2 });
    expect(offer()).toEqual({ success: true });
    const offerId = openOffers()[0].id;
    expect(act('a', { type: 'CONFIRM_TRADE', offerId, partnerId: 'b' }).success).toBe(false);
    expect(act('b', { type: 'ACCEPT_TRADE', offerId }).success).toBe(true);
    expect(act('c', { type: 'ACCEPT_TRADE', offerId }).success).toBe(true);
    expect(player('a').resources).toMatchObject({ brick: 4, ore: 0 });
    expect(act('b', { type: 'CONFIRM_TRADE', offerId, partnerId: 'b' }).success).toBe(false);
    expect(act('a', { type: 'CONFIRM_TRADE', offerId, partnerId: 'b' }).success).toBe(true);
    expect(player('c').resources).toMatchObject({ brick: 0, ore: 2 });
    expect(player('a').resources).toMatchObject({ brick: 3, ore: 2 });
    expect(player('b').resources).toMatchObject({ brick: 1, ore: 1 });
    expect(openOffers()).toHaveLength(0);
  });

  it('forgets a yes that is taken back', () => {
    offer();
    const offerId = openOffers()[0].id;
    act('b', { type: 'ACCEPT_TRADE', offerId });
    act('b', { type: 'DECLINE_TRADE', offerId });
    expect(act('a', { type: 'CONFIRM_TRADE', offerId, partnerId: 'b' }).success).toBe(false);
  });

  it('settles a counter-offer, and the offer it answered, when the seller accepts', () => {
    offer();
    act('b', {
      type: 'COUNTER_OFFER',
      originalOfferId: openOffers()[0].id,
      counterOffer: { offering: { ore: 1 }, requesting: { brick: 2 } },
    });
    const counter = openOffers().find((o: any) => o.fromPlayerId === 'b');
    expect(act('a', { type: 'ACCEPT_TRADE', offerId: counter.id }).success).toBe(true);
    expect(player('a').resources).toMatchObject({ brick: 2, ore: 1 });
    expect(openOffers()).toHaveLength(0);
  });

  it('lets a player ask for cards and choose between the answers', () => {
    give('c', { ore: 1 });
    const ask = { type: 'OFFER_TRADE', offer: { toPlayerId: null, offering: {}, requesting: { ore: 1 } } };
    expect(act('a', ask).success).toBe(true);
    const originalOfferId = openOffers()[0].id;
    // Nobody gives cards away by accident
    expect(act('b', { type: 'ACCEPT_TRADE', offerId: originalOfferId }).success).toBe(false);
    const answer = (id: string, brick: number) =>
      act(id, { type: 'COUNTER_OFFER', originalOfferId, counterOffer: { offering: { ore: 1 }, requesting: { brick } } });
    expect(answer('b', 2).success).toBe(true);
    expect(answer('c', 1).success).toBe(true);
    expect(openOffers().map((o: any) => o.fromPlayerId)).toEqual(['b', 'c']);
    act('a', { type: 'ACCEPT_TRADE', offerId: openOffers()[1].id });
    expect(player('a').resources).toMatchObject({ brick: 3, ore: 1 });
    expect(player('b').resources).toMatchObject({ brick: 0, ore: 3 });
    expect(openOffers()).toHaveLength(0);
  });

  it('refuses a request for nothing', () => {
    const offer = { toPlayerId: null, offering: {}, requesting: {} };
    expect(act('a', { type: 'OFFER_TRADE', offer }).success).toBe(false);
  });

  it('refuses players who cannot pay', () => {
    offer();
    expect(act('c', { type: 'ACCEPT_TRADE', offerId: openOffers()[0].id }).success).toBe(false);
    expect(total('a')).toBe(4);
  });

  it('closes the offer when everybody has declined or countered', () => {
    offer();
    const id = openOffers()[0].id;
    act('c', { type: 'DECLINE_TRADE', offerId: id });
    expect(openOffers()).toHaveLength(1);
    act('b', {
      type: 'COUNTER_OFFER',
      originalOfferId: id,
      counterOffer: { offering: { ore: 1 }, requesting: { brick: 1 } },
    });
    expect(openOffers().map((o: any) => o.fromPlayerId)).toEqual(['b']);
  });
});

describe('blind game', () => {
  it('reveals the island and deals the first cards when everybody has placed', () => {
    store.dispatch(setSettings({ blind: true }));
    hostManager.startGame(['a', 'b', 'c']);
    for (let i = 0; i < 12; i++) {
      expect(state().board.tiles.every((t: any) => t.terrain === 'fog' && !t.number)).toBe(true);
      expect(total('a') + total('b') + total('c')).toBe(0);
      (hostManager as any).playFor(state().game.currentPlayerId);
    }
    store.dispatch(setSettings({ blind: false }));
    expect(state().game.phase).toBe('roll');
    const { tiles, buildings } = state().board;
    expect(tiles.some((t: any) => t.isFog)).toBe(false);
    expect(tiles.filter((t: any) => t.hasRobber)).toHaveLength(1);
    let dealt = 0;
    for (const id of ['a', 'b', 'c']) {
      const second = buildings.filter((b: any) => b.playerId === id)[1];
      const land = getAdjacentHexes(second.vertex)
        .map((h) => tiles.find((t: any) => t.coord.q === h.q && t.coord.r === h.r))
        .filter((t) => t && t.terrain !== 'desert');
      expect(total(id)).toBe(land.length);
      dealt += land.length;
    }
    const sum = (o: any) => ['brick', 'lumber', 'ore', 'grain', 'wool'].reduce((n, r) => n + o[r], 0);
    expect(sum(state().game.tally.collected)).toBe(dealt);
    expect(sum(state().game.bank)).toBe(95 - dealt);
  });
});

describe('game statistics', () => {
  it('counts trades, cards from the bank, development cards and knights', () => {
    give('a', { brick: 4, ore: 1, grain: 1, wool: 1 });
    give('b', { ore: 3 });
    offer();
    const offerId = openOffers()[0].id;
    act('b', { type: 'ACCEPT_TRADE', offerId });
    expect(state().game.tally.trades).toBe(0);
    act('a', { type: 'CONFIRM_TRADE', offerId, partnerId: 'b' });
    act('a', { type: 'BUY_DEVELOPMENT_CARD' });
    card('a', 'yearOfPlenty');
    act('a', { type: 'PLAY_YEAR_OF_PLENTY', resources: ['wool', 'wool'] });
    expect(state().game.tally).toMatchObject({
      trades: 1,
      devCards: 1,
      knights: 0,
      collected: { brick: 0, lumber: 0, ore: 0, grain: 0, wool: 2 },
    });
  });
});

describe('development cards', () => {
  it('can be played on a later turn, one per turn', () => {
    card('a', 'monopoly');
    give('b', { wool: 3 });
    give('c', { wool: 1 });
    expect(act('a', { type: 'PLAY_MONOPOLY', resource: 'wool' }).success).toBe(true);
    expect(player('a').resources.wool).toBe(4);
    expect(total('b') + total('c')).toBe(0);
    card('a', 'yearOfPlenty');
    expect(act('a', { type: 'PLAY_YEAR_OF_PLENTY', resources: ['ore', 'ore'] }).success).toBe(false);
  });

  it('cannot be played on the turn it was bought', () => {
    card('a', 'monopoly', state().game.turn);
    expect(act('a', { type: 'PLAY_MONOPOLY', resource: 'wool' }).success).toBe(false);
  });

  it('cannot be played on somebody else’s turn', () => {
    card('b', 'monopoly');
    expect(act('b', { type: 'PLAY_MONOPOLY', resource: 'wool' }).success).toBe(false);
  });
});

describe('taking back a move', () => {
  const shown = () => {
    const { undo: _undo, tally: _tally, ...game } = state().game;
    return { game, board: state().board, players: state().players };
  };
  const settle = (id: string, nth = 0) =>
    act(id, { type: 'BUILD_SETTLEMENT', vertex: validSetupSettlements(state().board)[nth] });
  const road = (id: string) =>
    act(id, { type: 'BUILD_ROAD', edge: validSetupRoads(state().board, state().game.setupState.lastPlacedSettlement)[0] });
  /** Puts a settlement and road on the board for a, then goes to the main phase of a's turn */
  const play = () => {
    setPhase('setup-settlement-1');
    settle('a');
    road('a');
    store.dispatch({ type: 'game/setCurrentPlayer', payload: 'a' });
    setPhase('main');
  };
  const buildRoad = () => act('a', { type: 'BUILD_ROAD', edge: validRoads(state().board, 'a')[0] });

  it('gives the cards and the piece back, one move at a time', () => {
    play();
    give('a', { brick: 2, lumber: 2 });
    const start = shown();
    buildRoad();
    const one = shown();
    buildRoad();
    expect(state().game.undo).toEqual({ playerId: 'a', what: 'road' });
    expect(act('b', { type: 'UNDO' }).success).toBe(false);
    expect(act('a', { type: 'UNDO' }).success).toBe(true);
    expect(shown()).toEqual(one);
    expect(act('a', { type: 'UNDO' }).success).toBe(true);
    expect(shown()).toEqual(start);
  });

  it('takes back a city and a trade with the bank', () => {
    store.dispatch({ type: 'board/setPorts', payload: [] });
    play();
    give('a', { brick: 4, ore: 3, grain: 2 });
    const start = shown();
    const vertex = state().board.buildings[0].vertex;
    expect(act('a', { type: 'BUILD_CITY', vertex }).success).toBe(true);
    act('a', { type: 'UNDO' });
    expect(shown()).toEqual(start);
    const trade = { give: { resource: 'brick', amount: 4 }, receive: { resource: 'wool', amount: 1 } };
    expect(act('a', { type: 'BANK_TRADE', ...trade }).success).toBe(true);
    act('a', { type: 'UNDO' });
    expect(shown()).toEqual(start);
  });

  it('is over once something else has happened', () => {
    play();
    give('a', { brick: 1, lumber: 1, ore: 1, grain: 1, wool: 1 });
    buildRoad();
    expect(act('a', { type: 'BUY_DEVELOPMENT_CARD' }).success).toBe(true);
    expect(state().game.undo).toBeNull();
    expect(act('a', { type: 'UNDO' }).success).toBe(false);
  });

  it('survives an offer, which changes nothing yet', () => {
    play();
    give('a', { brick: 2, lumber: 1 });
    buildRoad();
    offer();
    expect(act('a', { type: 'UNDO' }).success).toBe(true);
  });

  it('works for a starting road until the next player has placed something', () => {
    setPhase('setup-settlement-1');
    settle('a');
    road('a');
    expect(state().game.currentPlayerId).toBe('b');
    expect(act('a', { type: 'UNDO' }).success).toBe(true);
    expect(state().game.currentPlayerId).toBe('a');
    expect(state().board.roads).toHaveLength(0);
    road('a');
    settle('b', 5);
    expect(act('a', { type: 'UNDO' }).success).toBe(false);
    expect(act('b', { type: 'UNDO' }).success).toBe(true);
    expect(state().game.undo).toBeNull();
  });
});

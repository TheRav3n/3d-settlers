/**
 * GamePage - the island fills the screen and everything else floats on top.
 *
 * Panels never cover the whole board unless the local player has to decide
 * something, so the others can keep looking around while they wait.
 */

import { isOpenRequest } from '@/network/host';
import { tr } from '@/i18n';
import { RESOURCE_TYPES } from '@/types';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useAppDispatch,
  useAppSelector,
  useDevCards,
  useGameBoard,
  useGameNavigation,
  useGamePhase,
  useGameSounds,
  useKeyboardShortcuts,
  useShortcutKeys,
  useRobberPhase,
  useTradeRates,
  useVictory,
} from '@/hooks';
import { useResourceAnimations } from '@/hooks/useResourceAnimations';
import { useChat } from '@/network/hooks/useChat';
import { useGameActions } from '@/network/hooks/useGameActions';
import { hostManager } from '@/network/hostManager';
import { peerManager } from '@/network/peerManager';
import {
  closeModal,
  openModal,
  addToast,
  removeToast,
  selectBank,
  selectConnectionStatus,
  selectGameSettings,
  selectLog,
  selectModal,
  selectPendingIncomingOffers,
  selectPlayers,
  selectToasts,
  selectTurn,
  tickTimer,
} from '@/game/state';
import {
  selectAnimations,
  selectCompactPlayerPanels,
  selectShowBuildCosts,
  selectShowDiceStats,
  selectZoomLevel,
  toggleBuildCosts,
} from '@/game/state/slices/uiSlice';
import { selectDiceCounts, selectUndo } from '@/game/state/slices/gameSlice';
import type { TradeOfferExtended } from '@/game/state/slices/tradeSlice';
import type { BuildMode } from '@/game/state/slices/uiSlice';
import type { DevelopmentCardType } from '@/types/cards';
import type { PlayerColor, ResourceCounts, ResourceType } from '@/types/common';
import { DICE_MS, playerHex } from '@/components/board3d/layout';
import { playerPaint } from '@/types';
import { GameContainer } from '@/components/game';
import { GameBoard } from '@/components/board';
import { Bank, GameLog, PlayerPanelList } from '@/components/panels';
import { Bubble, DevCards } from '@/components/panels/DevCards';
import { DiceStats } from '@/components/panels/DiceStats';
import {
  BuildingCostReference,
  DiscardModal,
  MonopolyModal,
  StealSelector,
  TradeModal,
  VictoryScreen,
  YearOfPlentyModal,
} from '@/components/overlays';
import { SettingsModal } from '@/components/overlays/SettingsModal';
import { ResourceAnimationContainer } from '@/components/animations';
import styles from './GamePage.module.css';

const NO_CARDS: ResourceCounts = { brick: 0, lumber: 0, ore: 0, grain: 0, wool: 0 };

const COSTS = {
  road: { brick: 1, lumber: 1 },
  settlement: { brick: 1, lumber: 1, grain: 1, wool: 1 },
  city: { grain: 2, ore: 3 },
} satisfies Record<string, Partial<ResourceCounts>>;
type Buildable = keyof typeof COSTS;

const covers = (hand: ResourceCounts, cost: Partial<ResourceCounts>) =>
  RESOURCE_TYPES.every((r) => hand[r] >= (cost[r] ?? 0));
const costText = (cost: Partial<ResourceCounts>) =>
  Object.entries(cost)
    .map(([r, n]) => `${n} ${r}`)
    .join(', ');

const PROMPTS: Record<string, string> = {
  'setup-settlement-1': tr('Place your first settlement'),
  'setup-road-1': tr('Place a road next to it'),
  'setup-settlement-2': tr('Place your second settlement'),
  'setup-road-2': tr('Place a road next to it'),
  roll: tr('Your turn – roll the dice'),
  main: tr('Build, trade or end your turn'),
  discard: tr('Waiting for cards to be discarded'),
  'robber-move': tr('Move the robber to another tile'),
  'robber-steal': tr('Choose who to steal from'),
};
const WAITING: Record<string, string> = {
  roll: tr('is about to roll'),
  'robber-move': tr('is moving the robber'),
  'robber-steal': tr('is stealing a card'),
  'road-building': tr('is placing free roads'),
};
const BUILD_PROMPTS: Partial<Record<BuildMode, string>> = {
  road: tr('Pick a glowing path for your road'),
  settlement: tr('Pick a glowing spot for your settlement'),
  city: tr('Pick a settlement to turn into a city'),
};

/** True once the dice for `rollId` have come to rest. */
function useDiceSettled(rollId: string | null): boolean {
  const [settled, setSettled] = useState(rollId);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(rollId), DICE_MS);
    return () => clearTimeout(timer);
  }, [rollId]);
  return settled === rollId;
}

/** Keeps showing the old value while the dice roll, so nothing gives the result away. */
function useHeld<T>(value: T, open: boolean): T {
  const [held, setHeld] = useState(value);
  useEffect(() => {
    if (open) setHeld(value);
  }, [value, open]);
  return open ? value : held;
}

function useIsNarrow() {
  const query = '(max-width: 900px)';
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setNarrow(list.matches);
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, []);
  return narrow;
}

function Cards({ resources }: { resources: Partial<ResourceCounts> }) {
  return (
    <span className={styles.miniCards}>
      {RESOURCE_TYPES.filter((r) => (resources[r] ?? 0) > 0).map((r) => (
        <span key={r} className={styles.miniCard} title={tr(r)}>
          <img src={`/assets/cards/card_${r}.svg`} alt={tr(r)} />
          <b>{resources[r]}</b>
        </span>
      ))}
    </span>
  );
}

function OfferCard({
  offer,
  name,
  color,
  children,
}: {
  offer: TradeOfferExtended;
  name: string;
  color?: PlayerColor;
  children: React.ReactNode;
}) {
  const [now, setNow] = useState(Date.now);
  // Clocks differ between computers, so count from when the offer showed up
  const shownAt = useRef(now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, 1 - (now - shownAt.current) / offer.timeoutMs);
  return (
    <div className={styles.offer} style={{ '--player': playerHex(color) } as React.CSSProperties}>
      <div className={styles.offerTitle}>{name}</div>
      <div className={styles.offerCards}>
        {isOpenRequest(offer) ? (
          <span className={styles.openRequest} title={tr('Up to whoever answers')}>?</span>
        ) : (
          <Cards resources={offer.offering} />
        )}
        <span className={styles.offerArrow}>⇄</span>
        <Cards resources={offer.requesting} />
      </div>
      <div className={styles.offerButtons}>{children}</div>
      <div className={styles.offerTime} style={{ transform: `scaleX(${left})` }} />
    </div>
  );
}

function Toast({ id, message, type, duration }: { id: string; message: string; type: string; duration: number }) {
  const dispatch = useAppDispatch();
  useEffect(() => {
    const timer = setTimeout(() => dispatch(removeToast(id)), duration || 4000);
    return () => clearTimeout(timer);
  }, [dispatch, id, duration]);
  return (
    <button className={styles.toast} data-type={type} onClick={() => dispatch(removeToast(id))}>
      {tr(message)}
    </button>
  );
}

function ChatPanel() {
  const { messages, sendMessage } = useChat();
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length]);
  return (
    <div className={styles.chat}>
      <div className={styles.chatMessages}>
        {messages.length === 0 && <p className={styles.chatEmpty}>{tr('Say hello to the others')}</p>}
        {messages.map((m) => (
          <p key={m.id}>
            <b style={{ color: playerHex(m.playerColor) }}>{m.playerName}</b> {m.message}
          </p>
        ))}
        <div ref={end} />
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendMessage(text);
          setText('');
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={300}
          placeholder={tr('Write a message')}
          aria-label={tr('Chat message')}
        />
        <button type="submit" disabled={!text.trim()}>{tr('Send')}</button>
      </form>
    </div>
  );
}

export function GamePage() {
  const dispatch = useAppDispatch();
  const { goToLanding } = useGameNavigation();
  const narrow = useIsNarrow();
  useGameSounds();

  const { phase, isMyTurn, currentPlayerId, localPlayerId, turnTimeRemaining, lastRoll, canEndTurn,
    canBuild, canTrade, roadBuildingRemaining } = useGamePhase();
  const actions = useGameActions();
  const robber = useRobberPhase();
  const devCards = useDevCards();
  const victory = useVictory();
  const { animations, gainSummary, handleAnimationComplete } = useResourceAnimations();
  const { rates } = useTradeRates(localPlayerId ?? undefined);

  const players = useAppSelector(selectPlayers);
  const bank = useAppSelector(selectBank);
  const turn = useAppSelector(selectTurn);
  const settings = useAppSelector(selectGameSettings);
  const log = useAppSelector(selectLog);
  const modal = useAppSelector(selectModal);
  const toasts = useAppSelector(selectToasts);
  const offers = useAppSelector(selectPendingIncomingOffers);
  const connection = useAppSelector(selectConnectionStatus);

  const [tab, setTab] = useState<'log' | 'chat'>('log');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [view, setView] = useState<{ angle: 'above' | 'tilted' }>(() => ({
    angle: localStorage.getItem('opencatan_view') === 'above' ? 'above' : 'tilted',
  }));
  const lookFrom = (angle: 'above' | 'tilted') => {
    localStorage.setItem('opencatan_view', angle);
    setView({ angle });
  };
  const showCosts = useAppSelector(selectShowBuildCosts);
  const showDiceStats = useAppSelector(selectShowDiceStats);
  const compact = useAppSelector(selectCompactPlayerPanels);
  const animated = useAppSelector(selectAnimations);
  const zoom = useAppSelector(selectZoomLevel);
  const rollCounts = useAppSelector(selectDiceCounts);
  const undoable = useAppSelector(selectUndo);
  const toggleCosts = () => dispatch(toggleBuildCosts());
  const [counterTo, setCounterTo] = useState<TradeOfferExtended | null>(null);

  const me = players.find((p) => p.id === localPlayerId);
  const active = players.find((p) => p.id === currentPlayerId);
  const hand = me?.resources ?? NO_CARDS;
  const colors = useMemo(
    () => Object.fromEntries(players.map((p) => [p.id, p.color])) as Record<string, PlayerColor>,
    [players]
  );
  const rollId = lastRoll ? `turn-${turn}` : null;
  const settled = useDiceSettled(rollId);
  const shownLog = useHeld(log, settled);
  const shownHand = useHeld(hand, settled);
  const shownRolls = useHeld(rollCounts, settled);
  const roll = useMemo(
    () => (lastRoll && rollId ? { id: rollId, die1: lastRoll.die1, die2: lastRoll.die2 } : null),
    // Every sync brings a new lastRoll object for the same roll
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rollId, lastRoll?.die1, lastRoll?.die2]
  );

  const left = { road: me?.roadsRemaining, settlement: me?.settlementsRemaining, city: me?.citiesRemaining };
  const canPlace = (type: Buildable) => canBuild && !!left[type] && covers(hand, COSTS[type]);
  const board = useGameBoard({
    road: settled && canPlace('road'),
    settlement: settled && canPlace('settlement'),
    city: settled && canPlace('city'),
  });

  // The host counts the real time; the others count along between updates
  useEffect(() => {
    if (!settings.turnTimer || phase === 'lobby' || phase === 'ended') return;
    const timer = setInterval(() => {
      if (!hostManager.isHost) dispatch(tickTimer());
    }, 1000);
    return () => clearInterval(timer);
  }, [dispatch, phase, settings.turnTimer]);

  // Ask for the state again if it never arrived
  useEffect(() => {
    if (phase !== 'lobby') return;
    const timer = setInterval(() => peerManager.requestSync(), 2500);
    return () => clearInterval(timer);
  }, [phase]);

  const pickBuild = (type: Buildable) =>
    board.buildMode === type ? board.cancelBuildMode() : board.setBuildMode(type);
  const hasDevCards = devCards.myDevCards.some((c) => !c.isPlayed);
  const canBuyCard = settled && devCards.canBuyDevCard && devCards.deckCount > 0;
  const [openCard, setOpenCard] = useState<DevelopmentCardType | 'buy' | null>(null);
  const closeCard = useCallback(() => setOpenCard(null), []);
  const mustRoll = phase === 'roll' && isMyTurn;
  const playing = phase !== 'lobby' && phase !== 'ended';
  // Not before the dice lie still, or a second press on "Roll dice" would end the turn
  const mayEnd = canEndTurn && settled;
  const canUndo = playing && undoable?.playerId === localPlayerId;
  const keys = useShortcutKeys();
  useKeyboardShortcuts({
    next: mustRoll ? actions.rollDice : mayEnd ? actions.endTurn : undefined,
    road: canPlace('road') ? () => pickBuild('road') : undefined,
    settlement: canPlace('settlement') ? () => pickBuild('settlement') : undefined,
    city: canPlace('city') ? () => pickBuild('city') : undefined,
    cards: canBuyCard ? () => setOpenCard(openCard === 'buy' ? null : 'buy') : undefined,
    trade: canTrade ? () => dispatch(openModal({ type: 'trade' })) : undefined,
    costs: playing ? toggleCosts : undefined,
    camera: () => lookFrom(view.angle === 'above' ? 'tilted' : 'above'),
    settings: playing ? () => dispatch(openModal({ type: 'settings' })) : undefined,
    undo: canUndo ? actions.undo : undefined,
    cancel: openCard ? closeCard : board.buildMode !== 'none' ? board.cancelBuildMode : undefined,
  });

  const close = useCallback(() => {
    setCounterTo(null);
    dispatch(closeModal());
  }, [dispatch]);

  // An offer that is withdrawn or runs out can no longer be answered
  const counterGone = !!counterTo && !offers.some((o) => o.id === counterTo.id);
  useEffect(() => {
    if (!counterGone) return;
    dispatch(addToast({ message: 'That offer is no longer available', type: 'info' }));
    close();
  }, [counterGone, close, dispatch]);

  if (phase === 'lobby') {
    return (
      <div className={styles.loading}>
        <div className={styles.loadingHex} />
        <h2>{tr('Raising the island…')}</h2>
        <button onClick={goToLanding}>{tr('Back to start')}</button>
      </div>
    );
  }

  const incoming = offers.filter(
    (o) =>
      o.fromPlayerId !== localPlayerId &&
      (!o.toPlayerId || o.toPlayerId === localPlayerId) &&
      !o.declinedBy.includes(localPlayerId ?? '')
  );
  const outgoing = offers.filter((o) => o.fromPlayerId === localPlayerId);

  const noSpots =
    board.buildMode !== 'none' &&
    !board.validRoadEdges.length &&
    !board.validSettlementVertices.length &&
    !board.validCityVertices.length;
  let prompt: string;
  if (phase === 'ended') prompt = tr('The game is over');
  else if (phase === 'discard') {
    prompt = robber.waitingForDiscard.length
      ? tr(`Waiting for ${robber.waitingForDiscard.map((p) => p.name).join(', ')} to discard`)
      : PROMPTS.discard;
  } else if (!isMyTurn) {
    prompt = `${active?.name ?? tr('Someone')} ${WAITING[phase] ?? (roll ? tr('rolls') : tr('is playing'))}`; // the total follows it
  } else if (phase === 'road-building') {
    prompt = tr(`Place ${roadBuildingRemaining} free road${roadBuildingRemaining === 1 ? '' : 's'}`);
  } else if (board.buildMode !== 'none') {
    prompt = noSpots
      ? tr(`There is nowhere you can build a ${board.buildMode} yet`)
      : BUILD_PROMPTS[board.buildMode] ?? '';
  } else prompt = PROMPTS[phase] ?? tr('Your turn');
  if (phase.startsWith('setup-settlement') && isMyTurn && board.tiles[0]?.isFog) {
    prompt += tr(' – the land is hidden');
  }

  const buildButton = (type: Buildable) => (

    <button
      key={type}
      className={styles.tool}
      data-active={board.buildMode === type}
      disabled={!canPlace(type)}
      onClick={() => pickBuild(type)}
      title={left[type] ? tr(`Build a ${type}: ${costText(COSTS[type])} (${keys[type]})`) : tr(`You have no ${type} pieces left`)}
    >
      <img src={`/assets/buildings/${type}_${me?.color ?? 'red'}.svg`} alt="" />
      <span>{tr(type[0].toUpperCase() + type.slice(1))}</span>
      <i>{left[type] ?? 0}</i>
    </button>
  );

  const costs = showCosts && (
    <BuildingCostReference hand={shownHand} rates={rates} color={me?.color} onClose={toggleCosts} />
  );

  const timed = settings.turnTimer > 0 && phase !== 'ended';

  return (
    <GameContainer>
      <div className={styles.page} data-still={!animated} data-devs={hasDevCards}>
        <div className={styles.board}>
          <GameBoard
            view={view}
            zoom={zoom}
            animations={animated}
            tiles={board.tiles}
            buildings={board.buildings}
            roads={board.roads}
            ports={board.ports}
            robberLocation={board.robberLocation}
            playerColors={colors}
            currentPlayerColor={board.currentPlayerColor}
            validSettlements={board.validSettlementVertices}
            validCities={board.validCityVertices}
            validRoads={board.validRoadEdges}
            validRobberHexes={settled ? board.validRobberHexes : []}
            onSettlement={board.handlePlaceSettlement}
            onCity={board.handlePlaceCity}
            onRoad={board.handlePlaceRoad}
            onRobber={board.handleMoveRobber}
            quietSpots={board.quietSpots}
            roll={roll}
            canRoll={mustRoll}
            onRoll={actions.rollDice}
            insetRight={narrow ? 0 : 330}
            insetBottom={narrow ? (hasDevCards ? 212 : 150) : 100}
          />
        </div>

        <div className={styles.top}>
          <div className={styles.banner} data-mine={isMyTurn} style={{ '--player': playerHex(active?.color), '--paint': playerPaint(active?.color) } as React.CSSProperties}>
            <span className={styles.bannerDot} />
            <span>{prompt}</span>
            {roll && settled && <b className={styles.rolled}>{roll.die1 + roll.die2}</b>}
            {timed && (
              <span className={styles.timer} data-low={turnTimeRemaining <= 10}>
                {Math.floor(turnTimeRemaining / 60)}:{String(turnTimeRemaining % 60).padStart(2, '0')}
              </span>
            )}
            {phase === 'road-building' && isMyTurn && (
              <button className={styles.small} onClick={actions.finishRoadBuilding}>{tr('Finish')}</button>
            )}
          </div>
          {(connection === 'connecting' || connection === 'disconnected') && (
            <div className={styles.reconnecting} role="status">{tr('Connection lost – reconnecting…')}</div>
          )}
          <div aria-live="polite" className={styles.toasts}>
            {toasts.map((t) => <Toast key={t.id} {...t} />)}
          </div>
        </div>

        <nav className={styles.menu}>
          <button onClick={() => dispatch(openModal({ type: 'settings' }))} title={tr(`Settings (${keys.settings})`)} aria-label={tr('Settings')}>⚙</button>
          <button onClick={toggleCosts} aria-pressed={showCosts} title={tr(`Building costs (${keys.costs})`)} aria-label={tr('Building costs')}>?</button>
          <div className={styles.view} role="group" aria-label={tr('Camera')}>
            <button onClick={() => lookFrom('above')} aria-label={tr('View from above')} title={tr(`View from above (${keys.camera})`)}>2D</button>
            <button onClick={() => lookFrom('tilted')} aria-label={tr('Tilted view')} title={tr(`Tilted view (${keys.camera})`)}>3D</button>
          </div>
          {narrow && (
            <button onClick={() => setSidebarOpen(!sidebarOpen)} title={tr('Players and log')} aria-label={tr('Players and log')}>☰</button>
          )}
        </nav>

        {narrow && !sidebarOpen && costs && <div className={styles.costs}>{costs}</div>}
        {(!narrow || sidebarOpen) && (
          <aside className={styles.sidebar}>
            <PlayerPanelList settled={settled} compact={compact} />
            <Bank hideCards={settings.hideBankCards} />
            {!narrow && costs}
            {showDiceStats && <DiceStats counts={shownRolls} />}
            <div className={styles.feed}>
              <div className={styles.tabs}>
                <button data-active={tab === 'log'} onClick={() => setTab('log')}>{tr('Events')}</button>
                <button data-active={tab === 'chat'} onClick={() => setTab('chat')}>{tr('Chat')}</button>
              </div>
              {tab === 'log' ? <GameLog entries={shownLog} myPlayerId={localPlayerId ?? ''} /> : <ChatPanel />}
            </div>
          </aside>
        )}

        {(incoming.length > 0 || outgoing.length > 0) && (
          <div className={styles.offers}>
            {incoming.map((o) => {
              const from = players.find((p) => p.id === o.fromPlayerId);
              const canAccept = RESOURCE_TYPES.every((r) => hand[r] >= (o.requesting[r] ?? 0));
              if (o.acceptedBy?.includes(localPlayerId ?? '')) {
                return (
                  <OfferCard
                    key={o.id}
                    offer={o}
                    color={from?.color}
                    name={tr(`You accepted – ${from?.name ?? 'the player'} chooses who to trade with`)}
                  >
                    <button onClick={() => actions.respondToTrade(o.id, 'decline')}>{tr('Take it back')}</button>
                  </OfferCard>
                );
              }
              const isOpen = isOpenRequest(o);
              const sender = from?.name ?? tr('A player');
              return (
                <OfferCard
                  key={o.id}
                  offer={o}
                  color={from?.color}
                  name={isOpen ? tr(`${sender} wants – what would you like for it?`) : tr(`${sender} gives you, and wants`)}
                >
                  {!isOpen && <button
                    className={styles.accept}
                    disabled={!canAccept}
                    title={canAccept ? undefined : tr('You don’t have these cards')}
                    onClick={() => actions.respondToTrade(o.id, 'accept')}
                  >
                    {tr('Accept')}
                  </button>}
                  <button
                    className={isOpen ? styles.accept : undefined}
                    disabled={isOpen && !RESOURCE_TYPES.some((r) => hand[r] && o.requesting[r])}
                    onClick={() => {
                      setCounterTo(o);
                      dispatch(openModal({ type: 'trade' }));
                    }}
                  >
                    {isOpen ? tr('Make an offer') : tr('Counter')}
                  </button>
                  <button onClick={() => actions.respondToTrade(o.id, 'decline')}>{tr('Decline')}</button>
                </OfferCard>
              );
            })}
            {outgoing.map((o) => (
              <OfferCard
                key={o.id}
                offer={o}
                color={me?.color}
                name={
                  isOpenRequest(o)
                    ? tr('You asked for cards – waiting for offers')
                    : o.acceptedBy?.length
                    ? tr('Your offer – choose who to trade with')
                    : o.declinedBy.length
                      ? tr(`Your offer – ${o.declinedBy.length} said no`)
                      : tr('Your offer – waiting for answers')
                }
              >
                {players
                  .filter((p) => o.acceptedBy?.includes(p.id))
                  .map((p) => (
                    <button key={p.id} className={styles.accept} onClick={() => actions.confirmTrade(o.id, p.id)}>
                      <i className={styles.partner} style={{ background: playerPaint(p.color) }} />
                      {tr(`Trade with ${p.name}`)}
                    </button>
                  ))}
                <button onClick={() => actions.cancelTrade(o.id)}>{tr('Cancel offer')}</button>
              </OfferCard>
            ))}
          </div>
        )}

        <footer className={styles.bottom}>
          <div className={styles.hand}>
            {RESOURCE_TYPES.map((r) => (
              <div key={r} className={styles.card} data-empty={shownHand[r] === 0} title={`${shownHand[r]} ${tr(r)}`}>
                <img src={`/assets/cards/card_${r}.svg`} alt={tr(r)} />
                <b key={shownHand[r]}>{shownHand[r]}</b>
              </div>
            ))}
          </div>
          <DevCards
            cards={devCards.myDevCards}
            turn={devCards.currentTurn}
            isMyTurn={isMyTurn}
            canPlay={phase === 'main' || phase === 'roll'}
            hasPlayed={devCards.hasPlayedThisTurn}
            open={openCard === 'buy' ? null : openCard}
            onOpen={setOpenCard}
            onClose={closeCard}
            onPlay={(type) => {
              setOpenCard(null);
              if (type === 'yearOfPlenty') dispatch(openModal({ type: 'year-of-plenty' }));
              else if (type === 'monopoly') dispatch(openModal({ type: 'monopoly' }));
              else if (type !== 'victoryPoint') actions.playDevCard(type);
            }}
          />
          <div className={styles.tools}>
            <button
              className={styles.tool}
              disabled={!canTrade}
              onClick={() => dispatch(openModal({ type: 'trade' }))}
              title={canTrade ? tr(`Trade with players or the bank (${keys.trade})`) : tr('You can trade after rolling, on your turn')}
            >
              <img src="/assets/icons/icon_trade.svg" alt="" />
              <span>{tr('Trade')}</span>
            </button>
            <div className={styles.toolSlot} data-bubble>
              <button
                className={styles.tool}
                data-active={openCard === 'buy'}
                disabled={!canBuyCard}
                onClick={() => setOpenCard(openCard === 'buy' ? null : 'buy')}
                title={devCards.deckCount > 0 ? `${tr('Costs 1 ore, 1 grain, 1 wool')} (${keys.cards})` : tr('No cards left in the deck')}
              >
                <img src="/assets/cards/card_devcardback.svg" alt="" />
                <span>{tr('Buy card')}</span>
              </button>
              {openCard === 'buy' && canBuyCard && (
                <Bubble
                  title={tr('Development card')}
                  text={`${tr('You get a random card and can play it from your next turn.')} ${tr('Costs 1 ore, 1 grain, 1 wool')}.`}
                  action={tr('Buy card')}
                  onAction={() => {
                    setOpenCard(null);
                    devCards.buyDevCard();
                  }}
                  onClose={closeCard}
                />
              )}
            </div>
            {buildButton('road')}
            {buildButton('settlement')}
            {buildButton('city')}
          </div>
          <div className={styles.turn}>
          {canUndo && (
            <button className={styles.undo} onClick={actions.undo} title={tr(`Take back your last move (${keys.undo})`)}>
              ↶ {tr('Undo')}<span> {tr(undoable.what)}</span>
            </button>
          )}
          <button
            className={styles.main}
            data-roll={mustRoll}
            disabled={!mustRoll && !mayEnd}
            title={mustRoll || canEndTurn ? tr(`Key: ${keys.next}`) : undefined}
            onClick={mustRoll ? actions.rollDice : actions.endTurn}
          >
            {mustRoll ? tr('Roll dice') : isMyTurn ? tr('End turn') : tr('Waiting')}
          </button>
          </div>
        </footer>

        {settled && robber.mustDiscard && (
          <DiscardModal
            isOpen
            onClose={() => {}}
            hand={hand}
            discardCount={robber.discardCount}
            onSubmit={actions.discardResources}
          />
        )}
        {robber.phase === 'steal' && isMyTurn && (
          <StealSelector
            isOpen
            onClose={() => {}}
            victims={robber.stealTargets}
            onSelect={actions.stealResource}
          />
        )}
        {victory.showVictoryScreen && victory.winner && (
          <VictoryScreen
            isOpen
            winner={victory.winner}
            players={victory.finalPlayers}
            stats={victory.gameStats}
            onReturnToLobby={victory.returnToLobby}
            onCreateNewRoom={victory.createNewRoom}
          />
        )}
        {modal.type === 'trade' && (
          <TradeModal
            isOpen
            onClose={close}
            onCancel={close}
            myResources={hand}
            players={players.filter((p) => p.id !== localPlayerId)}
            bankRates={rates}
            bankResources={bank}
            canTrade={canTrade || !!counterTo}
            onPlayerTrade={(o) => {
              actions.sendTradeOffer({
                toPlayerId: o.targetPlayerId === 'all' ? null : o.targetPlayerId,
                offering: o.offering,
                requesting: o.requesting,
              });
              close();
            }}
            onBankTrade={(t) => {
              actions.bankTrade(
                { resource: t.giveResource, amount: t.giveAmount },
                { resource: t.receiveResource, amount: t.receiveAmount }
              );
              close();
            }}
            counterOfferData={
              counterTo && {
                originalOfferId: counterTo.id,
                toPlayerId: counterTo.fromPlayerId,
                offering: counterTo.requesting,
                requesting: counterTo.offering,
              }
            }
            onCounterOffer={(id, o) => {
              actions.counterOffer(id, {
                toPlayerId: counterTo?.fromPlayerId ?? null,
                offering: o.offering,
                requesting: o.requesting,
              });
              close();
            }}
          />
        )}
        {modal.type === 'year-of-plenty' && (
          <YearOfPlentyModal
            isOpen
            onClose={close}
            bankResources={bank}
            onSubmit={(resources) => {
              actions.playDevCard('yearOfPlenty', { resources });
              close();
            }}
          />
        )}
        {modal.type === 'monopoly' && (
          <MonopolyModal
            isOpen
            onClose={close}
            onSubmit={(resource) => {
              actions.playDevCard('monopoly', { resource });
              close();
            }}
          />
        )}
        {modal.type === 'settings' && <SettingsModal isOpen onClose={close} />}

        <ResourceAnimationContainer animations={animations} onAnimationComplete={handleAnimationComplete} />
        {gainSummary && (
          <div key={gainSummary.id} className={styles.gain}>
            {RESOURCE_TYPES.filter((r) => gainSummary.gained[r]).map((r) => [r, gainSummary.gained[r]] as const).map(([type, count]) => (
              <span key={type}>
                <img src={`/assets/cards/card_${type}.svg`} alt={tr(type)} />+{count}
              </span>
            ))}
          </div>
        )}
      </div>
    </GameContainer>
  );
}

export default GamePage;

/**
 * TradeModal Component
 *
 * Full-screen modal for creating and managing trades.
 * Two tabs: "Player Trade" for trading with other players,
 * and "Bank Trade" for trading with the bank using port rates.
 */

import { RESOURCE_TYPES } from '@/types';
import { tr } from '@/i18n';
import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { Modal } from './Modal';
import { ResourceSelector } from '../cards/ResourceSelector';
import { ResourceDisplay } from '../cards/ResourceDisplay';
import { PortIndicator, TradeRateSummary } from '../ui/PortIndicator';
import type { ResourceType, ResourceCounts, Player, PlayerColor, TradeOffer } from '../../types';
import styles from './TradeModal.module.css';

// Types
export type TradeTab = 'player' | 'bank';

export interface PlayerTradeOffer {
  offering: Partial<ResourceCounts>;
  requesting: Partial<ResourceCounts>;
  targetPlayerId: string | 'all';
}

export interface BankTradeParams {
  giveResource: ResourceType;
  giveAmount: number;
  receiveResource: ResourceType;
  receiveAmount: number;
}

export interface CounterOfferData {
  /** ID of the original offer being countered */
  originalOfferId: string;
  /** Player ID to send the counter-offer to */
  toPlayerId: string;
  /** Pre-filled offering resources (swapped from original request) */
  offering: Partial<ResourceCounts>;
  /** Pre-filled requesting resources (swapped from original offer) */
  requesting: Partial<ResourceCounts>;
}

export interface TradeModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Current player's resources */
  myResources: ResourceCounts;
  /** Other players who can be traded with */
  players: Pick<Player, 'id' | 'name' | 'color' | 'isConnected'>[];
  /** Current player's trade rates for each resource */
  bankRates: Record<ResourceType, 2 | 3 | 4>;
  /** Bank's available resources */
  bankResources: ResourceCounts;
  /** Called when player trade is submitted */
  onPlayerTrade: (offer: PlayerTradeOffer) => void;
  /** Called when bank trade is submitted */
  onBankTrade: (params: BankTradeParams) => void;
  /** Called when trade is cancelled */
  onCancel: () => void;
  /** Active offers from current player */
  myActiveOffers?: TradeOffer[];
  /** Whether trading is allowed */
  canTrade?: boolean;
  /** Error message to display */
  error?: string;
  /** Counter-offer data for pre-filling the modal */
  counterOfferData?: CounterOfferData | null;
  /** Called when counter-offer is submitted */
  onCounterOffer?: (originalOfferId: string, offer: PlayerTradeOffer) => void;
}

const RESOURCE_LABELS: Record<ResourceType, string> = {
  brick: tr('Brick'),
  lumber: tr('Lumber'),
  ore: tr('Ore'),
  grain: tr('Grain'),
  wool: tr('Wool'),
};

const createEmptyResources = (): Partial<ResourceCounts> => ({});

/**
 * Get hex color for player color
 */
function getPlayerColorHex(color: PlayerColor): string {
  const colors: Record<PlayerColor, string> = {
    red: '#e53935',
    blue: '#1e88e5',
    orange: '#fb8c00',
    white: '#f5f5f5',
    green: '#43a047',
    purple: '#8e24aa',
    black: '#424242',
    bronze: '#a1887f',
    gold: '#ffd700',
    silver: '#b0bec5',
    pink: '#ec407a',
    mysticblue: '#4fc3f7',
  };
  return colors[color] || '#888888';
}

/**
 * Player Trade Tab Component
 */
interface PlayerTradeTabProps {
  myResources: ResourceCounts;
  players: Pick<Player, 'id' | 'name' | 'color' | 'isConnected'>[];
  onSubmit: (offer: PlayerTradeOffer) => void;
  canTrade: boolean;
  /** Initial offering values (for counter-offers) */
  initialOffering?: Partial<ResourceCounts>;
  /** Initial requesting values (for counter-offers) */
  initialRequesting?: Partial<ResourceCounts>;
  /** Initial target player ID (for counter-offers) */
  initialTargetPlayerId?: string | 'all';
  /** Whether this is a counter-offer */
  isCounterOffer?: boolean;
  /** Custom submit button label */
  submitLabel?: string;
}

const PlayerTradeTab: React.FC<PlayerTradeTabProps> = ({
  myResources,
  players,
  onSubmit,
  canTrade,
  initialOffering,
  initialRequesting,
  initialTargetPlayerId,
  isCounterOffer = false,
  submitLabel,
}) => {
  const [offering, setOffering] = useState<Partial<ResourceCounts>>(
    initialOffering || createEmptyResources()
  );
  const [requesting, setRequesting] = useState<Partial<ResourceCounts>>(
    initialRequesting || createEmptyResources()
  );
  const [targetPlayerId, setTargetPlayerId] = useState<string | 'all'>(
    initialTargetPlayerId || 'all'
  );

  // Reset state when initial values change (new counter-offer)
  useEffect(() => {
    if (initialOffering) {
      // They may ask for cards you don't have; suggest only what you can give
      setOffering(
        Object.fromEntries(
          RESOURCE_TYPES.map((r) => [r, Math.min(initialOffering[r] ?? 0, myResources[r])]).filter(([, n]) => n)
        )
      );
    }
    // Only for a new offer: a changed hand must not undo what is picked
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOffering]);

  useEffect(() => {
    if (initialRequesting) {
      setRequesting(initialRequesting);
    }
  }, [initialRequesting]);

  useEffect(() => {
    if (initialTargetPlayerId) {
      setTargetPlayerId(initialTargetPlayerId);
    }
  }, [initialTargetPlayerId]);

  const connectedPlayers = useMemo(
    () => (players || []).filter(p => p.isConnected),
    [players]
  );

  // The same rules as the host, so an offer that can be sent is never turned down
  const nothingOffered = !RESOURCE_TYPES.some((r) => offering[r]);
  const problem = useMemo(() => {
    if (isCounterOffer && nothingOffered) return tr('Pick at least one card to offer');
    if (!RESOURCE_TYPES.some((r) => requesting[r])) return tr('Pick at least one card to request');
    const missing = RESOURCE_TYPES.find((r) => (offering[r] ?? 0) > myResources[r]);
    if (missing) return tr(`You don’t have enough ${missing}`);
    const both = RESOURCE_TYPES.find((r) => offering[r] && requesting[r]);
    if (both) return tr(`You can’t offer and request ${both} at the same time`);
    return null;
  }, [offering, requesting, myResources, nothingOffered, isCounterOffer]);
  const isValidTrade = !problem;
  const isOpenRequest = isValidTrade && nothingOffered;

  const handleSubmit = useCallback(() => {
    if (isValidTrade && canTrade) {
      onSubmit({
        // Cards that were picked and put back count as 0; leave them out
        offering: isOpenRequest ? {} : offering,
        requesting,
        targetPlayerId,
      });
    }
  }, [isValidTrade, isOpenRequest, canTrade, offering, requesting, targetPlayerId, onSubmit]);

  return (
    <div className={styles.tabContent}>
      {/* Target Player Selection; a counter-offer always goes back to the sender */}
      {!isCounterOffer && <div className={styles.targetSection}>
        <label className={styles.sectionLabel}>{tr('Trade with:')}</label>
        <div className={styles.targetOptions}>
          <button
            type="button"
            className={`${styles.targetButton} ${targetPlayerId === 'all' ? styles.targetButtonActive : ''}`}
            onClick={() => setTargetPlayerId('all')}
          >
            {tr('All Players')}
          </button>
          {connectedPlayers.map(player => (
            <button
              key={player.id}
              type="button"
              className={`${styles.targetButton} ${targetPlayerId === player.id ? styles.targetButtonActive : ''}`}
              onClick={() => setTargetPlayerId(player.id)}
              style={{ '--player-color': getPlayerColorHex(player.color) } as React.CSSProperties}
            >
              <span
                className={styles.playerColorDot}
                style={{ backgroundColor: getPlayerColorHex(player.color) }}
              />
              {player.name}
            </button>
          ))}
        </div>
      </div>}

      {/* Trade Columns */}
      <div className={styles.tradeColumns}>
        {/* Offering Column */}
        <div className={styles.tradeColumn}>
          <h3 className={styles.columnTitle}>{tr('You Offer')}</h3>
          <ResourceSelector
            selected={offering}
            onChange={setOffering}
            resources={myResources}
            showOnlyAvailable
          />
        </div>

        {/* Arrow Divider */}
        <div className={styles.divider}>
          <svg
            width="32"
            height="32"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <line x1="5" y1="12" x2="19" y2="12" />
            <polyline points="12 5 19 12 12 19" />
          </svg>
        </div>

        {/* Requesting Column */}
        <div className={styles.tradeColumn}>
          <h3 className={styles.columnTitle}>{tr('You Request')}</h3>
          <ResourceSelector
            selected={requesting}
            onChange={setRequesting}
          />
        </div>
      </div>

      {/* Submit Button */}
      <div className={styles.submitSection}>
        {problem && canTrade && <p className={styles.problem}>{problem}</p>}
        {isOpenRequest && canTrade && (
          <p className={styles.problem}>{tr('You offer nothing yet: the others answer with what they want for it')}</p>
        )}
        <button
          type="button"
          className={styles.submitButton}
          onClick={handleSubmit}
          disabled={!isValidTrade || !canTrade}
        >
          {submitLabel || (isCounterOffer ? tr('Send Counter-Offer') : isOpenRequest ? tr('Send Request') : tr('Send Offer'))}
        </button>
      </div>
    </div>
  );
};

/**
 * Bank Trade Tab Component
 */
interface BankTradeTabProps {
  myResources: ResourceCounts;
  bankResources: ResourceCounts;
  bankRates: Record<ResourceType, 2 | 3 | 4>;
  onSubmit: (params: BankTradeParams) => void;
  canTrade: boolean;
}

const BankTradeTab: React.FC<BankTradeTabProps> = ({
  myResources,
  bankResources,
  bankRates,
  onSubmit,
  canTrade,
}) => {
  const [giveResource, setGiveResource] = useState<ResourceType | null>(null);
  const [giveAmount, setGiveAmount] = useState(0);
  const [receiveResource, setReceiveResource] = useState<ResourceType | null>(null);

  // Default give amount to the resource's trade rate when it changes,
  // so the trade is immediately valid instead of requiring manual clicks.
  useEffect(() => {
    setGiveAmount(giveResource ? bankRates[giveResource] : 0);
  }, [giveResource, bankRates]);

  // Calculate how many we can receive based on give amount
  const rate = giveResource ? bankRates[giveResource] : 4;
  const receiveAmount = Math.floor(giveAmount / rate);
  const maxGive = giveResource ? myResources[giveResource] : 0;
  const maxReceiveFromBank = receiveResource ? bankResources[receiveResource] : 0;

  // Calculate maximum useful give amount. Only cap by what the bank can
  // give back once a receive resource is picked - otherwise this would
  // incorrectly become 0 and permanently disable the "+" button.
  const maxUsefulGive = receiveResource
    ? Math.min(maxGive, maxReceiveFromBank * rate)
    : maxGive;

  const isValidTrade = useMemo(() => {
    if (!giveResource || !receiveResource) return false;
    if (giveResource === receiveResource) return false;
    if (giveAmount < rate) return false;
    if (receiveAmount <= 0) return false;
    if (receiveAmount > maxReceiveFromBank) return false;
    return true;
  }, [giveResource, receiveResource, giveAmount, rate, receiveAmount, maxReceiveFromBank]);

  const handleSubmit = useCallback(() => {
    if (isValidTrade && canTrade && giveResource && receiveResource) {
      onSubmit({
        giveResource,
        giveAmount,
        receiveResource,
        receiveAmount,
      });
    }
  }, [isValidTrade, canTrade, giveResource, giveAmount, receiveResource, receiveAmount, onSubmit]);

  return (
    <div className={styles.tabContent}>
      {/* Port Rates Display */}
      <div className={styles.portsSection}>
        <label className={styles.sectionLabel}>{tr('Your Trade Rates:')}</label>
        <TradeRateSummary rates={bankRates} />
      </div>

      {/* Give Section */}
      <div className={styles.bankTradeSection}>
        <h3 className={styles.columnTitle}>{tr('You Give')}</h3>
        <div className={styles.resourceButtonGrid}>
          {RESOURCE_TYPES.map(resource => {
            const available = myResources[resource];
            const resourceRate = bankRates[resource];
            const canSelect = available >= resourceRate;

            return (
              <button
                key={resource}
                type="button"
                className={`${styles.resourceButton} ${giveResource === resource ? styles.resourceButtonActive : ''}`}
                onClick={() => setGiveResource(resource)}
                disabled={!canSelect}
                title={tr(`${RESOURCE_LABELS[resource]} (${resourceRate}:1, have ${available})`)}
              >
                <img
                  src={`/assets/cards/card_${resource}.svg`}
                  alt={RESOURCE_LABELS[resource]}
                  className={styles.resourceButtonIcon}
                />
                <span className={styles.resourceButtonLabel}>{RESOURCE_LABELS[resource]}</span>
                <span className={styles.resourceButtonRate}>{resourceRate}:1</span>
                <span className={styles.resourceButtonCount}>({available})</span>
              </button>
            );
          })}
        </div>

        {/* Amount Selector */}
        {giveResource && (
          <div className={styles.amountSection}>
            <label className={styles.amountLabel}>{tr('Amount to give:')}</label>
            <div className={styles.amountControls}>
              <button
                type="button"
                className={styles.amountButton}
                onClick={() => setGiveAmount(Math.max(0, giveAmount - rate))}
                disabled={giveAmount < rate}
              >
                -{rate}
              </button>
              <span className={styles.amountValue}>{giveAmount}</span>
              <button
                type="button"
                className={styles.amountButton}
                onClick={() => setGiveAmount(Math.min(maxUsefulGive, giveAmount + rate))}
                disabled={giveAmount + rate > maxUsefulGive}
              >
                +{rate}
              </button>
            </div>
            <span className={styles.amountHint}>
              = {tr(`${receiveAmount} card${receiveAmount !== 1 ? 's' : ''}`)}
            </span>
          </div>
        )}
      </div>

      {/* Arrow Divider */}
      <div className={styles.bankDivider}>
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <line x1="12" y1="5" x2="12" y2="19" />
          <polyline points="19 12 12 19 5 12" />
        </svg>
      </div>

      {/* Receive Section */}
      <div className={styles.bankTradeSection}>
        <h3 className={styles.columnTitle}>
          {tr(`You Receive (${receiveAmount} available)`)}
        </h3>
        <div className={styles.resourceButtonGrid}>
          {RESOURCE_TYPES.map(resource => {
            const bankHas = bankResources[resource];
            const canSelect = resource !== giveResource && bankHas > 0 && receiveAmount > 0;

            return (
              <button
                key={resource}
                type="button"
                className={`${styles.resourceButton} ${receiveResource === resource ? styles.resourceButtonActive : ''}`}
                onClick={() => setReceiveResource(resource)}
                disabled={!canSelect}
                title={tr(`${RESOURCE_LABELS[resource]} (Bank has ${bankHas})`)}
              >
                <img
                  src={`/assets/cards/card_${resource}.svg`}
                  alt={RESOURCE_LABELS[resource]}
                  className={styles.resourceButtonIcon}
                />
                <span className={styles.resourceButtonLabel}>{RESOURCE_LABELS[resource]}</span>
                <span className={styles.resourceButtonCount}>{tr('Bank:')} {bankHas}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Submit Button */}
      <div className={styles.submitSection}>
        <button
          type="button"
          className={styles.submitButton}
          onClick={handleSubmit}
          disabled={!isValidTrade || !canTrade}
        >
          {tr('Trade with Bank')}
        </button>
      </div>
    </div>
  );
};

/**
 * TradeModal main component
 */
export const TradeModal: React.FC<TradeModalProps> = ({
  isOpen,
  onClose,
  myResources,
  players,
  bankRates,
  bankResources,
  onPlayerTrade,
  onBankTrade,
  onCancel,
  myActiveOffers = [],
  canTrade = true,
  error,
  counterOfferData,
  onCounterOffer,
}) => {
  const [activeTab, setActiveTab] = useState<TradeTab>('player');

  // Determine if this is a counter-offer modal
  const isCounterOfferMode = !!counterOfferData;

  // Reset tab when modal opens
  useEffect(() => {
    if (isOpen) {
      setActiveTab('player');
    }
  }, [isOpen]);

  // Handle player trade submission (wraps onPlayerTrade or onCounterOffer)
  const handlePlayerTradeSubmit = useCallback((offer: PlayerTradeOffer) => {
    if (isCounterOfferMode && counterOfferData && onCounterOffer) {
      onCounterOffer(counterOfferData.originalOfferId, offer);
    } else {
      onPlayerTrade(offer);
    }
  }, [isCounterOfferMode, counterOfferData, onCounterOffer, onPlayerTrade]);

  const handleClose = useCallback(() => {
    onCancel();
    onClose();
  }, [onCancel, onClose]);

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={isCounterOfferMode ? tr('Counter-Offer') : tr('Trade')}
      size="large"
    >
      <div className={styles.container}>
        {/* Tabs - hide bank tab in counter-offer mode */}
        {!isCounterOfferMode && (
          <div className={styles.tabs}>
            <button
              type="button"
              className={`${styles.tab} ${activeTab === 'player' ? styles.tabActive : ''}`}
              onClick={() => setActiveTab('player')}
            >
              {tr('Player Trade')}
            </button>
            <button
              type="button"
              className={`${styles.tab} ${activeTab === 'bank' ? styles.tabActive : ''}`}
              onClick={() => setActiveTab('bank')}
            >
              {tr('Bank Trade')}
            </button>
          </div>
        )}

        {/* Counter-offer indicator */}
        {isCounterOfferMode && (
          <div className={styles.counterOfferBanner}>
            {tr('Modify the trade to create your counter-offer')}
          </div>
        )}

        {/* Error Message */}
        {error && (
          <div className={styles.errorMessage}>
            {tr(error)}
          </div>
        )}

        {/* Cannot Trade Warning */}
        {!canTrade && (
          <div className={styles.warningMessage}>
            {tr('You can only trade during your main phase after rolling.')}
          </div>
        )}

        {/* Tab Content */}
        {activeTab === 'player' || isCounterOfferMode ? (
          <PlayerTradeTab
            myResources={myResources}
            players={players}
            onSubmit={handlePlayerTradeSubmit}
            canTrade={canTrade}
            initialOffering={counterOfferData?.offering}
            initialRequesting={counterOfferData?.requesting}
            initialTargetPlayerId={counterOfferData?.toPlayerId}
            isCounterOffer={isCounterOfferMode}
          />
        ) : (
          <BankTradeTab
            myResources={myResources}
            bankResources={bankResources}
            bankRates={bankRates}
            onSubmit={onBankTrade}
            canTrade={canTrade}
          />
        )}

        {/* Active Offers (if any) */}
        {myActiveOffers.length > 0 && (
          <div className={styles.activeOffersSection}>
            <h4 className={styles.activeOffersTitle}>{tr('Your Active Offers')}</h4>
            <div className={styles.activeOffersList}>
              {myActiveOffers.map(offer => (
                <div key={offer.id} className={styles.activeOfferItem}>
                  <ResourceDisplay resources={offer.offering} size="small" compact />
                  <span className={styles.activeOfferArrow}>{tr('for')}</span>
                  <ResourceDisplay resources={offer.requesting} size="small" compact />
                  <span className={styles.activeOfferStatus}>
                    {tr(`(${offer.declinedBy.length} declined)`)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Cancel Button */}
        <div className={styles.cancelSection}>
          <button
            type="button"
            className={styles.cancelButton}
            onClick={handleClose}
          >
            {tr('Close')}
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default TradeModal;

/** The player's own development cards, always face up next to the resources. */

import { useEffect, useRef } from 'react';
import { tr } from '@/i18n';
import {
  DEVELOPMENT_CARD_DESCRIPTIONS,
  DEVELOPMENT_CARD_NAMES,
  type DevelopmentCard,
  type DevelopmentCardType,
} from '@/types/cards';
import styles from './DevCards.module.css';

const ORDER: DevelopmentCardType[] = ['knight', 'roadBuilding', 'yearOfPlenty', 'monopoly', 'victoryPoint'];

interface BubbleProps {
  title: string;
  text: string;
  /** Why the button can't be used right now */
  blocked?: string | null;
  action?: string;
  onAction: () => void;
  onClose: () => void;
}

/** A small note above what was pressed. Goes inside an element with `data-bubble`. */
export function Bubble({ title, text, blocked, action, onAction, onClose }: BubbleProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A press on the owner itself is left alone: it closes the bubble on its own
    const away = (e: PointerEvent) => {
      if (!ref.current?.closest('[data-bubble]')?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [onClose]);

  return (
    <div ref={ref} className={styles.bubble} role="group" aria-label={title}>
      <b>{title}</b>
      <p>{text}</p>
      {blocked ? <em>{blocked}</em> : <button onClick={onAction}>{action}</button>}
    </div>
  );
}

interface DevCardsProps {
  cards: DevelopmentCard[];
  turn: number;
  isMyTurn: boolean;
  /** Whether cards can be played in this phase */
  canPlay: boolean;
  hasPlayed: boolean;
  open: DevelopmentCardType | null;
  onOpen: (type: DevelopmentCardType | null) => void;
  onPlay: (type: DevelopmentCardType) => void;
  onClose: () => void;
}

export function DevCards({ cards, turn, isMyTurn, canPlay, hasPlayed, open, onOpen, onPlay, onClose }: DevCardsProps) {
  const kinds = ORDER.map((type) => ({ type, held: cards.filter((c) => c.type === type && !c.isPlayed) })).filter(
    ({ held }) => held.length
  );
  if (!kinds.length) return null;

  const blocked = (type: DevelopmentCardType, held: DevelopmentCard[]) => {
    if (type === 'victoryPoint') return tr('Reveals at game end');
    if (held.every((c) => c.turnBought === turn)) return tr('Bought this turn');
    if (!isMyTurn) return tr('Not your turn');
    if (hasPlayed) return tr('Already played a card this turn');
    return canPlay ? null : tr('Cannot Play');
  };

  return (
    <div className={styles.cards} data-many={kinds.length > 3}>
      {kinds.map(({ type, held }) => {
        const name = tr(DEVELOPMENT_CARD_NAMES[type]);
        const why = blocked(type, held);
        const fresh = type !== 'victoryPoint' && held.every((c) => c.turnBought === turn);
        return (
          <div key={type} className={styles.slot} data-bubble>
            <button
              className={styles.card}
              data-ready={!why}
              data-fresh={fresh}
              aria-expanded={open === type}
              aria-label={`${name}: ${held.length}`}
              title={why ? `${name} – ${why}` : name}
              onClick={() => onOpen(open === type ? null : type)}
            >
              <img src={`/assets/cards/card_dev_${type}.svg`} alt="" />
              {held.length > 1 && <b key={held.length}>{held.length}</b>}
              {fresh && <i>{tr('NEW')}</i>}
            </button>
            {open === type && (
              <Bubble
                title={name}
                text={tr(DEVELOPMENT_CARD_DESCRIPTIONS[type])}
                blocked={why}
                action={tr(`Play ${name}`)}
                onAction={() => onPlay(type)}
                onClose={onClose}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

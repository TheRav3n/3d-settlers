/** What the bank has left. */

import { RESOURCE_TYPES } from '@/types';
import { tr } from '@/i18n';
import React from 'react';
import { useAppSelector } from '@/hooks/useAppSelector';
import { selectBank, selectDevDeckCount } from '@/game/state/slices/gameSlice';
import type { ResourceType } from '@/types';
import styles from './hud.module.css';

export const Bank: React.FC<{ hideCards?: boolean }> = ({ hideCards = false }) => {
  const bank = useAppSelector(selectBank);
  const deck = useAppSelector(selectDevDeckCount);
  const show = (n: number) => (hideCards ? '?' : n);
  return (
    <div className={styles.bank} aria-label={tr('Bank')}>
      <small>{tr('Bank')}</small>
      {RESOURCE_TYPES.map((r) => (
        <span key={r} title={r} data-empty={bank[r] === 0}>
          <img src={`/assets/cards/card_${r}.svg`} alt={r} />{show(bank[r])}
        </span>
      ))}
      <span title={tr('Development cards')} data-empty={deck === 0}>
        <img src="/assets/cards/card_devcardback.svg" alt={tr('Development cards')} />{show(deck)}
      </span>
    </div>
  );
};

export default Bank;

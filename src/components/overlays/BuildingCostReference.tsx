/** What everything costs, with a tick on each card the player already holds. */

import { RESOURCE_TYPES } from '@/types';
import { tr } from '@/i18n';
import type { PlayerColor, ResourceCounts, ResourceType } from '@/types/common';
import styles from './BuildingCostReference.module.css';

type Item = { name: string; points: string; cost: ResourceType[]; image: (color: string) => string };
const ITEMS: Item[] = [
  { name: tr('Road'), points: '0', cost: ['lumber', 'brick'], image: (c) => `/assets/buildings/road_${c}.svg` },
  { name: tr('Settlement'), points: '1', cost: ['lumber', 'brick', 'wool', 'grain'], image: (c) => `/assets/buildings/settlement_${c}.svg` },
  { name: tr('City'), points: '2', cost: ['grain', 'grain', 'ore', 'ore', 'ore'], image: (c) => `/assets/buildings/city_${c}.svg` },
  { name: tr('Development card'), points: '?', cost: ['wool', 'grain', 'ore'], image: () => '/assets/cards/card_devcardback.svg' },
];

export interface BuildingCostReferenceProps {
  hand: ResourceCounts;
  /** Cards the bank wants for one of any other kind */
  rates: Record<ResourceType, number>;
  color?: PlayerColor;
  onClose: () => void;
}

export function BuildingCostReference({ hand, rates, color = 'red', onClose }: BuildingCostReferenceProps) {
  return (
    <section className={styles.card} aria-label={tr('Building costs')}>
      <header>
        <h3>{tr('Building costs')}</h3>
        <button type="button" onClick={onClose} aria-label={tr('Hide building costs')}>×</button>
      </header>
      <ul>
        {ITEMS.map(({ name, points, cost, image }) => {
          // The second ore needs two ore in hand, and so on
          const held = cost.map((r, i) => hand[r] > cost.slice(0, i).filter((c) => c === r).length);
          const missing = held.filter((h) => !h).length;
          return (
            <li key={name} data-ready={missing === 0}>
              <div className={styles.name}>
                <b>{name}</b>
                <span>{missing === 0 ? tr('You have it all') : tr(`${missing} missing`)}</span>
              </div>
              <div className={styles.cost}>
                {cost.map((r, i) => (
                  <span key={i} className={styles.resource} data-held={held[i]}>
                    <img src={`/assets/cards/card_${r}.svg`} alt={`${tr(r)}${held[i] ? tr(', you have it') : ''}`} title={tr(r)} />
                  </span>
                ))}
                <img className={styles.piece} src={image(color)} alt="" />
                <span className={styles.points} title={tr('Victory points')}>{points} {tr('VP')}</span>
              </div>
            </li>
          );
        })}
      </ul>
      <footer>
        <b>{tr('Bank')}</b>
        {RESOURCE_TYPES.map((r) => (
          <span key={r} data-good={rates[r] < 4} title={tr(`${rates[r]} ${r} for 1 card of your choice`)}>
            <img src={`/assets/cards/card_${r}.svg`} alt={tr(r)} />
            {rates[r]}:1
          </span>
        ))}
      </footer>
    </section>
  );
}

export default BuildingCostReference;

/** How often each number has come up; the marks show what chance would give. */

import styles from './hud.module.css';
import { tr } from '@/i18n';

const TOTALS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

export function DiceStats({ counts }: { counts: Record<number, number> }) {
  const rolls = TOTALS.reduce((sum, n) => sum + (counts[n] ?? 0), 0);
  const expected = (n: number) => (rolls * (6 - Math.abs(7 - n))) / 36;
  const top = Math.max(1, ...TOTALS.map((n) => Math.max(counts[n] ?? 0, expected(n))));
  return (
    <section className={styles.dice} aria-label={tr('Dice statistics')}>
      <small>{rolls} {rolls === 1 ? 'roll' : 'rolls'}</small>
      <div>
        {TOTALS.map((n) => (
          <span key={n} title={tr(`${n}: rolled ${counts[n] ?? 0}, expected ${expected(n).toFixed(1)}`)}>
            <i>{counts[n] || ''}</i>
            <span className={styles.column}>
              <span className={styles.bar} data-seven={n === 7} style={{ height: `${((counts[n] ?? 0) / top) * 100}%` }} />
              {rolls > 0 && <span className={styles.expected} style={{ bottom: `${(expected(n) / top) * 100}%` }} />}
            </span>
            <b>{n}</b>
          </span>
        ))}
      </div>
    </section>
  );
}

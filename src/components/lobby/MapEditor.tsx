/**
 * MapEditor - paint your own island on a hex grid.
 *
 * Numbers are optional: tiles without one get a fair random number when the
 * game starts.
 */

import { useState } from 'react';
import { tr } from '@/i18n';
import type { TerrainType } from '@/types/common';
import {
  CUSTOM_NUMBERS,
  CUSTOM_TERRAINS,
  customBoardProblem,
  customCells,
  type CustomTile,
} from '@/utils/boardSetup';
import { axialToPixel } from '@/utils/hex';
import styles from './GameLobby.module.css';

const COLORS: Partial<Record<TerrainType, string>> = {
  forest: '#4a9a62',
  pasture: '#8fc765',
  fields: '#e9b949',
  hills: '#c9734c',
  mountains: '#8792a5',
  desert: '#e6cf98',
};
const NAMES: Partial<Record<TerrainType, string>> = {
  forest: tr('Forest'),
  pasture: tr('Pasture'),
  fields: tr('Fields'),
  hills: tr('Hills'),
  mountains: tr('Mountains'),
  desert: tr('Desert'),
};
const SIZE = 24;
const CELLS = customCells();
const key = (c: { q: number; r: number }) => `${c.q},${c.r}`;
const CORNERS = Array.from({ length: 6 }, (_, i) => {
  const a = (Math.PI / 3) * i - Math.PI / 2;
  return `${(Math.cos(a) * SIZE * 0.95).toFixed(1)},${(Math.sin(a) * SIZE * 0.95).toFixed(1)}`;
}).join(' ');

/** A round island to start from, with a sensible mix of terrain. */
export function starterBoard(large: boolean): CustomTile[] {
  const inside = CELLS.filter((c) => {
    const reach = Math.max(Math.abs(c.q), Math.abs(c.r), Math.abs(c.q + c.r));
    return large ? reach <= 3 && Math.abs(c.r) <= 2 : reach <= 2;
  });
  const pool = CUSTOM_TERRAINS.filter((t) => t !== 'desert');
  return inside.map((c, i) => ({
    q: c.q,
    r: c.r,
    t: c.q === 0 && c.r === 0 ? 'desert' : pool[(i * 2 + Math.abs(c.r)) % pool.length],
  }));
}

interface MapEditorProps {
  tiles: CustomTile[];
  maxPlayers: number;
  editable: boolean;
  onChange: (tiles: CustomTile[]) => void;
}

type Brush = TerrainType | 'sea' | 'number';

export function MapEditor({ tiles, maxPlayers, editable, onChange }: MapEditorProps) {
  const [brush, setBrush] = useState<Brush>('forest');
  const byKey = new Map(tiles.map((t) => [key(t), t]));
  const problem = customBoardProblem(tiles, maxPlayers);

  const paint = (cell: { q: number; r: number }) => {
    if (!editable) return;
    const tile = byKey.get(key(cell));
    const others = tiles.filter((t) => key(t) !== key(cell));
    if (brush === 'sea') {
      if (tile) onChange(others);
    } else if (brush === 'number') {
      if (!tile || tile.t === 'desert') return;
      // Steps through random, 2, 3 … 12 and back to random
      const next = [undefined, ...CUSTOM_NUMBERS];
      const n = next[(next.indexOf(tile.n) + 1) % next.length];
      onChange([...others, { q: tile.q, r: tile.r, t: tile.t, ...(n ? { n } : {}) }]);
    } else if (tile?.t !== brush) {
      const n = brush === 'desert' ? undefined : tile?.n;
      onChange([...others, { q: cell.q, r: cell.r, t: brush, ...(n ? { n } : {}) }]);
    }
  };

  return (
    <div className={styles.editor}>
      {editable && (
        <div className={styles.brushes}>
          {CUSTOM_TERRAINS.map((t) => (
            <button key={t} type="button" data-active={brush === t} onClick={() => setBrush(t)}>
              <i style={{ background: COLORS[t] }} />
              {NAMES[t]}
            </button>
          ))}
          <button type="button" data-active={brush === 'sea'} onClick={() => setBrush('sea')}>
            <i style={{ background: '#37b6cf' }} />
            {tr('Sea')}
          </button>
          <button type="button" data-active={brush === 'number'} onClick={() => setBrush('number')}>
            <i className={styles.numberBrush}>8</i>
            {tr('Number')}
          </button>
        </div>
      )}
      <svg viewBox="-190 -138 380 276" className={styles.map} role="group" aria-label={tr('Custom map')}>
        {CELLS.map((cell) => {
          const p = axialToPixel(cell, SIZE);
          const tile = byKey.get(key(cell));
          const label = `${tile ? NAMES[tile.t] : tr('Sea')}${tile?.n ? ` ${tile.n}` : ''}`;
          return (
            <g
              key={key(cell)}
              transform={`translate(${p.x} ${p.y})`}
              onClick={() => paint(cell)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  paint(cell);
                }
              }}
              role={editable ? 'button' : undefined}
              tabIndex={editable ? 0 : undefined}
              aria-label={label}
            >
              <polygon points={CORNERS} fill={tile ? COLORS[tile.t] : 'rgba(255,255,255,0.13)'} />
              {tile && tile.t !== 'desert' && (
                <>
                  <circle r="10" fill="#fffaf0" opacity={tile.n ? 1 : 0.45} />
                  <text
                    y="4"
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight="800"
                    fill={tile.n === 6 || tile.n === 8 ? '#d63c25' : '#14243d'}
                  >
                    {tile.n ?? '?'}
                  </text>
                </>
              )}
            </g>
          );
        })}
      </svg>
      <div className={styles.editorFooter}>
        <span data-problem={!!problem}>{problem ?? tr(`${tiles.length} land tiles – ready to play`)}</span>
        {editable && (
          <button type="button" onClick={() => onChange(starterBoard(maxPlayers > 4))}>
            {tr('Start over')}
          </button>
        )}
      </div>
    </div>
  );
}

export default MapEditor;

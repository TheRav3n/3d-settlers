import { useCallback } from 'react';
import { tr } from '@/i18n';
import { PLAYER_COLORS, COLOR_CONFIG, playerPaint } from '@/types';
import type { PlayerColor } from '@/types';
import styles from './home.module.css';

interface ColorPickerProps {
  selectedColor: PlayerColor | null;
  availableColors: readonly PlayerColor[];
  onChange: (color: PlayerColor) => void;
}

/**
 * ColorPicker - Grid of color options for player color selection
 *
 * Features:
 * - Grid of 12 color options
 * - Taken colors shown as disabled/grayed
 * - Current selection highlighted
 * - Colors: red, blue, orange, white, green, purple, black, bronze, gold, silver, pink, mysticblue
 * - Tooltips showing color names
 */
export function ColorPicker({
  selectedColor,
  availableColors,
  onChange,
}: ColorPickerProps) {
  const handleColorClick = useCallback(
    (color: PlayerColor) => {
      if (availableColors.includes(color)) {
        onChange(color);
      }
    },
    [availableColors, onChange]
  );

  return (
    <div
      className={styles.colorPickerContainer}
      role="radiogroup"
      aria-label={tr('Select player color')}
    >
      {PLAYER_COLORS.map((color) => {
        const colorInfo = COLOR_CONFIG[color];
        const isAvailable = availableColors.includes(color);
        const isSelected = color === selectedColor;

        return (
          <button
            key={color}
            type="button"
            role="radio"
            aria-checked={isSelected}
            aria-label={`${tr(colorInfo.name)}${!isAvailable ? tr(' (taken)') : ''}`}
            className={`${styles.colorSwatch} ${isSelected ? styles.colorSwatchSelected : ''} ${
              !isAvailable ? styles.colorSwatchDisabled : ''
            }`}
            style={{ background: playerPaint(color) }}
            onClick={() => handleColorClick(color)}
            disabled={!isAvailable}
          >
            <span className={styles.colorSwatchTooltip}>
              {tr(colorInfo.name)}
              {!isAvailable && tr(' (taken)')}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export default ColorPicker;

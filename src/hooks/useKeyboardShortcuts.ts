/** Keyboard shortcuts during a game. The keys sit around the left hand and can be changed. */

import { useEffect, useRef } from 'react';
import { tr } from '@/i18n';
import { selectShortcuts } from '@/game/state/slices/uiSlice';
import { useAppSelector } from './useAppSelector';

/** Everything the game page listens for, in the order the settings show it. */
export const SHORTCUTS = [
  { id: 'next', key: 'Space', description: tr('Roll the dice / end your turn') },
  { id: 'road', key: 'Q', description: tr('Build a road') },
  { id: 'settlement', key: 'W', description: tr('Build a settlement') },
  { id: 'city', key: 'E', description: tr('Build a city') },
  { id: 'cards', key: 'R', description: tr('Development cards') },
  { id: 'trade', key: 'T', description: tr('Trade') },
  { id: 'costs', key: 'A', description: tr('Building costs') },
  { id: 'camera', key: 'S', description: tr('Switch between 2D and 3D') },
  { id: 'settings', key: 'D', description: tr('Settings') },
  { id: 'undo', key: 'Z', description: tr('Undo your last move') },
] as const;

export type ShortcutId = (typeof SHORTCUTS)[number]['id'];
export type ShortcutKeys = Record<ShortcutId, string>;

/** The key as we write it, or null when it can't be used for a shortcut. */
export function keyName(e: Pick<KeyboardEvent, 'key'>): string | null {
  if (e.key === ' ') return 'Space';
  return e.key.length === 1 ? e.key.toUpperCase() : null;
}

/** The player's own keys, with the standard ones for the rest. */
export function useShortcutKeys(): ShortcutKeys {
  const own = useAppSelector(selectShortcuts);
  return Object.fromEntries(SHORTCUTS.map((s) => [s.id, own[s.id] ?? s.key])) as ShortcutKeys;
}

/** Gives `id` a new key. An action that already had it takes over the old one. */
export function rebind(keys: ShortcutKeys, id: ShortcutId, key: string): ShortcutKeys {
  const other = SHORTCUTS.find((s) => s.id !== id && keys[s.id] === key);
  return { ...keys, ...(other && { [other.id]: keys[id] }), [id]: key };
}

/** Calls the action for the key; leave an action out while it is not allowed. */
export function useKeyboardShortcuts(
  actions: Partial<Record<ShortcutId | 'cancel', () => void>>
): void {
  const keys = useShortcutKeys();
  const current = useRef({ actions, keys });
  useEffect(() => {
    current.current = { actions, keys };
  });
  useEffect(() => {
    // Somebody who tabs between the buttons presses them with Space
    let tabbing = false;
    const onPointerDown = () => {
      tabbing = false;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab') tabbing = true;
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const target = e.target as HTMLElement;
      if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      // An open window has its own keys
      if (document.querySelector('[role="dialog"]')) return;
      const button = target.closest('button');
      if (e.key === ' ' && button) {
        if (tabbing) return;
        // Left focused by the mouse; Space must not press it again
        button.blur();
      }
      const { actions, keys } = current.current;
      const key = keyName(e);
      const id = e.key === 'Escape' ? 'cancel' : SHORTCUTS.find((s) => keys[s.id] === key)?.id;
      const action = id && actions[id];
      if (!action) return;
      e.preventDefault();
      action();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);
}

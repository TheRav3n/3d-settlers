import { describe, expect, it } from 'vitest';
import { keyName, rebind, SHORTCUTS, type ShortcutKeys } from '@/hooks/useKeyboardShortcuts';

const standard = Object.fromEntries(SHORTCUTS.map((s) => [s.id, s.key])) as ShortcutKeys;

describe('keyboard shortcuts', () => {
  it('swaps when the key is taken, so no key does two things', () => {
    const keys = rebind(standard, 'road', 'W');
    expect(keys).toMatchObject({ road: 'W', settlement: 'Q' });
    expect(new Set(Object.values(keys)).size).toBe(SHORTCUTS.length);
  });

  it('only takes keys that type something', () => {
    expect(['q', ' ', 'å', 'Shift', 'F5', 'Enter'].map((key) => keyName({ key }))).toEqual([
      'Q', 'Space', 'Å', null, null, null,
    ]);
  });
});

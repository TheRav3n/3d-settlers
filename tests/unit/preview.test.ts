import { describe, expect, it } from 'vitest';
import { roomInPath } from '../../party/preview';

describe('the room in a shared link', () => {
  it('is found in the links people send', () => {
    expect(roomInPath('/ABCDEF')).toBe('ABCDEF');
    expect(roomInPath('/abcdef/')).toBe('ABCDEF');
    expect(roomInPath('/join/HK7PQ2')).toBe('HK7PQ2');
  });

  it('is not made up for other pages', () => {
    for (const path of ['/', '/create', '/join', '/assets/preview.jpg', '/ABC', '/ABCDE0']) expect(roomInPath(path)).toBeUndefined();
  });
});

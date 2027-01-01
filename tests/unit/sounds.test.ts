import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getAllSoundPaths } from '@/audio/soundEffects';
import { soundsForLog } from '@/hooks/useGameSounds';
import type { LogEntry } from '@/types';

const log = (...messages: string[]) => messages.map((message, i) => ({ id: `e${i}`, message }) as LogEntry);

describe('the sounds', () => {
  it('have a file each', () => {
    expect(getAllSoundPaths().filter((p) => !existsSync(`public${p}`))).toEqual([]);
  });

  it('let the witch laugh when the robber moves, and one card be snatched', () => {
    const events = log('Bo rolled 7', 'Bo moved the robber.', 'Bo stole 1 card from Al.', 'Bo stole 1 ore from Al.');
    expect(soundsForLog(events, 'e0')).toEqual(['witch', 'steal']);
  });

  it('are heard for cities, trades and moves taken back', () => {
    const events = log('Bo upgraded a settlement to a city.', 'Bo traded 4 brick to the bank for 1 ore.', 'Bo took back a trade with the bank.');
    expect(soundsForLog(events, null)).toEqual(['city_place', 'trade_accepted', 'undo']);
  });

  it('are not fooled by a name, and stay quiet when a whole log arrives', () => {
    expect(soundsForLog(log('Al built a settlement. gets nothing.'), null)).toEqual([]);
    expect(soundsForLog(log(...Array(40).fill('Bo built a settlement.')), null)).toEqual([]);
  });
});

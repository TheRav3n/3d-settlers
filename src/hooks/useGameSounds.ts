/**
 * useGameSounds - plays the sounds of the game.
 *
 * Most follow the event log, which every player receives, so that everybody
 * hears the same. The rest follows what this player sees change.
 */

import { useEffect, useRef } from 'react';
import { useAppSelector } from './index';
import { useSound } from './useSound';
import type { SoundEffect } from '@/audio';
import {
  selectPhase,
  selectCurrentPlayerId,
  selectLongestRoad,
  selectLargestArmy,
  selectTurnTimeRemaining,
  selectWinnerId,
} from '@/game/state/slices/gameSlice';
import { selectRoads } from '@/game/state/slices/boardSlice';
import { selectLocalPlayerId } from '@/game/state/slices/lobbySlice';
import { selectPendingIncomingOffers } from '@/game/state/slices/tradeSlice';
import { selectChat, selectLog } from '@/game/state/slices/logSlice';
import { selectToasts } from '@/game/state/slices/uiSlice';
import type { LogEntry } from '@/types';

/** The end of the sentence tells what happened; it starts with a name, which could be anything */
const EVENTS: [RegExp, SoundEffect][] = [
  [/ rolled \d+$/, 'dice_roll'],
  [/ built a settlement\.$/, 'settlement_place'],
  [/ upgraded a settlement to a city\.$/, 'city_place'],
  [/ took back a [a-z ]+\.$/, 'undo'],
  [/ bought a development card\.$/, 'devcard_bought'],
  [/ played a Knight card\.$/, 'knight'],
  [/ played Road Building\.$/, 'devcard_used'],
  [/ played Year of Plenty: [^:]+\.$/, 'year_of_plenty'],
  [/ played Monopoly and took \d+ \w+\.$/, 'monopoly'],
  [/ moved the robber( but there is no one to steal from)?\.$/, 'witch'],
  [/ stole 1 [a-z]+ from .+\.$/, 'steal'],
  [/ accepted trade with .+: gave .+ for .+\.$/, 'trade_accepted'],
  [/ traded \d+ \w+ to the bank for \d+ \w+\.$/, 'trade_accepted'],
];

/** More than this at once is a log that was fetched again, not something that just happened */
const MOST_AT_ONCE = 12;

/** The sounds for what was added to the log after the entry `lastSeen`, each only once */
export function soundsForLog(log: LogEntry[], lastSeen: string | null): SoundEffect[] {
  const added = log.slice(log.findIndex((e) => e.id === lastSeen) + 1);
  if (added.length > MOST_AT_ONCE) return [];
  const sounds = added.flatMap((e) => EVENTS.find(([text]) => text.test(e.message))?.[1] ?? []);
  return [...new Set(sounds)];
}

/** Calls `onChange` when the value is another than last time, not for the first one */
function useChange<T>(value: T, onChange: (before: T) => void): void {
  const before = useRef(value);
  useEffect(() => {
    if (before.current === value) return;
    const old = before.current;
    before.current = value;
    onChange(old);
  });
}

export function useGameSounds(): void {
  const { playSound } = useSound();
  const me = useAppSelector(selectLocalPlayerId);
  const phase = useAppSelector(selectPhase);
  const log = useAppSelector(selectLog);
  const chat = useAppSelector(selectChat);
  const isMyTurn = useAppSelector(selectCurrentPlayerId) === me;

  // The game has just begun when the first houses are up next and nothing has happened
  const justBegun = log.length === 0 && phase.startsWith('setup');
  const welcomed = useRef(false);
  useEffect(() => {
    if (!justBegun || welcomed.current) return;
    welcomed.current = true;
    playSound('game_start');
  }, [justBegun, playSound]);

  // The log leaves out the roads placed at the start
  const roads = useAppSelector(selectRoads).length;
  useChange(roads, (before) => {
    if (roads === before + 1) playSound('road_place');
  });

  useChange(log, (before) => {
    soundsForLog(log, before.at(-1)?.id ?? null).forEach(playSound);
  });

  useChange(isMyTurn, () => {
    if (isMyTurn && !justBegun && (phase === 'roll' || phase.startsWith('setup'))) playSound('your_turn');
  });
  useChange(phase, () => {
    if (phase === 'discard') playSound('discard');
  });
  const timeLeft = useAppSelector(selectTurnTimeRemaining);
  useChange(timeLeft, (before) => {
    if (isMyTurn && before > 10 && timeLeft <= 10 && timeLeft > 0) playSound('timer_warning');
  });

  const roadHolder = useAppSelector(selectLongestRoad)?.playerId;
  useChange(roadHolder, () => {
    if (roadHolder) playSound(roadHolder === me ? 'longest_road' : 'achievement');
  });
  const armyHolder = useAppSelector(selectLargestArmy)?.playerId;
  useChange(armyHolder, () => {
    if (armyHolder) playSound(armyHolder === me ? 'largest_army' : 'achievement');
  });
  const winner = useAppSelector(selectWinnerId);
  useChange(winner, () => {
    if (winner) playSound('victory');
  });

  const offers = useAppSelector(selectPendingIncomingOffers).filter((o) => o.fromPlayerId !== me).length;
  useChange(offers, (before) => {
    if (offers > before) playSound('trade_proposed');
  });
  useChange(chat.length, (before) => {
    if (chat.slice(before).some((m) => m.playerId !== me)) playSound('chat_message');
  });
  const toast = useAppSelector(selectToasts).at(-1);
  useChange(toast?.id, () => {
    if (toast?.type === 'warning' || toast?.type === 'error') playSound('error');
  });
}

export default useGameSounds;

/**
 * useResourceAnimations - cards that fly from the tiles to the players.
 *
 * Compares everybody's cards between updates. Cards won by a roll wait for the
 * dice to land; anything else (trades, cards played) flies right away.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppSelector } from './useAppSelector';
import { selectBuildings, selectTiles } from '../game/state/slices/boardSlice';
import { selectLastRoll, selectTurn } from '../game/state/slices/gameSlice';
import { selectLocalPlayerId } from '../game/state/slices/lobbySlice';
import { selectPlayers, selectTurnOrder } from '../game/state/slices/playersSlice';
import { soundManager } from '../audio';
import { DICE_MS, playerHex, projectHex } from '../components/board3d/layout';
import type { ResourceAnimationData } from '../components/animations/ResourceAnimation';
import type { ResourceCounts, ResourceType } from '../types/common';
import { getHexVertices, vertexKey } from '../utils/hex';
import { TERRAIN_RESOURCE } from '../utils/boardSetup';

const RESOURCES: ResourceType[] = ['brick', 'lumber', 'ore', 'grain', 'wool'];
const SUMMARY_MS = 2200;
/** How long a card is in the air, as in ResourceAnimation */
const FLIGHT_MS = 700;

export interface ResourceGainSummary {
  id: string;
  gained: Partial<ResourceCounts>;
}

let nextId = 0;

export function useResourceAnimations() {
  const players = useAppSelector(selectPlayers);
  const turnOrder = useAppSelector(selectTurnOrder);
  const localPlayerId = useAppSelector(selectLocalPlayerId);
  const tiles = useAppSelector(selectTiles);
  const buildings = useAppSelector(selectBuildings);
  const lastRoll = useAppSelector(selectLastRoll);
  const turn = useAppSelector(selectTurn);

  const [animations, setAnimations] = useState<ResourceAnimationData[]>([]);
  const [gainSummary, setGainSummary] = useState<ResourceGainSummary | null>(null);
  const before = useRef<Record<string, { resources: ResourceCounts; timesWasRobbed: number }>>({});
  const rollSeen = useRef<number | null>(lastRoll ? turn : null);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  const later = useCallback((ms: number, run: () => void) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      run();
    }, ms);
    timers.current.add(timer);
  }, []);

  useEffect(() => {
    const newRoll = lastRoll !== null && rollSeen.current !== turn;
    if (newRoll) rollSeen.current = turn;

    const victim = players.find((p) => p.timesWasRobbed > (before.current[p.id]?.timesWasRobbed ?? Infinity));
    for (const player of players) {
      const old = before.current[player.id]?.resources;
      before.current[player.id] = player;
      if (!old || old === player.resources) continue;

      const gained: Partial<ResourceCounts> = {};
      for (const r of RESOURCES) {
        const diff = player.resources[r] - old[r];
        if (diff > 0) gained[r] = diff;
      }
      if (!Object.keys(gained).length) continue;

      const own = new Set(
        buildings.filter((b) => b.playerId === player.id).map((b) => vertexKey(b.vertex))
      );
      const sources = (resource: ResourceType) =>
        newRoll
          ? tiles.filter(
              (t) =>
                t.number === lastRoll.total &&
                TERRAIN_RESOURCE[t.terrain] === resource &&
                getHexVertices(t.coord).some((v) => own.has(vertexKey(v)))
            )
          : [];

      later(newRoll ? DICE_MS : 0, () => {
        const isMe = player.id === localPlayerId;
        const seat = (id: string) =>
          id === localPlayerId
            ? { x: window.innerWidth / 2 - 165, y: window.innerHeight - 60 }
            : { x: window.innerWidth - 170, y: 42 + Math.max(0, turnOrder.indexOf(id)) * 66 };
        const to = seat(player.id);
        const middle = { x: window.innerWidth / 2 - 165, y: window.innerHeight * 0.42 };
        const flying: ResourceAnimationData[] = [];
        for (const [resource, count] of Object.entries(gained) as [ResourceType, number][]) {
          const from = sources(resource);
          for (let i = 0; i < Math.min(count, 8); i++) {
            const tile = from[i % Math.max(1, from.length)];
            flying.push({
              id: `gain-${nextId++}`,
              // Which card was stolen is between the two of them
              resource: victim ? undefined : resource,
              playerId: player.id,
              playerColor: playerHex(player.color),
              fromPosition: victim ? seat(victim.id) : (tile && projectHex(tile.coord)) || middle,
              toPosition: to,
              delay: flying.length * 90,
            });
          }
        }
        setAnimations((list) => [...list, ...flying]);
        if (isMe) {
          // One tap for each card as it lands
          flying.forEach((card) => later((card.delay ?? 0) + FLIGHT_MS, () => soundManager.play('card')));
          const id = `summary-${nextId++}`;
          setGainSummary({ id, gained });
          later(SUMMARY_MS, () => setGainSummary((s) => (s?.id === id ? null : s)));
        }
      });
    }
  }, [players, turnOrder, tiles, buildings, lastRoll, turn, localPlayerId, later]);

  const handleAnimationComplete = useCallback((id: string) => {
    setAnimations((list) => list.filter((a) => a.id !== id));
  }, []);

  return { animations, gainSummary, handleAnimationComplete };
}

export default useResourceAnimations;

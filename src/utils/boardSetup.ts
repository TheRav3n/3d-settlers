/**
 * Creates the board, harbours and supplies for a new game.
 *
 * - Duel (2 players): 14 tiles, 8 harbours, otherwise as standard
 * - Standard: 19 tiles, 9 harbours, 19 of each resource, 25 cards
 * - Expansion (5-6 players): 30 tiles, 11 harbours, 24 of each, 34 cards
 * - Custom: tiles painted by the host in the lobby
 *
 * A blind game starts with hideTiles; revealTiles deals the land once everybody
 * has placed. Nothing is decided before that, so there is nothing to peek at.
 */

import type { HexTile, Port, PortType } from '../types/board';
import type { ResourceCounts, ResourceType, TerrainType } from '../types/common';
import type { DevelopmentCardType } from '../types/cards';
import {
  createNumberArray,
  createTerrainArray,
  DUEL_NUMBER_DISTRIBUTION,
  DUEL_TILE_DISTRIBUTION,
  EXPANDED_NUMBER_DISTRIBUTION,
  EXPANDED_TILE_DISTRIBUTION,
  shuffle,
  STANDARD_NUMBER_DISTRIBUTION,
  STANDARD_TILE_DISTRIBUTION,
} from './boardGenerator';
import { generateDuelBoardHexes, generateExpandedBoardHexes, generateStandardBoardHexes } from './hexMath';
import {
  edgeKey,
  getEdgeVertices,
  getHexEdges,
  getHexNeighbors,
  vertexKey,
  type EdgeCoord,
  type HexCoord,
} from './hex';

export type MapChoice = 'duel' | 'random' | 'expansion' | 'custom';

/** One painted tile. `n` is left out when the number should be random. */
export interface CustomTile {
  q: number;
  r: number;
  t: TerrainType;
  n?: number;
}

export const CUSTOM_TERRAINS: TerrainType[] = [
  'forest',
  'pasture',
  'fields',
  'hills',
  'mountains',
  'desert',
];
export const CUSTOM_NUMBERS = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12];
export const CUSTOM_RADIUS = 4;

const LARGE_BOARD_TILES = 19;
const id = (h: HexCoord) => `${h.q},${h.r}`;

/** All cells the custom map can use. */
export function customCells(): HexCoord[] {
  const cells: HexCoord[] = [];
  for (let r = -3; r <= 3; r++) {
    for (let q = -CUSTOM_RADIUS; q <= CUSTOM_RADIUS; q++) {
      if (Math.abs(q + r / 2) <= 3.5) cells.push({ q, r });
    }
  }
  return cells;
}

/** Returns why a custom map can't be used, or null when it is fine. */
export function customBoardProblem(tiles: CustomTile[] | undefined, maxPlayers: number): string | null {
  const minimum = maxPlayers > 4 ? 24 : 16;
  if (!tiles || tiles.length < minimum) {
    return `Needs at least ${minimum} land tiles for ${maxPlayers} players`;
  }
  const allowed = new Set(customCells().map(id));
  const land = new Set(tiles.map(id));
  if (land.size !== tiles.length) return 'The same tile is used twice';
  for (const t of tiles) {
    if (!allowed.has(id(t)) || !CUSTOM_TERRAINS.includes(t.t)) return 'The map has an invalid tile';
    if (t.n !== undefined && !CUSTOM_NUMBERS.includes(t.n)) return 'The map has an invalid number';
  }
  const seen = new Set([id(tiles[0])]);
  const queue: HexCoord[] = [tiles[0]];
  while (queue.length) {
    for (const n of getHexNeighbors(queue.pop()!)) {
      if (land.has(id(n)) && !seen.has(id(n))) {
        seen.add(id(n));
        queue.push(n);
      }
    }
  }
  return seen.size === land.size ? null : 'All land has to be connected';
}

const isHot = (n?: number) => n === 6 || n === 8;

/** Fills in missing numbers, keeping 6s and 8s apart whenever possible. */
function assignNumbers(tiles: HexTile[], pool: number[]): void {
  const open = tiles.filter((t) => t.terrain !== 'desert' && t.number === undefined);
  const byId = new Map(tiles.map((t) => [id(t.coord), t]));
  const numbers: number[] = [];
  while (numbers.length < open.length) numbers.push(...shuffle([...pool]));
  numbers.length = open.length;

  const clashes = () =>
    tiles.reduce(
      (sum, t) =>
        isHot(t.number)
          ? sum + getHexNeighbors(t.coord).filter((n) => isHot(byId.get(id(n))?.number)).length
          : sum,
      0
    );

  shuffle(numbers);
  open.forEach((t, i) => (t.number = numbers[i]));

  // Swap pairs until no hot numbers touch. Always ends with the best found.
  let current = clashes();
  for (let i = 0; i < 4000 && current > 0; i++) {
    const a = open[Math.floor(Math.random() * open.length)];
    const b = open[Math.floor(Math.random() * open.length)];
    [a.number, b.number] = [b.number, a.number];
    const next = clashes();
    if (next <= current) current = next;
    else [a.number, b.number] = [b.number, a.number];
  }
}

function toTile(coord: HexCoord, terrain: TerrainType, number?: number): HexTile {
  return { id: id(coord), coord, terrain, number, hasRobber: false, hasPirate: false, isFog: false };
}

const BOARDS = {
  duel: { hexes: generateDuelBoardHexes, terrain: DUEL_TILE_DISTRIBUTION, numbers: DUEL_NUMBER_DISTRIBUTION },
  standard: { hexes: generateStandardBoardHexes, terrain: STANDARD_TILE_DISTRIBUTION, numbers: STANDARD_NUMBER_DISTRIBUTION },
  large: { hexes: generateExpandedBoardHexes, terrain: EXPANDED_TILE_DISTRIBUTION, numbers: EXPANDED_NUMBER_DISTRIBUTION },
};

export function createTiles(
  map: string,
  playerCount: number,
  customBoard?: CustomTile[]
): HexTile[] {
  let tiles: HexTile[];
  let pool: number[];

  if (map === 'custom' && customBoardProblem(customBoard, playerCount) === null) {
    tiles = customBoard!.map((t) =>
      toTile({ q: t.q, r: t.r }, t.t, t.t === 'desert' ? undefined : t.n)
    );
    pool = createNumberArray(EXPANDED_NUMBER_DISTRIBUTION);
  } else {
    const large = map === 'expansion' || playerCount > 4;
    const board = BOARDS[large ? 'large' : map === 'duel' && playerCount <= 2 ? 'duel' : 'standard'];
    const terrains = shuffle(createTerrainArray(board.terrain));
    tiles = board.hexes().map((coord, i) => toTile(coord, terrains[i] as TerrainType));
    pool = createNumberArray(board.numbers);
  }

  return finish(tiles, pool);
}

/** Turns every tile face down. */
export const hideTiles = (tiles: HexTile[]): HexTile[] =>
  tiles.map((t) => ({ ...toTile(t.coord, 'fog'), isFog: true }));

/** Deals land and numbers to a hidden island. A custom map keeps its tiles, but they are shuffled. */
export function revealTiles(hidden: HexTile[], customBoard?: CustomTile[]): HexTile[] {
  const painted = new Set(customBoard?.map(id));
  const custom =
    customBoard && painted.size === hidden.length && hidden.every((t) => painted.has(id(t.coord)));
  const board =
    BOARDS[hidden.length > LARGE_BOARD_TILES ? 'large' : hidden.length < 16 ? 'duel' : 'standard'];
  const deck: { t: TerrainType; n?: number }[] = custom
    ? [...customBoard]
    : createTerrainArray(board.terrain).map((t) => ({ t: t as TerrainType }));
  shuffle(deck);
  const tiles = hidden.map(({ coord }, i) => {
    const { t, n } = deck[i % deck.length];
    return toTile(coord, t, t === 'desert' ? undefined : n);
  });
  return finish(tiles, createNumberArray(custom ? EXPANDED_NUMBER_DISTRIBUTION : board.numbers));
}

function finish(tiles: HexTile[], pool: number[]): HexTile[] {
  assignNumbers(tiles, pool);

  // Exactly one robber, also when there are two deserts - or none at all.
  const start =
    tiles.find((t) => t.terrain === 'desert') ??
    [...tiles].sort((a, b) => Math.abs((b.number ?? 7) - 7) - Math.abs((a.number ?? 7) - 7))[0];
  if (start) start.hasRobber = true;
  return tiles;
}

/** The outer coastline as a connected loop of edges. */
export function coastline(hexes: HexCoord[]): EdgeCoord[] {
  const count = new Map<string, { edge: EdgeCoord; n: number }>();
  for (const hex of hexes) {
    for (const edge of getHexEdges(hex)) {
      const entry = count.get(edgeKey(edge)) ?? { edge, n: 0 };
      entry.n++;
      count.set(edgeKey(edge), entry);
    }
  }
  const coast = [...count.values()].filter((e) => e.n === 1).map((e) => e.edge);
  const byVertex = new Map<string, EdgeCoord[]>();
  for (const edge of coast) {
    for (const v of getEdgeVertices(edge)) {
      byVertex.set(vertexKey(v), [...(byVertex.get(vertexKey(v)) ?? []), edge]);
    }
  }

  const visited = new Set<string>();
  let longest: EdgeCoord[] = [];
  for (const start of coast) {
    if (visited.has(edgeKey(start))) continue;
    const loop: EdgeCoord[] = [];
    let current: EdgeCoord | undefined = start;
    let at = vertexKey(getEdgeVertices(start)[1]);
    while (current) {
      loop.push(current);
      visited.add(edgeKey(current));
      const next: EdgeCoord | undefined = byVertex.get(at)?.find((e) => !visited.has(edgeKey(e)));
      if (next) {
        const [a, b] = getEdgeVertices(next);
        at = vertexKey(a) === at ? vertexKey(b) : vertexKey(a);
      }
      current = next;
    }
    // Inland lakes form their own, shorter loops.
    if (loop.length > longest.length) longest = loop;
  }
  return longest;
}

/**
 * Harbours around the coast. Every 2:1 harbour has a 3:1 harbour on both sides,
 * which takes an equal number of each; where they end up is random.
 */
export function createPorts(tiles: HexTile[]): Port[] {
  const coast = coastline(tiles.map((t) => t.coord));
  const resources: PortType[] = shuffle(['brick', 'lumber', 'ore', 'grain', 'wool']);
  if (tiles.length > LARGE_BOARD_TILES) {
    resources.splice(3, 0, resources[0]);
  }
  const pairs = Math.min(resources.length, Math.floor(coast.length / 6));
  const count = pairs * 2;
  const start = Math.floor(Math.random() * coast.length);

  return Array.from({ length: count }, (_, i) => {
    const type: PortType = i % 2 ? 'generic' : resources[i / 2];
    const edge = coast[(start + Math.floor((i * coast.length) / count)) % coast.length];
    return {
      id: `port-${i}`,
      edge,
      type,
      ratio: type === 'generic' ? 3 : 2,
      vertices: getEdgeVertices(edge),
    };
  });
}

export const isLargeBoard = (tileCount: number): boolean => tileCount > LARGE_BOARD_TILES;

export function initialBank(tileCount: number): ResourceCounts {
  const n = isLargeBoard(tileCount) ? 24 : 19;
  return { brick: n, lumber: n, ore: n, grain: n, wool: n };
}

/** How many of each development card a full deck holds. */
export function deckComposition(tileCount: number): Record<DevelopmentCardType, number> {
  return isLargeBoard(tileCount)
    ? { knight: 20, victoryPoint: 5, roadBuilding: 3, yearOfPlenty: 3, monopoly: 3 }
    : { knight: 14, victoryPoint: 5, roadBuilding: 2, yearOfPlenty: 2, monopoly: 2 };
}

export const deckSize = (tileCount: number): number =>
  Object.values(deckComposition(tileCount)).reduce((a, b) => a + b, 0);

/**
 * Draws from what is actually left in the deck. The remainder is derived from
 * the cards already dealt, so a new host can take over without extra state.
 */
export function drawDevCard(
  tileCount: number,
  dealt: DevelopmentCardType[]
): DevelopmentCardType | null {
  const left = deckComposition(tileCount);
  for (const type of dealt) left[type]--;
  const deck = (Object.keys(left) as DevelopmentCardType[]).flatMap((type) =>
    Array<DevelopmentCardType>(Math.max(0, left[type])).fill(type)
  );
  return deck.length ? deck[Math.floor(Math.random() * deck.length)] : null;
}

export const TERRAIN_RESOURCE: Partial<Record<TerrainType, ResourceType>> = {
  hills: 'brick',
  forest: 'lumber',
  mountains: 'ore',
  fields: 'grain',
  pasture: 'wool',
};

/**
 * Placement rules shared by the host's validation and the board highlights.
 *
 * Everything that answers "may this player build / move here?" lives in this
 * file, so what the board highlights and what the host accepts cannot drift
 * apart.
 */

import type { Building, HexTile, Road } from '../types/board';
import type { Player } from '../types/player';
import {
  edgeKey,
  getEdgeVertices,
  getHexEdges,
  getHexVertices,
  getVertexEdges,
  vertexKey,
  type EdgeCoord,
  type HexCoord,
  type VertexCoord,
} from './hex';

export interface PlacementBoard {
  tiles: HexTile[];
  buildings: Building[];
  roads: Road[];
}

export const hexId = (hex: HexCoord): string => `${hex.q},${hex.r}`;

const isLand = (tile: HexTile): boolean => tile.terrain !== 'water';

/** Vertices one edge away from the given vertex. */
export function neighborVertices(vertex: VertexCoord): VertexCoord[] {
  const key = vertexKey(vertex);
  return getVertexEdges(vertex).map((edge) => {
    const [a, b] = getEdgeVertices(edge);
    return vertexKey(a) === key ? b : a;
  });
}

/** Every buildable vertex, i.e. the corners of all land tiles. */
export function landVertices(tiles: HexTile[]): Map<string, VertexCoord> {
  const result = new Map<string, VertexCoord>();
  for (const tile of tiles) {
    if (!isLand(tile)) continue;
    for (const v of getHexVertices(tile.coord)) result.set(vertexKey(v), v);
  }
  return result;
}

/** Every buildable edge, i.e. the sides of all land tiles. */
export function landEdges(tiles: HexTile[]): Map<string, EdgeCoord> {
  const result = new Map<string, EdgeCoord>();
  for (const tile of tiles) {
    if (!isLand(tile)) continue;
    for (const e of getHexEdges(tile.coord)) result.set(edgeKey(e), e);
  }
  return result;
}

/** Land vertices that are free and respect the distance rule. */
function openVertices(board: PlacementBoard): VertexCoord[] {
  const blocked = new Set<string>();
  for (const b of board.buildings) {
    blocked.add(vertexKey(b.vertex));
    for (const v of neighborVertices(b.vertex)) blocked.add(vertexKey(v));
  }
  return [...landVertices(board.tiles)].filter(([key]) => !blocked.has(key)).map(([, v]) => v);
}

export function validSetupSettlements(board: PlacementBoard): VertexCoord[] {
  return openVertices(board);
}

export function validSettlements(board: PlacementBoard, playerId: string): VertexCoord[] {
  const reachable = new Set<string>();
  for (const road of board.roads) {
    if (road.playerId !== playerId) continue;
    for (const v of getEdgeVertices(road.edge)) reachable.add(vertexKey(v));
  }
  return openVertices(board).filter((v) => reachable.has(vertexKey(v)));
}

export function validCities(board: PlacementBoard, playerId: string): VertexCoord[] {
  return board.buildings
    .filter((b) => b.playerId === playerId && b.type === 'settlement')
    .map((b) => b.vertex);
}

export function validSetupRoads(board: PlacementBoard, settlement: VertexCoord): EdgeCoord[] {
  const land = landEdges(board.tiles);
  const taken = new Set(board.roads.map((r) => edgeKey(r.edge)));
  return getVertexEdges(settlement).filter((e) => land.has(edgeKey(e)) && !taken.has(edgeKey(e)));
}

/**
 * Free edges touching one of the player's buildings, or one of their roads at
 * a vertex that isn't occupied by an opponent.
 */
export function validRoads(board: PlacementBoard, playerId: string): EdgeCoord[] {
  const land = landEdges(board.tiles);
  const taken = new Set(board.roads.map((r) => edgeKey(r.edge)));
  const owner = new Map(board.buildings.map((b) => [vertexKey(b.vertex), b.playerId]));

  const from = new Map<string, VertexCoord>();
  for (const b of board.buildings) {
    if (b.playerId === playerId) from.set(vertexKey(b.vertex), b.vertex);
  }
  for (const road of board.roads) {
    if (road.playerId !== playerId) continue;
    for (const v of getEdgeVertices(road.edge)) {
      const occupant = owner.get(vertexKey(v));
      if (occupant === undefined || occupant === playerId) from.set(vertexKey(v), v);
    }
  }

  const result = new Map<string, EdgeCoord>();
  for (const v of from.values()) {
    for (const e of getVertexEdges(v)) {
      const key = edgeKey(e);
      if (land.has(key) && !taken.has(key)) result.set(key, e);
    }
  }
  return [...result.values()];
}

/** Ids of players with a building on one of the hex's corners. */
export function playersOnHex(buildings: Building[], hex: HexCoord): string[] {
  const corners = new Set(getHexVertices(hex).map(vertexKey));
  return [
    ...new Set(buildings.filter((b) => corners.has(vertexKey(b.vertex))).map((b) => b.playerId)),
  ];
}

export const handSize = (player: Pick<Player, 'resources'>): number =>
  Object.values(player.resources).reduce((sum, n) => sum + n, 0);

/** Opponents next to the hex who hold at least one card. */
export function stealVictims(
  board: PlacementBoard,
  players: Player[],
  hex: HexCoord,
  playerId: string
): Player[] {
  const onHex = playersOnHex(board.buildings, hex);
  return players.filter((p) => p.id !== playerId && onHex.includes(p.id) && handSize(p) > 0);
}

/**
 * Hexes the robber may move to. With the friendly robber rule, hexes next to
 * an opponent with fewer than 3 points are protected - unless that would leave
 * nowhere to go.
 */
export function validRobberHexes(
  board: PlacementBoard,
  players: Player[],
  robber: HexCoord | null,
  playerId: string,
  friendlyRobber: boolean
): HexCoord[] {
  const all = board.tiles
    .filter((t) => isLand(t) && !(robber && t.coord.q === robber.q && t.coord.r === robber.r))
    .map((t) => t.coord);
  if (!friendlyRobber) return all;

  const protectedIds = new Set(
    players.filter((p) => p.id !== playerId && (p.victoryPoints ?? 0) < 3).map((p) => p.id)
  );
  const allowed = all.filter(
    (hex) => !playersOnHex(board.buildings, hex).some((id) => protectedIds.has(id))
  );
  return allowed.length > 0 ? allowed : all;
}

/** Length of the player's longest unbroken road. */
export function longestRoadLength(
  board: Pick<PlacementBoard, 'roads' | 'buildings'>,
  playerId: string
): number {
  const blocked = new Set(
    board.buildings.filter((b) => b.playerId !== playerId).map((b) => vertexKey(b.vertex))
  );
  const graph = new Map<string, { edge: string; to: string }[]>();
  for (const road of board.roads) {
    if (road.playerId !== playerId) continue;
    const [a, b] = getEdgeVertices(road.edge).map(vertexKey);
    const edge = edgeKey(road.edge);
    graph.set(a, [...(graph.get(a) ?? []), { edge, to: b }]);
    graph.set(b, [...(graph.get(b) ?? []), { edge, to: a }]);
  }

  const used = new Set<string>();
  const walk = (at: string, first: boolean): number => {
    // A road may end at an opponent's building, but not continue through it.
    if (!first && blocked.has(at)) return 0;
    let best = 0;
    for (const { edge, to } of graph.get(at) ?? []) {
      if (used.has(edge)) continue;
      used.add(edge);
      best = Math.max(best, 1 + walk(to, false));
      used.delete(edge);
    }
    return best;
  };

  let longest = 0;
  for (const start of graph.keys()) longest = Math.max(longest, walk(start, true));
  return longest;
}

/**
 * Where things are in the 3D world.
 *
 * One hex has radius 1. x and z follow the flat board from utils/hex, and the
 * sand paths between the tiles are at y = 0.
 */

import { axialToPixel, edgeToPixel, getEdgeVertices, vertexToPixel } from '@/utils/hex';
import type { EdgeCoord, HexCoord, VertexCoord } from '@/utils/hex';
import { COLOR_CONFIG, type PlayerColor } from '@/types';

export type Point = [number, number, number];

export const SEA_LEVEL = -0.34;
/** How far the ground of a tile rises above the paths. */
export const GROUND_LEVEL = 0.11;
/** Pieces stand on foundations this high, so tiles never cut them off. */
export const PIECE_LEVEL = 0.105;

export const hexPoint = (hex: HexCoord, y = 0): Point => {
  const p = axialToPixel(hex, 1);
  return [p.x, y, p.y];
};
/** Corners and edges are measured from the top of the foundations. */
export const vertexPoint = (vertex: VertexCoord, y = 0): Point => {
  const p = vertexToPixel(vertex, 1);
  return [p.x, PIECE_LEVEL + y, p.y];
};
export const edgePoint = (edge: EdgeCoord, y = 0): Point => {
  const p = edgeToPixel(edge, 1);
  return [p.x, PIECE_LEVEL + y, p.y];
};
/** Turns something lying along the x axis so that it follows the edge. */
export const edgeAngle = (edge: EdgeCoord): number => {
  const [a, b] = getEdgeVertices(edge).map((v) => vertexToPixel(v, 1));
  return -Math.atan2(b.y - a.y, b.x - a.x);
};

export const playerHex = (color?: PlayerColor | null): string =>
  (color && COLOR_CONFIG[color]?.hex) || '#ffffff';

/** Centre and radius of the island, used to frame the camera. */
export function islandBounds(hexes: HexCoord[]) {
  const points = hexes.map((h) => hexPoint(h));
  if (!points.length) return { center: [0, 0, 0] as Point, radius: 4 };
  const xs = points.map((p) => p[0]);
  const zs = points.map((p) => p[2]);
  const center: Point = [
    (Math.min(...xs) + Math.max(...xs)) / 2,
    0,
    (Math.min(...zs) + Math.max(...zs)) / 2,
  ];
  const radius =
    1 + Math.max(...points.map((p) => Math.hypot(p[0] - center[0], p[2] - center[2])));
  return { center, radius };
}

/** Repeatable randomness, so a tile looks the same on every screen. */
export function seeded(text: string): () => number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

// Lets the resource cards fly from the right spot on screen, whatever the
// camera is doing.
type Projector = (hex: HexCoord) => { x: number; y: number } | null;
let projector: Projector | null = null;
/** Returns a clean-up that leaves a newer projector alone. */
export const setProjector = (fn: Projector) => {
  projector = fn;
  return () => {
    if (projector === fn) projector = null;
  };
};
export const projectHex: Projector = (hex) => projector?.(hex) ?? null;

/** How long the dice roll. Everything the roll causes waits for them. */
export const DICE_MS = 1500;

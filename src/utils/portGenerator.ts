/**
 * Port Generation Utilities for OpenCatan
 *
 * Generates port positions for the game board based on standard Catan rules.
 */

import type { Port, PortType, VertexCoord, EdgeCoord, HexCoord } from '../types';
import { HEX_SIZE } from './hexMath';
import {
  generateStandardBoard,
  getEdgeVertices,
  vertexToPixel,
  vertexKey,
  edgeKey,
} from './hex';

/**
 * Port position with visual rendering information
 */
export interface PortPosition {
  id: string;
  type: PortType;
  ratio: 2 | 3;
  /** The two vertices players can build on to access this port */
  vertices: [VertexCoord, VertexCoord];
  /** Pixel position for rendering the port icon */
  x: number;
  y: number;
  /** Rotation angle for the port icon */
  rotation: number;
}

/**
 * Standard port configuration for base Catan
 * 4 generic (3:1) ports and 5 specialized (2:1) ports
 */
const STANDARD_PORT_TYPES: PortType[] = [
  'generic',    // 3:1
  'grain',      // 2:1
  'ore',        // 2:1
  'generic',    // 3:1
  'wool',       // 2:1
  'generic',    // 3:1
  'generic',    // 3:1
  'brick',      // 2:1
  'lumber',     // 2:1
];

/**
 * The 6 possible coastal edge directions from a hex, and the (dq, dr)
 * offset to the neighboring hex in that direction. Matches the EdgeCoord
 * direction convention used throughout the codebase (hex.ts).
 */
const BOUNDARY_DIRECTIONS: Array<{ direction: EdgeCoord['direction']; dq: number; dr: number }> = [
  { direction: 'E', dq: 1, dr: 0 },
  { direction: 'NE', dq: 1, dr: -1 },
  { direction: 'NW', dq: 0, dr: -1 },
  { direction: 'W', dq: -1, dr: 0 },
  { direction: 'SW', dq: -1, dr: 1 },
  { direction: 'SE', dq: 0, dr: 1 },
];

function hexSetKey(hex: HexCoord): string {
  return `${hex.q},${hex.r}`;
}

/**
 * Finds every coastal (land-to-water) edge of the board and walks them in
 * order around the coastline, producing a single cyclic sequence of edges.
 */
function getOrderedCoastalEdges(): EdgeCoord[] {
  const hexes = generateStandardBoard();
  const hexSet = new Set(hexes.map(hexSetKey));

  const boundaryEdges: EdgeCoord[] = [];
  for (const hex of hexes) {
    for (const { direction, dq, dr } of BOUNDARY_DIRECTIONS) {
      const neighborKey = hexSetKey({ q: hex.q + dq, r: hex.r + dr });
      if (!hexSet.has(neighborKey)) {
        boundaryEdges.push({ hex, direction });
      }
    }
  }

  // Map each vertex to the (up to 2) coastal edges that touch it, so we can
  // walk the coastline edge-by-edge like a connected loop.
  const vertexToEdges = new Map<string, EdgeCoord[]>();
  for (const edge of boundaryEdges) {
    const [v1, v2] = getEdgeVertices(edge);
    for (const v of [v1, v2]) {
      const key = vertexKey(v);
      const list = vertexToEdges.get(key) ?? [];
      list.push(edge);
      vertexToEdges.set(key, list);
    }
  }

  const ordered: EdgeCoord[] = [];
  const visited = new Set<string>();
  let current = boundaryEdges[0];
  let [, forwardVertex] = getEdgeVertices(current);
  let forwardKey = vertexKey(forwardVertex);

  while (current && !visited.has(edgeKey(current))) {
    ordered.push(current);
    visited.add(edgeKey(current));

    const touching = vertexToEdges.get(forwardKey) ?? [];
    const next = touching.find((e) => edgeKey(e) !== edgeKey(current));
    if (!next) break;

    const [n1, n2] = getEdgeVertices(next);
    forwardKey = vertexKey(n1) === forwardKey ? vertexKey(n2) : vertexKey(n1);
    current = next;
  }

  return ordered;
}

/**
 * Places the 9 standard ports evenly around the coastline, leaving roughly
 * 2 coastal edges without port access between each consecutive port (the
 * official board's edges don't divide perfectly evenly into that pattern,
 * so a few groups get one extra gap edge to use up the full coastline).
 *
 * The port icon is positioned at the true midpoint between its two pier
 * vertices, nudged outward from the board center so it sits in open water
 * - this keeps both piers visually symmetric.
 */
function assignPortsAlongCoast(coastalEdges: EdgeCoord[], hexSize: number): PortPosition[] {
  const total = coastalEdges.length;
  const portCount = STANDARD_PORT_TYPES.length;
  const baseGap = 2;
  const extraEdges = total - (baseGap + 1) * portCount;

  const ports: PortPosition[] = [];
  let edgeIndex = 0;

  for (let i = 0; i < portCount; i++) {
    const extraHere =
      Math.floor(((i + 1) * extraEdges) / portCount) - Math.floor((i * extraEdges) / portCount);
    edgeIndex += baseGap + Math.max(extraHere, 0);

    const portEdge = coastalEdges[edgeIndex % total];
    edgeIndex += 1;

    const [v1, v2] = getEdgeVertices(portEdge);
    const portType = STANDARD_PORT_TYPES[i];
    const ratio = portType === 'generic' ? 3 : 2;

    const p1 = vertexToPixel(v1, hexSize);
    const p2 = vertexToPixel(v2, hexSize);
    const midX = (p1.x + p2.x) / 2;
    const midY = (p1.y + p2.y) / 2;

    // Push the icon out along the perpendicular bisector of the v1-v2
    // segment (not simply away from the board center) - this is what
    // guarantees the two piers stay exactly equal in length.
    const edgeDx = p2.x - p1.x;
    const edgeDy = p2.y - p1.y;
    let perpX = -edgeDy;
    let perpY = edgeDx;
    const perpLen = Math.hypot(perpX, perpY) || 1;
    perpX /= perpLen;
    perpY /= perpLen;
    if (perpX * midX + perpY * midY < 0) {
      perpX = -perpX;
      perpY = -perpY;
    }

    const pushDistance = hexSize * 0.6;

    ports.push({
      id: `port-${i}`,
      type: portType,
      ratio: ratio as 2 | 3,
      vertices: [v1, v2],
      x: midX + perpX * pushDistance,
      y: midY + perpY * pushDistance,
      rotation: 0,
    });
  }

  return ports;
}

/**
 * Generates the standard 9 ports for a base Catan board
 */
export function generateStandardPorts(hexSize: number = HEX_SIZE): PortPosition[] {
  const coastalEdges = getOrderedCoastalEdges();
  return assignPortsAlongCoast(coastalEdges, hexSize);
}

/**
 * Convert PortPosition objects to Port type for Redux store
 */
export function portPositionsToStoreFormat(positions: PortPosition[]): Port[] {
  return positions.map((pos) => ({
    id: pos.id,
    edge: { hex: { q: 0, r: 0 }, direction: 'E' as const }, // Placeholder edge
    type: pos.type,
    ratio: pos.ratio,
    vertices: pos.vertices,
    position: {
      x: pos.x,
      y: pos.y,
      rotation: pos.rotation,
    },
  }));
}

export default generateStandardPorts;

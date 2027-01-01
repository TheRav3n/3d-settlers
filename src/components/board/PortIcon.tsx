/**
 * PortIcon - Visual port indicator for the game board
 *
 * Displays port icons around the edge of the board showing:
 * - 3:1 generic ports (any resource)
 * - 2:1 specialized ports (specific resource)
 * - Pier/dock connections to adjacent vertices
 */

import React from 'react';
import type { PortType, VertexCoord } from '../../types';
import { vertexToPixel } from '../../utils/hex';

interface PortIconProps {
  /** Port type - generic or specific resource */
  type: PortType;
  /** Trade ratio (2 or 3) */
  ratio: 2 | 3;
  /** X position in SVG coordinates */
  x: number;
  /** Y position in SVG coordinates */
  y: number;
  /** Rotation angle in degrees */
  rotation?: number;
  /** Size of the port icon */
  size?: number;
  /** The two vertices this port connects to */
  vertices?: [VertexCoord, VertexCoord];
  /** Hex size for vertex positioning */
  hexSize?: number;
}

const RESOURCE_COLORS: Record<PortType, string> = {
  generic: '#4a63d8',
  brick: '#d2714f',
  lumber: '#3d8453',
  ore: '#7d8ba1',
  grain: '#dba233',
  wool: '#7fbf55',
};

/**
 * PortIcon component for displaying trade ports on the board
 */
export const PortIcon: React.FC<PortIconProps> = ({
  type,
  ratio,
  x,
  y,
  rotation = 0,
  size = 24,
  vertices,
  hexSize = 50,
}) => {
  const isGeneric = type === 'generic';
  const radius = size * 0.6;

  // Calculate vertex positions for pier connections
  const vertex1Pos = vertices ? vertexToPixel(vertices[0], hexSize) : null;
  const vertex2Pos = vertices ? vertexToPixel(vertices[1], hexSize) : null;

  const renderPier = (vertexPos: { x: number; y: number } | null, keyPrefix: string) => {
    if (!vertexPos) return null;

    const angle = Math.atan2(vertexPos.y - y, vertexPos.x - x) * (180 / Math.PI);
    const dx = vertexPos.x - x;
    const dy = vertexPos.y - y;

    return (
      <g key={keyPrefix}>
        {/* Plank bed - the walkway itself */}
        <line
          x1={x}
          y1={y}
          x2={vertexPos.x}
          y2={vertexPos.y}
          stroke="#2c1b0c"
          strokeWidth={7}
          strokeLinecap="round"
          opacity={0.35}
        />
        <line
          x1={x}
          y1={y}
          x2={vertexPos.x}
          y2={vertexPos.y}
          stroke="url(#pierRope)"
          strokeWidth={5}
          strokeLinecap="round"
          opacity={0.9}
        />
        {/* Cross planks tying the walkway together */}
        {Array.from({ length: 4 }).map((_, i) => {
          const t = (i + 1) / 5;
          const px = x + dx * t;
          const py = y + dy * t;
          const plankLength = 9;
          return (
            <line
              key={`${keyPrefix}-plank-${i}`}
              x1={px - plankLength / 2}
              y1={py}
              x2={px + plankLength / 2}
              y2={py}
              stroke="#3c2512"
              strokeWidth={2.5}
              strokeLinecap="round"
              transform={`rotate(${angle + 90}, ${px}, ${py})`}
              opacity={0.75}
            />
          );
        })}
      </g>
    );
  };

  return (
    <g style={{ cursor: 'default' }}>
      {/* Pier connections to vertices */}
      {renderPier(vertex1Pos, 'pier1')}
      {renderPier(vertex2Pos, 'pier2')}

      <g transform={`translate(${x}, ${y})`}>
        <circle r={radius} fill={RESOURCE_COLORS[type]} stroke="#fffaf0" strokeWidth={2} />
        {!isGeneric && (
          <image
            href={`/assets/cards/card_${type}.svg`}
            x={-radius * 0.5}
            y={-radius * 0.85}
            width={radius}
            height={radius * 1.1}
          />
        )}
        <text
          y={isGeneric ? radius * 0.25 : radius * 0.72}
          textAnchor="middle"
          fontSize={radius * (isGeneric ? 0.75 : 0.5)}
          fontWeight={800}
          fontFamily="var(--font-display)"
          fill="#fff"
        >
          {ratio}:1
        </text>

        {/* Tooltip */}
        <title>
          {isGeneric
            ? `Generic Port - Trade any ${ratio} of the same resource for 1 of any other`
            : `${type.charAt(0).toUpperCase() + type.slice(1)} Port - Trade ${ratio} ${type} for 1 of any resource`}
        </title>
      </g>
    </g>
  );
};

export default PortIcon;

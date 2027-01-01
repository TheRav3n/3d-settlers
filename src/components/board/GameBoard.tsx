/**
 * GameBoard - the board on the game page.
 *
 * Shows the 3D island, or the flat SVG board on machines without WebGL.
 */

import { Component, lazy, Suspense, useMemo, type ReactNode } from 'react';
import type { Board3DProps } from '@/components/board3d/Board3D';
import HexGrid from './HexGrid';
import styles from './board.module.css';

const Board3D = lazy(() => import('@/components/board3d/Board3D'));

export type GameBoardProps = Board3DProps;

let webgl: boolean | null = null;
function hasWebGL(): boolean {
  if (webgl === null) {
    try {
      const context = document.createElement('canvas').getContext('webgl2');
      webgl = !!context;
      context?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      webgl = false;
    }
  }
  return webgl;
}

/** Falls back to the flat board if the 3D one can't start. */
class Fallback extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    console.error('3D board failed, showing the flat board', error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function FlatBoard(props: GameBoardProps) {
  const { validSettlements, validCities, playerColors } = props;
  const buildings = useMemo(
    () => props.buildings.map((b) => ({ ...b, playerColor: playerColors[b.playerId] })),
    [props.buildings, playerColors]
  );
  const roads = useMemo(
    () => props.roads.map((r) => ({ ...r, playerColor: playerColors[r.playerId] })),
    [props.roads, playerColors]
  );
  return (
    <div className={styles.gameBoardContainer}>
      <HexGrid
        tiles={props.tiles}
        buildings={buildings}
        roads={roads}
        ports={props.ports}
        robberLocation={props.robberLocation ?? { q: 0, r: 0 }}
        validVertices={validCities.length ? validCities : validSettlements}
        validEdges={props.validRoads}
        validHexes={props.validRobberHexes}
        onVertexClick={(v) => {
          if (validCities.length) props.onCity(v);
          else if (validSettlements.length) props.onSettlement(v);
        }}
        onEdgeClick={(e) => props.validRoads.length > 0 && props.onRoad(e)}
        onHexClick={(h) => props.validRobberHexes.length > 0 && props.onRobber(h)}
        currentPlayerColor={props.currentPlayerColor}
      />
    </div>
  );
}

export function GameBoard(props: GameBoardProps) {
  const flat = <FlatBoard {...props} />;
  if (!hasWebGL()) return flat;
  return (
    <Fallback fallback={flat}>
      <Suspense fallback={null}>
        <Board3D {...props} />
      </Suspense>
    </Fallback>
  );
}

export default GameBoard;

import { describe, expect, it } from 'vitest';
import {
  edgeKey, edgeToPixel, getEdgeVertices, getVertexEdges, vertexKey, vertexToPixel,
  type VertexCoord,
} from '@/utils/hex';
import { getAdjacentVertices } from '@/utils/vertex';
import {
  landEdges, landVertices, longestRoadLength, neighborVertices, validRobberHexes, validRoads,
  validSettlements, validSetupRoads, validSetupSettlements,
} from '@/utils/placement';
import {
  coastline, createPorts, createTiles, customBoardProblem, deckSize, drawDevCard, hideTiles, initialBank,
  revealTiles,
} from '@/utils/boardSetup';

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const N: VertexCoord = { hex: { q: 0, r: 0 }, direction: 'N' };
const S: VertexCoord = { hex: { q: 0, r: 0 }, direction: 'S' };
const building = (vertex: VertexCoord, playerId = 'a', type = 'settlement') =>
  ({ id: vertexKey(vertex), type, playerId, playerColor: 'red', vertex }) as any;
const road = (edge: any, playerId = 'a') =>
  ({ id: edgeKey(edge), type: 'road', playerId, playerColor: 'red', edge }) as any;

describe('geometry', () => {
  it.each([N, S])('every edge from a corner touches that corner (%o)', (v) => {
    const edges = getVertexEdges(v);
    expect(new Set(edges.map(edgeKey)).size).toBe(3);
    for (const e of edges) {
      expect(dist(edgeToPixel(e, 1), vertexToPixel(v, 1))).toBeCloseTo(0.5);
      expect(getEdgeVertices(e).map(vertexKey)).toContain(vertexKey(v));
    }
  });

  it.each([N, S])('adjacent corners are exactly one edge away (%o)', (v) => {
    for (const list of [getAdjacentVertices(v), neighborVertices(v)]) {
      expect(new Set(list.map(vertexKey)).size).toBe(3);
      for (const n of list) expect(dist(vertexToPixel(n, 1), vertexToPixel(v, 1))).toBeCloseTo(1);
    }
  });
});

describe('boards', () => {
  it.each([
    ['duel', 2, 14, 8, 19, 25],
    ['duel', 3, 19, 10, 19, 25],
    ['random', 4, 19, 10, 19, 25],
    ['random', 5, 30, 12, 24, 34],
    ['random', 6, 30, 12, 24, 34],
    ['expansion', 3, 30, 12, 24, 34],
  ])('%s map with %i players', (map, players, tileCount, portCount, bank, deck) => {
    for (let i = 0; i < 25; i++) {
      const tiles = createTiles(map, players);
      expect(new Set(tiles.map((t) => t.id)).size).toBe(tileCount);
      expect(tiles.filter((t) => t.hasRobber)).toHaveLength(1);
      expect(tiles.every((t) => (t.terrain === 'desert') === (t.number === undefined))).toBe(true);
      const hot = tiles.filter((t) => t.number === 6 || t.number === 8);
      for (const a of hot) for (const b of hot) {
        if (a === b) continue;
        const dq = a.coord.q - b.coord.q, dr = a.coord.r - b.coord.r;
        expect(Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr))).toBeGreaterThan(1);
      }
      const ports = createPorts(tiles);
      expect(ports).toHaveLength(portCount);
      const land = landVertices(tiles);
      const used = ports.flatMap((p) => p.vertices!.map(vertexKey));
      expect(new Set(used).size).toBe(portCount * 2);
      expect(used.every((k) => land.has(k))).toBe(true);
      // Every 2:1 harbour has a 3:1 on both sides
      ports.forEach((p, k) => expect(p.ratio === 2).toBe(ports[(k + 1) % ports.length].ratio === 3));
      expect(new Set(ports.filter((p) => p.ratio === 2).map((p) => p.type)).size).toBe(Math.min(5, portCount / 2));
      expect(initialBank(tiles.length).ore).toBe(bank);
      expect(deckSize(tiles.length)).toBe(deck);
    }
  });

  it('the large board is a symmetric 3-4-5-6-5-4-3', () => {
    const rows = new Map<number, number>();
    for (const t of createTiles('expansion', 6)) rows.set(t.coord.r, (rows.get(t.coord.r) ?? 0) + 1);
    expect([...rows.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1])).toEqual([3, 4, 5, 6, 5, 4, 3]);
  });

  it.each([['duel', 2], ['random', 4], ['expansion', 6]])('a hidden %s map is dealt when it is revealed', (map, players) => {
    const dealt = createTiles(map, players);
    const hidden = hideTiles(dealt);
    expect(hidden.every((t) => t.terrain === 'fog' && t.number === undefined && !t.hasRobber)).toBe(true);
    const tiles = revealTiles(hidden);
    expect(tiles.map((t) => t.id)).toEqual(dealt.map((t) => t.id));
    const count = (list: typeof tiles) => list.map((t) => t.terrain).sort();
    expect(count(tiles)).toEqual(count(dealt));
    expect(tiles.map((t) => t.number ?? 0).sort()).toEqual(dealt.map((t) => t.number ?? 0).sort());
    expect(tiles.filter((t) => t.hasRobber)).toHaveLength(1);
  });

  it('a hidden custom map keeps its tiles, shuffled', () => {
    const custom = createTiles('random', 4).map((t, i) => ({ ...t.coord, t: i ? 'hills' as const : 'forest' as const, n: i ? 4 : 9 }));
    const tiles = revealTiles(hideTiles(createTiles('custom', 4, custom)), custom);
    expect(tiles.filter((t) => t.terrain === 'forest' && t.number === 9)).toHaveLength(1);
    expect(tiles.filter((t) => t.terrain === 'hills' && t.number === 4)).toHaveLength(18);
  });

  it('coastline is one connected loop', () => {
    const coast = coastline(createTiles('random', 4).map((t) => t.coord));
    expect(coast).toHaveLength(30);
    coast.forEach((e, i) => {
      const next = getEdgeVertices(coast[(i + 1) % coast.length]).map(vertexKey);
      expect(getEdgeVertices(e).map(vertexKey).some((k) => next.includes(k))).toBe(true);
    });
  });

  it('custom maps keep the chosen tiles and numbers', () => {
    const custom = createTiles('random', 4).map((t) => ({ ...t.coord, t: 'forest' as const, n: 5 }));
    const tiles = createTiles('custom', 4, custom);
    expect(tiles.every((t) => t.terrain === 'forest' && t.number === 5)).toBe(true);
    expect(tiles.filter((t) => t.hasRobber)).toHaveLength(1);
    expect(customBoardProblem(custom.slice(0, 5), 4)).toMatch(/at least/);
    expect(customBoardProblem([...custom.slice(0, 18), { q: 0, r: 3, t: 'forest' }].filter((t) => t.r !== 2), 4)).toBeTruthy();
  });

  it('the deck runs out exactly and never exceeds its composition', () => {
    const dealt: any[] = [];
    for (let card = drawDevCard(19, dealt); card; card = drawDevCard(19, dealt)) dealt.push(card);
    expect(dealt).toHaveLength(25);
    expect(dealt.filter((c) => c === 'knight')).toHaveLength(14);
  });
});

describe('placement', () => {
  const tiles = createTiles('random', 4);
  const board = (buildings: any[] = [], roads: any[] = []) => ({ tiles, buildings, roads });

  it('offers all 54 corners, minus neighbours of a building', () => {
    expect(validSetupSettlements(board())).toHaveLength(54);
    expect(validSetupSettlements(board([building(N)]))).toHaveLength(50);
  });

  it('only highlights roads that touch the settlement', () => {
    for (const list of [validSetupRoads(board([building(N)]), N), validRoads(board([building(N)]), 'a')]) {
      expect(list).toHaveLength(3);
      for (const e of list) expect(getEdgeVertices(e).map(vertexKey)).toContain(vertexKey(N));
    }
  });

  it('never offers roads at sea', () => {
    const land = landEdges(tiles);
    for (const v of validSetupSettlements(board())) {
      for (const e of validSetupRoads(board(), v)) expect(land.has(edgeKey(e))).toBe(true);
    }
  });

  it('roads cannot continue through an opponent', () => {
    const first = getVertexEdges(N)[0];
    const end = getEdgeVertices(first).find((v) => vertexKey(v) !== vertexKey(N))!;
    const open = validRoads(board([building(N)], [road(first)]), 'a');
    const shut = validRoads(board([building(N), building(end, 'b')], [road(first)]), 'a');
    expect(open).toHaveLength(4);
    expect(shut).toHaveLength(2);
  });

  it('settlements need a road and two edges of distance', () => {
    const first = getVertexEdges(N)[0];
    const end = getEdgeVertices(first).find((v) => vertexKey(v) !== vertexKey(N))!;
    const second = getVertexEdges(end).find((e) => edgeKey(e) !== edgeKey(first))!;
    expect(validSettlements(board([building(N)], [road(first)]), 'a')).toHaveLength(0);
    expect(validSettlements(board([building(N)], [road(first), road(second)]), 'a')).toHaveLength(1);
  });

  it('measures longest road around loops and past opponents', () => {
    const ring = [...landEdges([tiles.find((t) => t.id === '0,0')!]).values()];
    expect(longestRoadLength({ roads: ring.map((e) => road(e)), buildings: [] }, 'a')).toBe(6);
    const loose = getVertexEdges(N).find((e) => !ring.some((r) => edgeKey(r) === edgeKey(e)))!;
    const all = [...ring, loose].map((e) => road(e));
    expect(longestRoadLength({ roads: all, buildings: [] }, 'a')).toBe(7);
    expect(longestRoadLength({ roads: all, buildings: [building(N, 'b')] }, 'a')).toBe(6);
  });

  it('friendly robber protects weak players only when the rule is on', () => {
    const players = [{ id: 'a', victoryPoints: 5 }, { id: 'b', victoryPoints: 2 }] as any;
    const b = board([building(N, 'b')]);
    const robber = { q: 2, r: 0 };
    expect(validRobberHexes(b, players, robber, 'a', false)).toHaveLength(18);
    expect(validRobberHexes(b, players, robber, 'a', true)).toHaveLength(15);
  });
});

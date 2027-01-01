/**
 * All the models in the world, built from simple shapes in code.
 *
 * Every model is merged into one mesh with colours per vertex, so a full
 * island costs about one draw call per tile.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { COLOR_CONFIG, METALS, type PlayerColor, type TerrainType } from '@/types/common';
import { GROUND_LEVEL, PIECE_LEVEL, seeded } from './layout';

type V3 = [number, number, number];
/** One colour, or a colour per face from where its middle is on the model. */
type Paint = string | ((x: number, y: number, z: number) => string);

/** The player colours that are metal, with the colour of the metal itself */
const metals = new Map(
  Object.entries(METALS).map(([name, [, body]]) => [COLOR_CONFIG[name as PlayerColor].hex, body])
);
export const isMetal = (color: string) => metals.has(color);
/** Every shade of those that is used in a model, so the faces can be told from wood and stone */
const shiny = new Set(metals.values());

class Builder {
  private parts: THREE.BufferGeometry[] = [];

  add(
    geometry: THREE.BufferGeometry,
    paint: Paint,
    at: V3 = [0, 0, 0],
    { rotate = [0, 0, 0], scale = [1, 1, 1], sway = 0 }: { rotate?: V3; scale?: V3; sway?: number } = {}
  ): this {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    flat.deleteAttribute('uv');
    const raw = flat.attributes.position;
    const c = new THREE.Color();
    const colors = new Float32Array(raw.count * 3);
    const shine = new Float32Array(raw.count).fill(typeof paint === 'string' && shiny.has(paint) ? 1 : 0);
    for (let i = 0; i < raw.count; i += 3) {
      const middle = (axis: number) =>
        (raw.array[i * 3 + axis] + raw.array[i * 3 + 3 + axis] + raw.array[i * 3 + 6 + axis]) / 3;
      c.set(typeof paint === 'string' ? paint : paint(middle(0), middle(1), middle(2)));
      for (let k = 0; k < 3; k++) c.toArray(colors, (i + k) * 3);
    }
    flat.applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(...at),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotate)),
        new THREE.Vector3(...scale)
      )
    );
    const count = flat.attributes.position.count;
    const sways = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      sways[i] = sway * Math.max(0, flat.attributes.position.getY(i));
    }
    flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    flat.setAttribute('shine', new THREE.BufferAttribute(shine, 1));
    flat.setAttribute('sway', new THREE.BufferAttribute(sways, 1));
    this.parts.push(flat);
    return this;
  }

  build(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts)!;
    this.parts.forEach((p) => p.dispose());
    merged.computeVertexNormals();
    return merged;
  }
}

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cone = (r: number, h: number, sides = 6) => new THREE.ConeGeometry(r, h, sides);
const drum = (top: number, bottom: number, h: number, sides = 6) =>
  new THREE.CylinderGeometry(top, bottom, h, sides);
const blob = (r: number, detail = 1) => new THREE.IcosahedronGeometry(r, detail);

/** A pitched roof along the z axis. */
function roof(w: number, h: number, d: number): THREE.BufferGeometry {
  const shape = new THREE.Shape([
    new THREE.Vector2(-w / 2, 0),
    new THREE.Vector2(w / 2, 0),
    new THREE.Vector2(0, h),
  ]);
  return new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false }).translate(0, 0, -d / 2);
}

/** Top, sunlit rim and side of each terrain. The start page logo uses the same. */
const GROUND: Record<string, [string, string, string]> = {
  forest: ['#4a9a62', '#63b077', '#2c6b45'],
  pasture: ['#8fc765', '#a9da80', '#639c42'],
  fields: ['#e9b949', '#f6cf6c', '#c08d2c'],
  hills: ['#c9734c', '#dc8d66', '#99502f'],
  mountains: ['#8792a5', '#a3adbd', '#5d687c'],
  desert: ['#dfb977', '#f3e2b6', '#b58d4d'],
  fog: ['#b9c9d9', '#d5e1ec', '#8ea3b8'],
  water: ['#4fc4cf', '#7edbe0', '#3aaab6'],
};

/**
 * The paths between the tiles are the same pale sand everywhere, so roads and
 * buildings never stand on a colour like their own.
 */
const PATH = '#efe0b9';
const PATH_SIDE = '#cdb27c';

/** Moves the corners of a cone, in rings (0 = foot) and spokes. */
function sculpt(
  radius: number, height: number, spokes: number, rings: number,
  move: (ring: number, spoke: number) => { r: number; y: number }
): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(radius, height, spokes, rings, true);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const ring = Math.round((p.getY(i) / height + 0.5) * rings);
    if (ring === rings) continue;
    const turn = Math.atan2(p.getX(i), p.getZ(i)) / (Math.PI * 2);
    const { r, y } = move(ring, (Math.round(turn * spokes) + spokes) % spokes);
    p.setXYZ(i, p.getX(i) * r, p.getY(i) + y * height, p.getZ(i) * r);
  }
  return g.toNonIndexed();
}

/** A spruce with drooping layers of branches. */
function pine(b: Builder, [x, y, z]: V3, h: number, random: () => number) {
  const sway = 0.05;
  const greens = random() < 0.5 ? ['#1f5a3b', '#286b47', '#2f7a50', '#418e61'] : ['#235f42', '#2c7350', '#38855c', '#4c9a6c'];
  b.add(drum(h * 0.04, h * 0.065, h * 0.3, 5), '#5b4030', [x, y + h * 0.12, z]);
  const turn = random() * 3;
  greens.forEach((green, i) => {
    const size = 1 - i * 0.2;
    const tier = sculpt(h * 0.31 * size, h * 0.42 * (1 - i * 0.08), 12, 1, (_, spoke) =>
      spoke % 2 ? { r: 0.74, y: 0.13 } : { r: 0.94 + (spoke % 3) * 0.05, y: 0 }
    );
    b.add(tier, green, [x, y + h * (0.36 + i * 0.19), z], { rotate: [0, turn + i * 0.5, 0], sway });
  });
}

/** A craggy peak with snow that runs down its gullies. */
function peak(b: Builder, [x, y, z]: V3, r: number, h: number, random: () => number) {
  const spokes = 10;
  const rough = Array.from({ length: spokes * 5 }, () => random());
  const shape = sculpt(r, h, spokes, 5, (ring, spoke) => {
    const noise = rough[ring * spokes + spoke];
    return {
      r: (spoke % 2 ? 0.7 : 1.08) * (0.86 + noise * 0.28) * (1 - ring * 0.045),
      y: ring ? (noise - 0.5) * 0.09 : 0,
    };
  });
  const rock = ['#8a96aa', '#7b879b', '#96a2b4'];
  b.add(shape, (px, py, pz) => {
    const spoke = Math.floor((Math.atan2(px, pz) / (Math.PI * 2) + 1) * spokes) % spokes;
    const line = h > 0.45 ? 0.1 + (Math.floor(spoke / 2) % 2 ? 0.14 : 0) : 9;
    return py / h > line ? '#fbfdff' : rock[spoke % 3];
  }, [x, y + h / 2 - 0.02, z], { rotate: [0, random() * 3, 0] });
}

/** Spots around the edge of a tile, leaving the middle free for its number. */
function ring(random: () => number, count: number, from: number, to: number): V3[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = ((i + random() * 0.7) / count) * Math.PI * 2;
    const r = from + random() * (to - from);
    return [Math.sin(angle) * r, 0, Math.cos(angle) * r];
  });
}

export function tileGeometry(terrain: TerrainType, id: string): THREE.BufferGeometry {
  const random = seeded(id + terrain);
  const between = (a: number, b: number) => a + random() * (b - a);
  const [top, , side] = GROUND[terrain] ?? GROUND.desert;
  const b = new Builder();

  // Thick slab of sand that meets its neighbours, and the raised ground on it
  b.add(drum(1, 1.01, 0.52), PATH_SIDE, [0, -0.265, 0]);
  b.add(drum(1, 1, 0.01), PATH, [0, -0.005, 0]);
  b.add(drum(0.81, 0.84, 0.1), side, [0, 0.045, 0]);
  b.add(drum(0.785, 0.81, 0.02), top, [0, GROUND_LEVEL - 0.01, 0]);
  const y = GROUND_LEVEL;

  switch (terrain) {
    case 'forest':
      for (const [x, , z] of [...ring(random, 10, 0.54, 0.7), ...ring(random, 4, 0.42, 0.48)]) {
        // The tall ones stand at the back, so they don't hide the number
        pine(b, [x, y, z], z < 0 ? between(0.46, 0.7) : between(0.3, 0.42), random);
      }
      break;

    case 'pasture':
      for (const [x, , z] of ring(random, 4, 0.42, 0.55)) {
        b.add(blob(0.22, 2), '#9dd274', [x, y - 0.05, z], {
          scale: [between(1, 1.3), between(0.55, 0.9), 1],
        });
      }
      pine(b, [-0.55, y, -0.32], 0.42, random);
      pine(b, [0.52, y, -0.4], 0.32, random);
      // A bit of fence
      for (let i = 0; i < 4; i++) {
        b.add(box(0.025, 0.11, 0.025), '#fff4dc', [-0.27 + i * 0.18, y + 0.05, 0.67]);
      }
      b.add(box(0.56, 0.02, 0.015), '#fff4dc', [0, y + 0.075, 0.67]);
      b.add(box(0.56, 0.02, 0.015), '#fff4dc', [0, y + 0.035, 0.67]);
      break;

    case 'fields':
      for (let row = -4; row <= 4; row++) {
        const z = row * 0.145;
        const half = 0.65 - Math.max(0, Math.abs(z) - 0.38) * 1.6;
        for (let x = -half; x <= half; x += 0.115) {
          if (Math.hypot(x, z) < 0.37 || (x > 0.2 && z < -0.3)) continue;
          const h = between(0.13, 0.19);
          const sway = 0.12;
          const lean: V3 = [between(-0.12, 0.12), 0, between(-0.12, 0.12)];
          b.add(drum(0.009, 0.012, h, 3), '#b98a30', [x, y + h / 2, z], { sway, rotate: lean });
          b.add(drum(0.02, 0.032, 0.1, 5), random() < 0.5 ? '#fbe08f' : '#f6cf6c', [x, y + h + 0.02, z], { sway, rotate: lean });
        }
      }
      // Mill tower; its sails are a separate, turning model
      b.add(drum(0.085, 0.125, 0.34, 8), '#fff1da', [0.4, y + 0.17, -0.45]);
      b.add(cone(0.115, 0.14, 8), '#c8553d', [0.4, y + 0.41, -0.45]);
      break;

    case 'hills': {
      for (const [x, , z] of ring(random, 5, 0.48, 0.6)) {
        const r = between(0.16, 0.24);
        b.add(drum(r * 0.8, r, 0.12, 7), '#b9623d', [x, y + 0.05, z]);
        b.add(drum(r * 0.5, r * 0.72, 0.12, 7), '#d5835a', [x, y + 0.16, z]);
        if (r > 0.2) b.add(drum(r * 0.25, r * 0.42, 0.1, 7), '#e8a27c', [x, y + 0.26, z]);
      }
      for (let i = 0; i < 6; i++) {
        b.add(box(0.09, 0.045, 0.05), i % 2 ? '#a8452b' : '#bf5535', [
          -0.1 + (i % 3) * 0.1, y + 0.03 + Math.floor(i / 3) * 0.047, 0.5,
        ]);
      }
      break;
    }

    case 'mountains': {
      const peaks = ring(random, 6, 0.45, 0.56);
      peaks.forEach(([x, , z], i) => {
        // The tall ones stand at the back, so they don't hide the number
        const h = z < -0.1 ? between(0.72, 1) : between(0.2, 0.34);
        peak(b, [x, y, z], 0.18 + h * 0.18, i % 2 ? h : h * 0.86, random);
      });
      for (const [x, , z] of ring(random, 5, 0.6, 0.7)) {
        b.add(blob(between(0.035, 0.065), 0), random() < 0.5 ? '#9ba6b7' : '#5d687c', [x, y + 0.03, z]);
      }
      break;
    }

    case 'fog':
      // Banks of mist that drift a little
      for (const [x, , z] of ring(random, 7, 0.46, 0.58)) {
        b.add(blob(between(0.17, 0.25), 2), random() < 0.5 ? '#f4f8fc' : '#dfe8f1', [x, y + 0.04, z], {
          scale: [1.25, 0.62, 1], sway: 0.03,
        });
      }
      break;

    case 'desert':
      for (const [x, , z] of ring(random, 5, 0.3, 0.55)) {
        b.add(blob(0.24, 2), '#ebcb8f', [x, y - 0.06, z], { scale: [1.3, between(0.4, 0.7), 0.8] });
      }
      // Weathered stone arch
      b.add(drum(0.06, 0.09, 0.36, 5), '#c98d5e', [-0.42, y + 0.15, -0.38]);
      b.add(drum(0.06, 0.09, 0.36, 5), '#c98d5e', [-0.12, y + 0.15, -0.5]);
      b.add(box(0.5, 0.1, 0.14), '#dba473', [-0.27, y + 0.36, -0.44], { rotate: [0, 0.38, 0.05] });
      break;
  }
  return b.build();
}

export const millSails = () => {
  const b = new Builder();
  b.add(blob(0.028, 0), '#7a4f32');
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    b.add(box(0.05, 0.24, 0.012), '#fffaf0', [-Math.sin(a) * 0.14, Math.cos(a) * 0.14, 0], {
      rotate: [0, 0, a],
    });
  }
  return b.build();
};

export const sheep = () => {
  const b = new Builder();
  b.add(blob(0.07), '#fffdf6', [0, 0.09, 0], { scale: [1.25, 1, 1] });
  b.add(blob(0.04, 0), '#4b4453', [0.095, 0.11, 0]);
  for (const x of [-0.04, 0.04]) {
    for (const z of [-0.03, 0.03]) b.add(box(0.016, 0.05, 0.016), '#4b4453', [x, 0.025, z]);
  }
  return b.build();
};

const shade = (hex: string, amount: number) => {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  const shaded = `#${c.setHSL(hsl.h, hsl.s, THREE.MathUtils.clamp(hsl.l + amount, 0, 1)).getHexString()}`;
  if (shiny.has(hex)) shiny.add(shaded);
  return shaded;
};

/** An edge that stands out from the piece itself and from the sand. */
const outline = (hex: string) => {
  const { r, g, b } = new THREE.Color(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.03 ? '#fffaf0' : '#33241c';
};

/** Masonry from the path up to where a piece stands. */
const STONE = '#a3937b';

const PLASTER = '#f4e7cf';
const TIMBER = '#5f3d28';

/** A timber-framed house with a tiled roof. Its front looks along +z. */
function house(b: Builder, [x, y, z]: V3, w: number, h: number, d: number, color: string) {
  const stone = 0.035;
  const beam = 0.016;
  const top = y + stone + h;
  const front = z + d / 2;
  const side = x + w / 2;
  b.add(box(w + 0.02, stone, d + 0.02), '#8c8478', [x, y + stone / 2, z]);
  b.add(box(w, h, d), PLASTER, [x, y + stone + h / 2, z]);

  // Gables, then a roof that hangs over them
  const rise = w * 0.72;
  b.add(roof(w, rise, d), PLASTER, [x, top, z]);
  const slope = Math.atan2(rise, w / 2);
  const length = Math.hypot(rise, w / 2) + 0.05;
  const deep = d + 0.07;
  for (const s of [-1, 1]) {
    // From the ridge (0) down to the eaves (1)
    const at = (t: number, lift: number): V3 => [
      x + s * (Math.cos(slope) * length * t + Math.sin(slope) * lift),
      top + rise + 0.012 - Math.sin(slope) * length * t + Math.cos(slope) * lift,
      z,
    ];
    const rotate: V3 = [0, 0, -s * slope];
    b.add(box(length, 0.024, deep), color, at(0.5, 0), { rotate });
    b.add(box(length + 0.022, 0.014, deep + 0.034), outline(color), at(0.52, -0.017), { rotate });
    for (const t of [0.3, 0.55, 0.8]) {
      b.add(box(0.009, 0.01, deep), shade(color, -0.12), at(t, 0.014), { rotate });
    }
    b.add(box(length, 0.03, 0.012), shade(color, -0.16), [at(0.5, 0)[0], at(0.5, 0)[1], z + deep / 2], { rotate });
  }
  b.add(box(0.03, 0.022, deep + 0.01), shade(color, 0.1), [x, top + rise + 0.022, z]);

  // Frame
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.add(box(beam, h, beam), TIMBER, [x + (sx * w) / 2, y + stone + h / 2, z + (sz * d) / 2]);
    }
    b.add(box(beam, beam, d), TIMBER, [x + (sx * w) / 2, top, z]);
    b.add(box(beam, h, beam), TIMBER, [x + (sx * w) / 2, y + stone + h / 2, z]);
  }
  b.add(box(w, beam, beam), TIMBER, [x, top, front]);
  b.add(box(beam, rise * 0.8, beam), TIMBER, [x, top + rise * 0.4, front]);

  // Door, and windows with light in them
  b.add(box(w * 0.26, h * 0.68, 0.012), '#54341f', [x - w * 0.2, y + stone + h * 0.34, front + 0.004]);
  const windows: [V3, V3][] = [[[x + w * 0.22, y + stone + h * 0.58, front + 0.004], [w * 0.2, h * 0.32, 0.014]]];
  for (const o of [-0.25, 0.25]) {
    windows.push([[side + 0.002, y + stone + h * 0.55, z + o * d], [0.014, h * 0.36, d * 0.2]]);
  }
  for (const [at, [a, c, e]] of windows) {
    b.add(box(a, c, e), TIMBER, at);
    const thin = e < a;
    b.add(box(thin ? a - 0.014 : a + 0.006, c - 0.014, thin ? e + 0.006 : e - 0.014), '#ffd98a', at);
  }
}

/** A timber-framed cottage. */
export const settlement = (player: string) => {
  const color = metals.get(player) ?? player;
  const b = new Builder();
  b.add(drum(0.21, 0.225, PIECE_LEVEL, 8), STONE, [0, -PIECE_LEVEL / 2, 0]);
  b.add(drum(0.2, 0.21, 0.034, 8), color, [0, 0.017, 0]);
  b.add(drum(0.23, 0.235, 0.02, 8), outline(color), [0, 0.01, 0]);
  b.add(box(0.05, 0.17, 0.05), '#a4735a', [0.055, 0.31, -0.06]);
  b.add(box(0.062, 0.018, 0.062), '#c49a80', [0.055, 0.4, -0.06]);
  house(b, [0, 0.03, 0], 0.21, 0.125, 0.25, color);
  return b.build().scale(1.2, 1.2, 1.2);
};

/** A small town: two houses around a stone tower with a flag. */
export const city = (player: string) => {
  const color = metals.get(player) ?? player;
  const b = new Builder();
  const dark = shade(color, -0.1);
  b.add(drum(0.3, 0.315, PIECE_LEVEL, 8), STONE, [0, -PIECE_LEVEL / 2, 0]);
  b.add(drum(0.285, 0.29, 0.054, 8), color, [0, 0.027, 0]);
  b.add(drum(0.315, 0.32, 0.03, 8), outline(color), [0, 0.015, 0]);
  house(b, [0.1, 0.05, 0], 0.21, 0.18, 0.27, color);
  house(b, [-0.13, 0.05, 0.13], 0.15, 0.1, 0.16, color);
  b.add(drum(0.08, 0.1, 0.4, 8), '#b3aa9b', [-0.13, 0.25, -0.09]);
  b.add(drum(0.105, 0.09, 0.045, 8), '#8c8478', [-0.13, 0.46, -0.09]);
  b.add(box(0.03, 0.06, 0.02), '#ffd98a', [-0.13, 0.36, -0.003]);
  b.add(cone(0.12, 0.2, 8), color, [-0.13, 0.58, -0.09]);
  b.add(box(0.012, 0.14, 0.012), TIMBER, [-0.13, 0.73, -0.09]);
  b.add(box(0.09, 0.05, 0.01), dark, [-0.08, 0.77, -0.09]);
  return b.build().scale(1.12, 1.12, 1.12);
};

export const ROAD_PLANKS = 7;

/** One length of road with its plank. A road lies along the x axis. */
const plank = (b: Builder, player: string, i: number) => {
  const color = metals.get(player) ?? player;
  const x = (i - (ROAD_PLANKS - 1) / 2) * 0.092;
  const end = i === 0 ? -1 : i === ROAD_PLANKS - 1 ? 1 : 0;
  b.add(box(0.093 + Math.abs(end) * 0.022, 0.03, 0.2), outline(color), [x + end * 0.011, 0.015, 0]);
  b.add(box(0.093, PIECE_LEVEL, 0.17), STONE, [x, -PIECE_LEVEL / 2, 0]);
  b.add(box(0.093, 0.055, 0.155), color, [x, 0.03, 0]);
  b.add(box(0.045, 0.02, 0.1), shade(color, 0.1), [x, 0.06, 0]);
};

export const roadPlank = (color: string, i: number) => {
  const b = new Builder();
  plank(b, color, i);
  return b.build();
};

export const road = (color: string) => {
  const b = new Builder();
  for (let i = 0; i < ROAD_PLANKS; i++) plank(b, color, i);
  return b.build();
};

/** Wooden scaffolding that stands around a house while it is built. */
export const scaffold = () => {
  const b = new Builder();
  const wood = '#c48f58';
  const r = 0.24;
  for (const x of [-r, r]) {
    for (const z of [-r, r]) b.add(box(0.024, 0.52, 0.024), wood, [x, 0.26, z]);
    for (const y of [0.18, 0.38]) b.add(box(0.02, 0.02, r * 2 + 0.06), '#a87446', [x, y, 0]);
    b.add(box(0.018, 0.018, 0.52), '#d9a873', [x, 0.28, 0], { rotate: [0.42, 0, 0] });
  }
  for (const z of [-r, r]) {
    for (const y of [0.18, 0.38]) b.add(box(r * 2 + 0.06, 0.02, 0.02), '#a87446', [0, y, z]);
  }
  b.add(box(r * 2, 0.018, 0.09), '#d9a873', [0, 0.38, r + 0.03]);
  return b.build();
};

/** Swings around the end of its handle. */
export const hammer = () => {
  const b = new Builder();
  b.add(box(0.03, 0.34, 0.03), '#a87446', [0, 0.17, 0]);
  b.add(box(0.18, 0.09, 0.09), '#5d687c', [0, 0.35, 0]);
  return b.build();
};

/** The robber: a hooded figure with a lantern. */
export const robber = () => {
  const b = new Builder();
  b.add(drum(0.09, 0.2, 0.34, 9), '#3b3350', [0, 0.17, 0]);
  b.add(drum(0.13, 0.17, 0.07, 9), '#7b4bb3', [0, 0.32, 0]);
  b.add(blob(0.11), '#2b2540', [0, 0.43, 0]);
  b.add(cone(0.12, 0.2, 9), '#3b3350', [0, 0.54, -0.02], { rotate: [-0.25, 0, 0] });
  b.add(blob(0.02, 0), '#ffe27a', [-0.04, 0.44, 0.1]);
  b.add(blob(0.02, 0), '#ffe27a', [0.04, 0.44, 0.1]);
  b.add(box(0.015, 0.34, 0.015), '#8a6240', [0.2, 0.24, 0.06]);
  b.add(blob(0.05, 0), '#ffc94d', [0.2, 0.44, 0.06]);
  return b.build();
};

/** A pier pointing out to sea (+x) with a small boat beside it. */
export const pier = (sail: string) => {
  const b = new Builder();
  const wood = '#b98352';
  b.add(box(0.62, 0.035, 0.15), wood, [0.31, -0.08, 0]);
  for (const x of [0.14, 0.56]) {
    for (const z of [-0.08, 0.08]) b.add(drum(0.02, 0.02, 0.3, 5), '#8a5d38', [x, -0.18, z]);
  }
  b.add(drum(0.13, 0.07, 0.1, 6), '#93613b', [0.6, -0.29, 0.3], { scale: [1.7, 1, 0.8] });
  b.add(box(0.02, 0.38, 0.02), '#8a5d38', [0.6, -0.08, 0.3]);
  b.add(roof(0.26, 0.3, 0.015), sail, [0.68, -0.17, 0.3]);
  return b.build();
};

/** Moored float where the dice land. */
export const diceRaft = () => {
  const b = new Builder();
  b.add(drum(1.02, 1.06, 0.12, 10), '#a87446', [0, -0.06, 0]);
  b.add(drum(0.92, 0.92, 0.02, 10), '#2f6f73', [0, 0.01, 0]);
  for (let i = 0; i < 10; i++) {
    const a = ((i + 0.5) / 10) * Math.PI * 2;
    b.add(drum(0.035, 0.045, 0.14, 6), '#f0dcb0', [Math.sin(a) * 0.97, 0.05, Math.cos(a) * 0.97]);
  }
  return b.build();
};

/** Which way each number faces on a die that hasn't been turned. */
export const DIE_FACES: Record<number, V3> = {
  1: [0, 1, 0],
  6: [0, -1, 0],
  2: [0, 0, 1],
  5: [0, 0, -1],
  3: [1, 0, 0],
  4: [-1, 0, 0],
};

const PIPS: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [[-1, -1], [1, 1]],
  3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [-1, 1], [1, -1], [1, 1]],
  5: [[-1, -1], [-1, 1], [0, 0], [1, -1], [1, 1]],
  6: [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]],
};

/** The pips of a die with side 0.5. */
export const diePips = (color: string) => {
  const b = new Builder();
  const up = new THREE.Vector3(0, 1, 0);
  for (const [value, normal] of Object.entries(DIE_FACES)) {
    const q = new THREE.Quaternion().setFromUnitVectors(up, new THREE.Vector3(...normal));
    const e = new THREE.Euler().setFromQuaternion(q);
    for (const [x, z] of PIPS[Number(value)]) {
      const p = new THREE.Vector3(x * 0.13, 0.25, z * 0.13).applyQuaternion(q);
      b.add(drum(0.048, 0.048, 0.012, 14), color, [p.x, p.y, p.z], { rotate: [e.x, e.y, e.z] });
    }
  }
  return b.build();
};

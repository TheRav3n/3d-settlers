/**
 * Board3D - the island seen from a tilted camera.
 *
 * Purely a renderer: it shows the state it is given and reports clicks on the
 * highlighted spots. All rules live in utils/placement and network/host.
 */

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Building, HexTile, Port, Road } from '@/types/board';
import type { PlayerColor } from '@/types';
import {
  edgeKey,
  getEdgeVertices,
  vertexKey,
  type EdgeCoord,
  type HexCoord,
  type VertexCoord,
} from '@/utils/hex';
import * as models from './models';
import { hiddenTexture, numberTexture, PORT_STYLE, portTexture } from './textures';
import {
  DICE_MS,
  edgeAngle,
  edgePoint,
  PIECE_LEVEL,
  hexPoint,
  islandBounds,
  playerHex,
  SEA_LEVEL,
  setProjector,
  vertexPoint,
  type Point,
} from './layout';

export type CameraAngle = 'above' | 'tilted';
const TILTED = { angle: 'tilted' as CameraAngle };

export interface Board3DProps {
  tiles: HexTile[];
  buildings: Building[];
  roads: Road[];
  ports: Port[];
  robberLocation: HexCoord | null;
  playerColors: Record<string, PlayerColor>;
  currentPlayerColor?: PlayerColor;
  validSettlements: VertexCoord[];
  validCities: VertexCoord[];
  validRoads: EdgeCoord[];
  validRobberHexes: HexCoord[];
  onSettlement: (vertex: VertexCoord) => void;
  onCity: (vertex: VertexCoord) => void;
  onRoad: (edge: EdgeCoord) => void;
  onRobber: (hex: HexCoord) => void;
  /** `id` changes for every new roll */
  roll: { id: string; die1: number; die2: number } | null;
  /** Shows the spots discreetly, for building without picking a piece first */
  quietSpots?: boolean;
  canRoll: boolean;
  onRoll: () => void;
  /** Camera angle to fly to, every time a new object is passed. It can be turned freely from there. */
  view?: { angle: CameraAngle };
  /** 1 fits the island to the screen, 2 is twice as close */
  zoom?: number;
  /** False skips construction, camera flights and effects */
  animations?: boolean;
  /** Pixels of the right side covered by the sidebar */
  insetRight?: number;
  /** Pixels at the bottom covered by the hand */
  insetBottom?: number;
}

// ---------------------------------------------------------------------------
// Shared materials and helpers
// ---------------------------------------------------------------------------

/** How the camera stands right now; kept up to date by CameraRig. */
const viewpoint = {
  /** 0 straight from above, 1 from the side */
  tilt: 1,
  /** Turn around the island */
  yaw: 0,
};

const time = { value: 0 };

/** Coloured per vertex; parts with `sway` move in the wind. */
const land = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
land.onBeforeCompile = (shader) => {
  shader.uniforms.uTime = time;
  shader.vertexShader = `attribute float sway;\nuniform float uTime;\n${shader.vertexShader}`.replace(
    '#include <begin_vertex>',
    `#include <begin_vertex>
     vec4 swayAt = modelMatrix * vec4(position, 1.0);
     transformed.x += sin(uTime * 1.6 + swayAt.x * 1.3 + swayAt.z) * sway;`
  );
};

/** Gold, silver and bronze: the faces with `shine` mirror the sky, and a glint runs over them now and then. */
const metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
const glint = { value: 1 };
metal.onBeforeCompile = (shader) => {
  shader.uniforms.uTime = time;
  shader.uniforms.uGlint = glint;
  shader.vertexShader = `attribute float shine;\nvarying float vShine;\nvarying vec3 vAt;\n${shader.vertexShader}`.replace(
    '#include <begin_vertex>',
    `#include <begin_vertex>
     vShine = shine;
     vAt = (modelMatrix * vec4(position, 1.0)).xyz;`
  );
  shader.fragmentShader = `uniform float uTime;\nuniform float uGlint;\nvarying float vShine;\nvarying vec3 vAt;\n${shader.fragmentShader}`
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
       // Dark and light bands, as on polished metal; they glide when the camera turns
       vec3 toEye = normalize(cameraPosition - vAt);
       float band = sin((vAt.x + vAt.y * 1.4 - vAt.z * 0.6) * 10.0 + toEye.x * 7.0 + toEye.y * 4.0);
       vec3 polished = diffuseColor.rgb * mix(0.38, 1.0, smoothstep(-0.95, 0.25, band));
       polished = mix(polished, diffuseColor.rgb * 1.25, 0.85 * smoothstep(0.7, 1.0, band));
       diffuseColor.rgb = mix(diffuseColor.rgb, polished, vShine);`
    )
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.24, vShine);')
    .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vShine;')
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
       // Not quite flat, so the reflection bends across a face
       normal = normalize(normal + vShine * 0.24 * vec3(sin(vAt.x * 17.0 + vAt.y * 23.0), cos(vAt.z * 19.0 - vAt.y * 15.0), 0.0));`
    )
    .replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
       float sweep = fract((vAt.x + vAt.y * 0.8 - vAt.z * 0.5) * 0.11 - uTime * 0.13);
       totalEmissiveRadiance += uGlint * vShine * (diffuseColor.rgb * 0.5 + 0.5) * 0.75 * smoothstep(0.035, 0.0, abs(sweep - 0.5));`
    )
    .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\niblIrradiance *= vShine;\nradiance *= vShine;')
    // Seen from the side everything mirrors white, which would wash out the colour
    .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularF90 = mix(material.specularF90, 0.0, vShine);');
};
const pieceMaterial = (color: string) => (models.isMetal(color) ? metal : land);

/** What the metal mirrors: a bright sky with a dark horizon and two lamps */
function MetalSky() {
  const gl = useThree((s) => s.gl);
  useLayoutEffect(() => {
    const sky = new THREE.Scene();
    const dome = new THREE.SphereGeometry(10, 32, 24);
    const stops: [number, string][] = [[-1, '#d8c3a0'], [-0.45, '#fff6e6'], [-0.12, '#8d8478'], [0.06, '#59626c'], [0.28, '#dfe8ee'], [0.6, '#ffffff'], [1, '#dbe5ec']];
    const colors: number[] = [];
    for (let i = 0; i < dome.attributes.position.count; i++) {
      const y = dome.attributes.position.getY(i) / 10;
      const next = Math.max(1, stops.findIndex(([at]) => at >= y));
      const [from, to] = [stops[next - 1], stops[next]];
      new THREE.Color(from[1]).lerp(new THREE.Color(to[1]), clamp01((y - from[0]) / (to[0] - from[0]))).toArray(colors, i * 3);
    }
    dome.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const paint = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
    sky.add(new THREE.Mesh(dome, paint));
    const lamp = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    lamp.color.setScalar(2);
    const panel = new THREE.PlaneGeometry(4, 2.4);
    for (const [x, y, z] of [[-5, 6, 4], [6, 5, -3]]) {
      const mesh = new THREE.Mesh(panel, lamp);
      mesh.position.set(x, y, z);
      mesh.lookAt(0, 0, 0);
      sky.add(mesh);
    }
    const generator = new THREE.PMREMGenerator(gl);
    const target = generator.fromScene(sky, 0.02);
    metal.envMap = target.texture;
    metal.envMapIntensity = 0.95;
    metal.needsUpdate = true;
    for (const thing of [dome, paint, lamp, panel, generator]) thing.dispose();
    return () => {
      metal.envMap = null;
      target.dispose();
    };
  }, [gl]);
  return null;
}

const geometryCache = new Map<string, THREE.BufferGeometry>();
function cached(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let geometry = geometryCache.get(key);
  if (!geometry) {
    geometry = make();
    geometryCache.set(key, geometry);
  }
  return geometry;
}
const buildingGeometry = (type: string, color: string) =>
  cached(`${type}${color}`, () => (type === 'city' ? models.city(color) : models.settlement(color)));
const roadGeometry = (color: string) => cached(`road${color}`, () => models.road(color));

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const easeOutBack = (t: number) => 1 + 2.7 * Math.pow(t - 1, 3) + 1.7 * Math.pow(t - 1, 2);
let animationsOff = false;
const setAnimationsOff = (off: boolean) => {
  animationsOff = off;
  glint.value = off ? 0 : 1;
};
const reducedMotion = () => animationsOff;

/** Runs `step` with 0..1 over `ms`, starting `delay` ms after it mounts. */
function useTween(ms: number, delay: number, step: (t: number) => void, enabled = true) {
  const start = useRef<number | null>(null);
  const done = useRef(false);
  useFrame(({ clock }) => {
    if (done.current) return;
    if (!enabled) {
      done.current = true;
      step(1);
      return;
    }
    const now = clock.elapsedTime * 1000;
    start.current ??= now + delay;
    const t = clamp01((now - start.current) / ms);
    step(t);
    done.current = t === 1;
  });
}

/** False while the first pieces mount, so a reload doesn't replay the game. */
function useIsLive() {
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
  }, []);
  return live;
}

const isClick = (e: ThreeEvent<MouseEvent>) => {
  e.stopPropagation();
  return e.delta < 8;
};

// ---------------------------------------------------------------------------
// Sea, sky and camera
// ---------------------------------------------------------------------------

function Sea() {
  const mesh = useRef<THREE.Mesh>(null);
  const material = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({
      color: '#37b6cf',
      roughness: 0.35,
      metalness: 0.05,
      flatShading: true,
    });
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = time;
      shader.vertexShader = `uniform float uTime;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         transformed.z += sin(position.x * 1.7 + uTime * 0.9) * 0.05
           + sin(position.y * 2.3 - uTime * 0.7 + position.x) * 0.045;`
      );
    };
    return m;
  }, []);
  // Straight from above, a shiny sea mirrors the sun in big white patches
  useFrame(() => {
    const m = mesh.current?.material as THREE.MeshStandardMaterial | undefined;
    if (m) m.roughness = 0.95 - 0.6 * viewpoint.tilt;
  });
  return (
    <mesh ref={mesh} rotation={[-Math.PI / 2, 0, 0]} position={[0, SEA_LEVEL, 0]} material={material} receiveShadow>
      <planeGeometry args={[80, 80, 110, 110]} />
    </mesh>
  );
}

/** Pale shallow water around every tile. */
function Shallows({ tiles }: { tiles: HexTile[] }) {
  return (
    <>
      {tiles.map((t) => (
        <mesh key={t.id} position={hexPoint(t.coord, SEA_LEVEL + 0.02)}>
          <cylinderGeometry args={[1.28, 1.42, 0.1, 6]} />
          <meshStandardMaterial color="#7fe0de" roughness={0.5} />
        </mesh>
      ))}
    </>
  );
}

const CLOUDS = [
  { x: -9, y: 3.6, z: -7, s: 1.1 },
  { x: 2, y: 4.2, z: -10, s: 1.5 },
  { x: 10, y: 3.4, z: -6, s: 0.9 },
];

function Clouds({ radius }: { radius: number }) {
  const group = useRef<THREE.Group>(null);
  useFrame((_, delta) => {
    group.current?.children.forEach((cloud, i) => {
      cloud.position.x += Math.min(delta, 0.1) * (0.12 + i * 0.05);
      if (cloud.position.x > 16) cloud.position.x = -16;
    });
  });
  return (
    <group ref={group}>
      {CLOUDS.map((c, i) => (
        <group key={i} position={[c.x, c.y, c.z - (radius - 4.5)]} scale={c.s}>
          {[[-0.7, 0, 0.45], [0, 0.18, 0.62], [0.75, 0, 0.5]].map(([x, y, r], j) => (
            <mesh key={j} position={[x, y, 0]} scale={[1.2, 0.75, 0.9]}>
              <icosahedronGeometry args={[r, 1]} />
              <meshStandardMaterial color="#ffffff" flatShading transparent opacity={0.92} />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}

function CameraRig({
  view,
  zoom,
  center,
  radius,
  insetRight,
  insetBottom,
}: {
  view: { angle: CameraAngle };
  zoom: number;
  center: Point;
  radius: number;
  insetRight: number;
  insetBottom: number;
}) {
  const topDown = view.angle === 'above';
  const { camera, gl, scene, size } = useThree();
  const controls = useRef<OrbitControls | null>(null);
  const fly = useRef({ t: 1, from: new THREE.Spherical(), to: new THREE.Spherical() });
  const shownView = useRef<typeof view | null>(null);
  const [cx, , cz] = center;

  // Distance at which the island fits in the part of the screen that is free
  const distance = useMemo(() => {
    const w = Math.max(200, size.width - insetRight);
    const h = Math.max(200, size.height - insetBottom);
    const tan = Math.tan(THREE.MathUtils.degToRad(17));
    const perHeight = size.height / h;
    const fitHeight = (radius * (topDown ? 1.24 : 1.07) * perHeight) / tan;
    const fitWidth = (radius * (w < size.height ? 1.24 : 1.55) * perHeight * (h / w)) / tan;
    return Math.max(fitHeight, fitWidth) / zoom;
  }, [size, radius, insetRight, insetBottom, topDown, zoom]);

  useEffect(() => {
    const c = new OrbitControls(camera, gl.domElement);
    c.enableDamping = true;
    c.enablePan = false;
    c.maxPolarAngle = 1.2;
    c.rotateSpeed = 0.6;
    controls.current = c;
    return () => {
      c.dispose();
      controls.current = null;
    };
  }, [camera, gl]);

  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    c.target.set(cx, 0, cz);
    c.minDistance = distance * 0.4;
    c.maxDistance = distance * 1.5;
    // Glide to the new view; when the game opens, from further out
    const { from, to } = fly.current;
    if (shownView.current === view) {
      // Only the window changed: keep the angle the player has chosen
      to.radius = distance;
      if (fly.current.t >= 1) camera.position.sub(c.target).setLength(distance).add(c.target);
    } else {
      to.set(distance, topDown ? 0.001 : 0.78, 0);
      if (shownView.current) from.setFromVector3(camera.position.clone().sub(c.target));
      else from.set(distance * 1.45, to.phi, 0);
      shownView.current = view;
      fly.current.t = reducedMotion() ? 0.999 : 0;
    }
    // Narrow screens stand further back, and the haze has to follow
    scene.fog = new THREE.Fog('#8fdcf0', distance * 1.5, distance * 3);
  }, [camera, scene, distance, view, topDown, cx, cz]);

  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    cam.setViewOffset(
      size.width, size.height, insetRight / 2, insetBottom / 2 - (topDown ? 26 : 0), size.width, size.height
    );
    cam.updateProjectionMatrix();
    return setProjector((hex) => {
      const p = new THREE.Vector3(...hexPoint(hex, 0.3)).project(cam);
      const rect = gl.domElement.getBoundingClientRect();
      return {
        x: rect.left + ((p.x + 1) / 2) * rect.width,
        y: rect.top + ((1 - p.y) / 2) * rect.height,
      };
    });
  }, [camera, gl, size, insetRight, insetBottom, topDown]);

  useFrame((_, delta) => {
    const c = controls.current;
    if (!c) return;
    const { from, to } = fly.current;
    if (fly.current.t < 1) {
      fly.current.t = Math.min(1, fly.current.t + Math.min(delta, 0.05) / 1.4);
      const k = easeOut(fly.current.t);
      const mix = THREE.MathUtils.lerp;
      camera.position
        .setFromSphericalCoords(mix(from.radius, to.radius, k), mix(from.phi, to.phi, k), mix(from.theta, to.theta, k))
        .add(c.target);
    }
    // Clicks on the board still work on the way, but must not stop the flight
    c.enabled = fly.current.t >= 1;
    c.update();
    viewpoint.tilt = THREE.MathUtils.smoothstep(c.getPolarAngle(), 0.08, 0.6);
    viewpoint.yaw = c.getAzimuthalAngle();
  });
  return null;
}

// ---------------------------------------------------------------------------
// Tiles
// ---------------------------------------------------------------------------

/** Turns its content towards the camera, leaning back a little. */
function Facing({ children, lean = 0.55, y = 0 }: { children: ReactNode; lean?: number; y?: number }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ camera }) => {
    if (!ref.current) return;
    const { tilt, yaw } = viewpoint;
    const p = ref.current.getWorldPosition(new THREE.Vector3());
    // From above everything turns the same way; from the side, towards the camera
    const towards = Math.atan2(camera.position.x - p.x, camera.position.z - p.z) - yaw;
    const turn = Math.atan2(Math.sin(towards), Math.cos(towards));
    ref.current.rotation.set(lean * tilt, yaw + turn * tilt, 0, 'YXZ');
  });
  return (
    <group ref={ref} position={[0, y, 0]}>
      {children}
    </group>
  );
}

const COIN = new THREE.CylinderGeometry(0.29, 0.29, 0.06, 28);
const COIN_FACE = new THREE.CircleGeometry(0.285, 28).rotateX(-Math.PI / 2).translate(0, 0.032, 0);
const COIN_SIDE = new THREE.MeshStandardMaterial({ color: '#d9b77a', roughness: 0.6 });

/** `n` is null while the number is still hidden. */
function NumberCoin({ n, rollId, dimmed }: { n: number | null; rollId: string | null; dimmed: boolean }) {
  const ref = useRef<THREE.Group>(null);
  const jump = useRef<{ id: string | null; start: number }>({ id: rollId, start: -1 });
  useFrame(({ clock }) => {
    if (!ref.current) return;
    if (jump.current.id !== rollId) {
      jump.current = { id: rollId, start: rollId ? clock.elapsedTime + DICE_MS / 1000 : -1 };
    }
    const t = jump.current.start < 0 ? 1 : clamp01((clock.elapsedTime - jump.current.start) / 1.4);
    const active = t > 0 && t < 1;
    ref.current.position.y = active ? Math.abs(Math.sin(t * Math.PI * 3)) * (1 - t) * 0.55 : 0;
    ref.current.scale.setScalar(active ? 1 + Math.sin(t * Math.PI) * 0.35 : 1);
  });
  return (
    <Facing y={0.27}>
      <group ref={ref}>
        <mesh geometry={COIN} material={COIN_SIDE} castShadow />
        <mesh geometry={COIN_FACE}>
          <meshBasicMaterial
            map={n === null ? hiddenTexture() : numberTexture(n)}
            transparent
            color={dimmed ? '#8f8f9a' : '#ffffff'}
            toneMapped={false}
          />
        </mesh>
      </group>
    </Facing>
  );
}

/** A ring of light that spreads over a tile when its number is rolled. */
function TileGlow({ delay }: { delay: number }) {
  const ref = useRef<THREE.Mesh>(null);
  const material = useRef<THREE.MeshBasicMaterial>(null);
  useTween(1500, delay, (t) => {
    ref.current?.scale.set(0.6 + t * 0.42, 1, 0.6 + t * 0.42);
    if (material.current) material.current.opacity = t === 0 ? 0 : (1 - t) * 0.85;
  });
  return (
    <mesh ref={ref} position={[0, 0.13, 0]}>
      <cylinderGeometry args={[0.9, 0.9, 0.05, 6]} />
      <meshBasicMaterial ref={material} color="#fff2a8" transparent opacity={0} depthWrite={false} />
    </mesh>
  );
}

function Sheep({ seed }: { seed: number }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const t = clock.elapsedTime * 0.25 + seed;
    const angle = seed * 2.4 + Math.sin(t) * 0.7;
    const hop = Math.max(0, Math.cos(t)) > 0.3 ? Math.abs(Math.sin(clock.elapsedTime * 5 + seed)) : 0;
    ref.current.position.set(Math.sin(angle) * 0.57, 0.11 + hop * 0.03, Math.cos(angle) * 0.57);
    ref.current.rotation.y = angle + (Math.cos(t) > 0 ? 0 : Math.PI);
  });
  return <mesh ref={ref} geometry={cached('sheep', models.sheep)} material={land} castShadow />;
}

function Mill() {
  const ref = useRef<THREE.Mesh>(null);
  useFrame((_, delta) => {
    if (ref.current) ref.current.rotation.z += Math.min(delta, 0.1) * 0.9;
  });
  return (
    <mesh ref={ref} geometry={cached('mill', models.millSails)} material={land} position={[0.4, 0.42, -0.32]} castShadow />
  );
}

const REVEAL_MS = 1100;

/** What stands on a tile. */
function TileFace({ tile, rollId, robbed }: { tile: HexTile; rollId: string | null; robbed: boolean }) {
  return (
    <>
      <mesh
        geometry={cached(`tile${tile.id}${tile.terrain}`, () => models.tileGeometry(tile.terrain, tile.id))}
        material={land}
        castShadow
        receiveShadow
      />
      {tile.terrain === 'pasture' && [0.4, 2.3, 4.1].map((s) => <Sheep key={s} seed={s + tile.coord.q} />)}
      {tile.terrain === 'fields' && <Mill />}
      {tile.isFog && <NumberCoin n={null} rollId={null} dimmed={false} />}
      {tile.number ? <NumberCoin n={tile.number} rollId={robbed ? null : rollId} dimmed={robbed} /> : null}
    </>
  );
}

/** The hidden tile jumps up, turns over and lands as what it really is. */
function Reveal({ tile, delay, children }: { tile: HexTile; delay: number; children: ReactNode }) {
  const spin = useRef<THREE.Group>(null);
  const before = useRef<THREE.Group>(null);
  const after = useRef<THREE.Group>(null);
  const [over, setOver] = useState(false);
  const hidden = useMemo<HexTile>(
    () => ({ ...tile, terrain: 'fog', number: undefined, isFog: true }),
    [tile]
  );
  useTween(REVEAL_MS, delay, (t) => {
    // Swapped when the tile stands on its edge
    const turned = t >= 0.5;
    if (before.current) before.current.visible = !turned;
    if (after.current) after.current.visible = turned;
    if (spin.current) {
      spin.current.position.y = Math.sin(t * Math.PI) * 1.25;
      spin.current.rotation.x = (turned ? t - 1 : t) * Math.PI;
      spin.current.scale.setScalar(1 - Math.sin(t * Math.PI) * 0.15);
    }
    if (t === 1) setOver(true);
  });
  return (
    <group ref={spin}>
      {!over && (
        <group ref={before}>
          <TileFace tile={hidden} rollId={null} robbed={false} />
        </group>
      )}
      <group ref={after} visible={over}>{children}</group>
    </group>
  );
}

const Tile = memo(function Tile({
  tile,
  delay,
  rollId,
  robbed,
}: {
  tile: HexTile;
  delay: number;
  rollId: string | null;
  robbed: boolean;
}) {
  const ref = useRef<THREE.Group>(null);
  const [x, , z] = hexPoint(tile.coord);
  const [skip] = useState(reducedMotion);
  const [firstRoll] = useState(rollId);
  const [startedHidden] = useState(tile.isFog);
  const face = <TileFace tile={tile} rollId={rollId} robbed={robbed} />;
  useTween(750, delay, (t) => ref.current?.position.set(x, -1.4 * (1 - easeOutBack(t)), z), !skip);
  return (
    <group ref={ref} position={[x, skip ? 0 : -1.4, z]}>
      {startedHidden && !tile.isFog && !reducedMotion() ? (
        <Reveal tile={tile} delay={delay * 1.6}>{face}</Reveal>
      ) : (
        face
      )}
      {rollId && rollId !== firstRoll && !robbed && <TileGlow key={rollId} delay={DICE_MS} />}
    </group>
  );
});

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

const CHIP = new THREE.BoxGeometry(0.05, 0.05, 0.05);

/** Dust and confetti when something is built. */
function Burst({ color, delay }: { color: string; delay: number }) {
  const ref = useRef<THREE.Group>(null);
  const [chips] = useState(() =>
    Array.from({ length: 16 }, (_, i) => {
      const angle = (i / 16) * Math.PI * 2 + Math.random();
      const speed = 0.35 + Math.random() * 0.45;
      return {
        x: Math.cos(angle) * speed,
        z: Math.sin(angle) * speed,
        up: 0.5 + Math.random() * 0.8,
        color: i % 3 === 0 ? '#fff4dc' : color,
      };
    })
  );
  useTween(1000, delay, (t) => {
    ref.current?.children.forEach((chip, i) => {
      const c = chips[i];
      chip.visible = t > 0 && t < 1;
      chip.position.set(c.x * easeOut(t), 0.08 + c.up * t - 1.5 * c.up * t * t, c.z * easeOut(t));
      chip.rotation.set(t * 7 + i, t * 5, 0);
      chip.scale.setScalar(1 - t * 0.7);
    });
  });
  return (
    <group ref={ref}>
      {chips.map((c, i) => (
        <mesh key={i} geometry={CHIP} visible={false}>
          <meshStandardMaterial color={c.color} />
        </mesh>
      ))}
    </group>
  );
}

/** A beam of light and a ring in the player's colour, so nobody misses the spot. */
function Beacon({ color, ms }: { color: string; ms: number }) {
  const beam = useRef<THREE.Mesh>(null);
  const ring = useRef<THREE.Mesh>(null);
  useTween(ms, 0, (t) => {
    const strength = Math.min(1, t * 8) * (1 - t * t);
    if (beam.current) {
      beam.current.scale.set(1 - t * 0.5, 1, 1 - t * 0.5);
      (beam.current.material as THREE.MeshBasicMaterial).opacity = strength * 0.45 * viewpoint.tilt;
    }
    if (ring.current) {
      const wave = (t * 3) % 1;
      ring.current.scale.setScalar(t === 1 ? 0.001 : 0.5 + wave * 1.6);
      (ring.current.material as THREE.MeshBasicMaterial).opacity = (1 - wave) * strength;
    }
  });
  return (
    <>
      {/* From above the beam would only hide the building */}
      <mesh ref={beam} position={[0, 1.3, 0]}>
        <cylinderGeometry args={[0.34, 0.3, 2.6, 24, 1, true]} />
        <meshBasicMaterial color={color} transparent opacity={0} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.16, 0]}>
        <ringGeometry args={[0.34, 0.42, 40]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0} depthWrite={false} toneMapped={false} />
      </mesh>
    </>
  );
}

/** The sounds follow these times: see scripts/build-sounds.mjs */
const BUILD_MS = 2100;
/** Share of the time spent on each hammer blow, and when the scaffolding goes */
const BLOWS = [0.2, 0.36, 0.52, 0.68];
const TOPPED_OUT = 0.74;

/** Scaffolding goes up, the house rises a bit with every blow, then it is unveiled. */
function BuildSite({ geometry, color }: { geometry: THREE.BufferGeometry; color: string }) {
  const house = useRef<THREE.Mesh>(null);
  const frame = useRef<THREE.Mesh>(null);
  const tool = useRef<THREE.Mesh>(null);
  useTween(BUILD_MS, 0, (t) => {
    const last = BLOWS.filter((b) => t >= b).length;
    const since = last ? (t - BLOWS[last - 1]) / 0.1 : 1;
    if (house.current) {
      let height = 0.04;
      if (last) height = ((last - 1 + easeOutBack(clamp01(since))) / BLOWS.length) * 1;
      let wide = 1.25;
      if (t > TOPPED_OUT) {
        // Unveiled with a hop, then settles at its real size
        const u = (t - TOPPED_OUT) / (1 - TOPPED_OUT);
        const wobble = Math.sin(u * Math.PI * 3) * (1 - u) * 0.3;
        wide = 1 + 0.25 * (1 - easeOut(u)) - wobble * 0.5;
        height = 1 + 0.25 * (1 - easeOut(u)) + wobble;
      }
      house.current.scale.set(wide, Math.max(0.02, height), wide);
    }
    if (frame.current) {
      const up = easeOutBack(clamp01(t / 0.14));
      const gone = clamp01((t - TOPPED_OUT) / 0.12);
      frame.current.visible = gone < 1;
      frame.current.scale.set(1.25 + gone * 0.6, Math.max(0.01, up * 1.25 * (1 - gone)), 1.25 + gone * 0.6);
    }
    if (tool.current) {
      const next = BLOWS.find((b) => b > t);
      const lift = next === undefined ? 1 : clamp01((next - t) / 0.07);
      tool.current.visible = t > 0.08 && t < TOPPED_OUT;
      tool.current.rotation.z = 1.25 - lift * 1.35;
      tool.current.position.y = 0.3 + (last / BLOWS.length) * 0.3;
    }
  });
  return (
    <>
      <mesh ref={house} geometry={geometry} material={pieceMaterial(color)} castShadow receiveShadow />
      <mesh ref={frame} geometry={cached('scaffold', models.scaffold)} material={land} castShadow />
      <mesh ref={tool} geometry={cached('hammer', models.hammer)} material={land} position={[0.6, 0.3, 0.1]} scale={1.35} castShadow />
      <Beacon color={color} ms={BUILD_MS} />
      {BLOWS.map((b, i) => (
        <Burst key={b} color={i % 2 ? '#d9a873' : '#fff4dc'} delay={b * BUILD_MS} />
      ))}
      <Burst color={color} delay={TOPPED_OUT * BUILD_MS} />
    </>
  );
}

const PLANK_MS = 170;
const PLANK_FALL_MS = 380;
const ROAD_MS = PLANK_MS * (models.ROAD_PLANKS - 1) + PLANK_FALL_MS;

function FallingPlank({ i, color }: { i: number; color: string }) {
  const ref = useRef<THREE.Mesh>(null);
  useTween(PLANK_FALL_MS, i * PLANK_MS, (t) => {
    if (!ref.current) return;
    ref.current.visible = t > 0;
    const fall = clamp01(t / 0.6);
    const settle = t > 0.6 ? Math.sin(((t - 0.6) / 0.4) * Math.PI) * 0.07 : 0;
    ref.current.position.y = 0.9 * (1 - fall * fall) + settle;
    ref.current.rotation.x = (1 - fall) * 1.6;
  });
  return (
    <mesh
      ref={ref}
      visible={false}
      geometry={cached(`plank${i}${color}`, () => models.roadPlank(color, i))}
      material={pieceMaterial(color)}
      castShadow
    />
  );
}

/** Laid plank by plank from one end to the other. */
function RoadWorks({ color }: { color: string }) {
  return (
    <>
      {Array.from({ length: models.ROAD_PLANKS }, (_, i) => (
        <FallingPlank key={i} i={i} color={color} />
      ))}
      <Beacon color={color} ms={ROAD_MS + 300} />
      <Burst color={color} delay={ROAD_MS - 100} />
    </>
  );
}

function Piece({
  kind,
  geometry,
  position,
  turn = 0,
  animate,
  color,
}: {
  kind: 'road' | 'building';
  geometry: THREE.BufferGeometry;
  position: Point;
  turn?: number;
  animate: boolean;
  color: string;
}) {
  const [building, setBuilding] = useState(() => animate && !reducedMotion());
  useEffect(() => {
    if (!building) return;
    // Some extra, so the last confetti can land
    const timer = setTimeout(() => setBuilding(false), (kind === 'road' ? ROAD_MS : BUILD_MS) + 900);
    return () => clearTimeout(timer);
  }, [building, kind]);
  return (
    <group position={position} rotation={[0, turn, 0]}>
      {!building && <mesh geometry={geometry} material={pieceMaterial(color)} castShadow receiveShadow />}
      {building && (kind === 'road' ? <RoadWorks color={color} /> : <BuildSite geometry={geometry} color={color} />)}
    </group>
  );
}

function Robber({ hex }: { hex: HexCoord }) {
  const ref = useRef<THREE.Group>(null);
  const target = useMemo(() => {
    const [x, , z] = hexPoint(hex);
    return new THREE.Vector3(x - 0.36, 0.1, z + 0.14);
  }, [hex]);
  const move = useRef({ from: target.clone(), to: target, t: 1 });
  useFrame(({ clock }, delta) => {
    const m = move.current;
    if (!ref.current) return;
    if (!m.to.equals(target)) move.current = { from: ref.current.position.clone(), to: target, t: 0 };
    const n = move.current;
    n.t = Math.min(1, n.t + Math.min(delta, 0.05) / 0.9);
    const e = n.t * n.t * (3 - 2 * n.t);
    ref.current.position.lerpVectors(n.from, n.to, e);
    ref.current.position.y = 0.1 + Math.sin(n.t * Math.PI) * 1.5 + Math.sin(clock.elapsedTime * 2) * 0.012;
    ref.current.rotation.y = Math.sin(clock.elapsedTime * 0.7) * 0.25 + e * Math.PI * 2;
  });
  return (
    <group ref={ref} position={target}>
      <mesh geometry={cached('robber', models.robber)} material={land} castShadow />
    </group>
  );
}

function Harbour({ port }: { port: Port }) {
  const boat = useRef<THREE.Group>(null);
  const edge = port.edge as EdgeCoord;
  const [x, , z] = edgePoint(edge);
  // Straight out from the coast, on the side away from the land
  const along = edgeAngle(edge);
  const outward = useMemo(() => {
    const nx = Math.sin(along);
    const nz = Math.cos(along);
    const land = hexPoint(portLand(port));
    return nx * (x - land[0]) + nz * (z - land[2]) >= 0 ? [nx, nz] : [-nx, -nz];
  }, [along, port, x, z]);
  useFrame(({ clock }) => {
    if (boat.current) boat.current.position.y = Math.sin(clock.elapsedTime * 1.3 + x) * 0.02;
  });
  const color = (PORT_STYLE[port.type] ?? PORT_STYLE.generic).color;
  return (
    <>
      <group ref={boat} position={[x, 0, z]} rotation={[0, Math.atan2(-outward[1], outward[0]), 0]}>
        <mesh geometry={cached(`pier${color}`, () => models.pier(color))} material={land} castShadow />
      </group>
      <sprite position={[x + outward[0] * 0.62, 0.42, z + outward[1] * 0.62]} scale={0.56}>
        <spriteMaterial map={portTexture(port.type, port.ratio)} toneMapped={false} />
      </sprite>
      {getEdgeVertices(edge).map((v) => (
        <mesh key={vertexKey(v)} position={vertexPoint(v, 0.02 - PIECE_LEVEL)}>
          <cylinderGeometry args={[0.12, 0.14, 0.04, 8]} />
          <meshStandardMaterial color={color} />
        </mesh>
      ))}
    </>
  );
}

/** The land tile a harbour belongs to; filled in when the scene is built. */
const portLands = new WeakMap<Port, HexCoord>();
const portLand = (port: Port): HexCoord => portLands.get(port) ?? { q: 0, r: 0 };

// ---------------------------------------------------------------------------
// Places that can be clicked
// ---------------------------------------------------------------------------

const HIDDEN = <meshBasicMaterial visible={false} />;

function usePulse(scale = 0.12) {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    ref.current?.scale.setScalar(1 + Math.sin(clock.elapsedTime * 4) * scale);
  });
  return ref;
}

function useHover() {
  const [hover, setHover] = useState(false);
  useEffect(() => {
    if (!hover) return;
    document.body.style.cursor = 'pointer';
    return () => {
      document.body.style.cursor = '';
    };
  }, [hover]);
  return {
    hover,
    events: {
      onPointerOver: (e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        setHover(true);
      },
      onPointerOut: () => setHover(false),
    },
  };
}

function VertexSpot({ vertex, type, color, quiet = false, onPick }: {
  vertex: VertexCoord;
  type: 'settlement' | 'city';
  color: string;
  quiet?: boolean;
  onPick: (v: VertexCoord) => void;
}) {
  const pulse = usePulse(quiet ? 0.05 : 0.12);
  const { hover, events } = useHover();
  const opacity = !quiet ? 0.95 : hover ? 0.9 : 0.65;
  const size = type === 'city' ? 0.34 : 0.17;
  return (
    <group position={vertexPoint(vertex)}>
      <group ref={pulse}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.16, 0]} renderOrder={5}>
          <ringGeometry args={[size * 0.7, size, 28]} />
          <meshBasicMaterial color="#ffffff" transparent opacity={opacity} depthTest={false} toneMapped={false} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.16, 0]} renderOrder={6}>
          <ringGeometry args={[type === 'city' ? size * 0.8 : 0, size * (type === 'city' ? 0.95 : 0.6), 28]} />
          <meshBasicMaterial color={color} transparent opacity={opacity} depthTest={false} toneMapped={false} />
        </mesh>
      </group>
      {hover && (
        <mesh geometry={buildingGeometry(type, color)}>
          <meshStandardMaterial vertexColors transparent opacity={0.75} />
        </mesh>
      )}
      <mesh
        position={[0, 0.15, 0]}
        onClick={(e) => isClick(e) && onPick(vertex)}
        {...events}
      >
        <sphereGeometry args={[0.3, 8, 6]} />
        {HIDDEN}
      </mesh>
    </group>
  );
}

function EdgeSpot({ edge, color, quiet = false, onPick }: {
  edge: EdgeCoord;
  color: string;
  quiet?: boolean;
  onPick: (e: EdgeCoord) => void;
}) {
  const material = useRef<THREE.MeshBasicMaterial>(null);
  const { hover, events } = useHover();
  useFrame(({ clock }) => {
    if (material.current) {
      material.current.opacity = hover ? 1 : quiet ? 0.75 : 0.6 + Math.sin(clock.elapsedTime * 4) * 0.25;
    }
  });
  return (
    <group position={edgePoint(edge, 0.08)} rotation={[0, edgeAngle(edge), 0]}>
      <mesh renderOrder={4}>
        <boxGeometry args={quiet && !hover ? [0.38, 0.03, 0.13] : [0.6, 0.03, 0.18]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={quiet && !hover ? 0.7 : 0.9} depthTest={false} toneMapped={false} />
      </mesh>
      <mesh renderOrder={5} position={[0, 0.02, 0]}>
        <boxGeometry args={quiet && !hover ? [0.33, 0.03, 0.08] : [0.54, 0.03, 0.12]} />
        <meshBasicMaterial ref={material} color={color} transparent depthTest={false} toneMapped={false} />
      </mesh>
      <mesh onClick={(e) => isClick(e) && onPick(edge)} {...events}>
        <boxGeometry args={[0.66, 0.3, 0.4]} />
        {HIDDEN}
      </mesh>
    </group>
  );
}

function HexSpot({ hex, onPick }: { hex: HexCoord; onPick: (h: HexCoord) => void }) {
  const { hover, events } = useHover();
  const material = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    if (material.current) {
      material.current.opacity = hover ? 0.6 : 0.2 + Math.sin(clock.elapsedTime * 3.5) * 0.1;
    }
  });
  return (
    <group position={hexPoint(hex)}>
      <mesh position={[0, 0.14, 0]}>
        <cylinderGeometry args={[0.86, 0.86, 0.04, 6]} />
        <meshBasicMaterial ref={material} color="#c9a3ff" transparent depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.2, 0]} onClick={(e) => isClick(e) && onPick(hex)} {...events}>
        <cylinderGeometry args={[0.9, 0.9, 0.35, 6]} />
        {HIDDEN}
      </mesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Dice
// ---------------------------------------------------------------------------

const DIE = new RoundedBoxGeometry(0.5, 0.5, 0.5, 3, 0.07);
const UP = new THREE.Vector3(0, 1, 0);

/** Turned so that `value` is on top. */
function dieRotation(value: number, yaw: number): THREE.Quaternion {
  return new THREE.Quaternion()
    .setFromAxisAngle(UP, yaw)
    .multiply(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...models.DIE_FACES[value]), UP)
    );
}

function Die({ value, rollId, index, waiting }: {
  value: number;
  rollId: string | null;
  index: number;
  waiting: boolean;
}) {
  const ref = useRef<THREE.Group>(null);
  const shown = useRef({ id: rollId, start: -1, yaw: 0.35 - index * 0.8, value });
  const side = index ? 1 : -1;
  useFrame(({ clock }) => {
    const g = ref.current;
    if (!g) return;
    if (rollId && shown.current.id !== rollId) {
      shown.current = { id: rollId, start: clock.elapsedTime, yaw: Math.random() * 1.4 - 0.7, value };
    }
    const s = shown.current;
    // index 1 lands a moment later
    const t = s.start < 0 ? 1 : clamp01(((clock.elapsedTime - s.start) * 1000 - index * 90) / (DICE_MS - 200));
    const left = 1 - t;
    const e = easeOut(t);
    const idle = waiting && t === 1 ? Math.abs(Math.sin(clock.elapsedTime * 3 + index)) * 0.12 : 0;
    g.position.set(
      side * 0.38 - left * left * 3.2,
      0.27 + Math.abs(Math.cos(t * Math.PI * 2.5)) * left * left * 3 + idle,
      side * 0.1 + left * left * 1.6
    );
    g.quaternion
      .copy(dieRotation(s.value, s.yaw))
      .multiply(
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0.6, 0.3 * side, 0.74).normalize(),
          (1 - e) * Math.PI * 7
        )
      );
  });
  const red = index === 0;
  return (
    <group ref={ref}>
      <mesh geometry={DIE} castShadow>
        <meshStandardMaterial color={red ? '#f0563d' : '#fffaf0'} roughness={0.3} />
      </mesh>
      <mesh geometry={cached(`pips${red}`, () => models.diePips(red ? '#ffffff' : '#274060'))} material={land} />
    </group>
  );
}

function Dice({ position, roll, canRoll, onRoll }: {
  position: Point;
  roll: Board3DProps['roll'];
  canRoll: boolean;
  onRoll: () => void;
}) {
  const { events, hover } = useHover();
  const raft = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (raft.current) raft.current.position.y = position[1] + Math.sin(clock.elapsedTime * 1.1) * 0.025;
  });
  return (
    <group ref={raft} position={position}>
      <mesh geometry={cached('raft', models.diceRaft)} material={land} receiveShadow castShadow />
      <Die index={0} value={roll?.die1 ?? 3} rollId={roll?.id ?? null} waiting={canRoll} />
      <Die index={1} value={roll?.die2 ?? 4} rollId={roll?.id ?? null} waiting={canRoll} />
      {canRoll && (
        <>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
            <ringGeometry args={[0.78, 0.9, 40]} />
            <meshBasicMaterial color={hover ? '#ffffff' : '#ffd23f'} toneMapped={false} />
          </mesh>
          <mesh position={[0, 0.3, 0]} onClick={(e) => isClick(e) && onRoll()} {...events}>
            <cylinderGeometry args={[1, 1, 0.8, 10]} />
            {HIDDEN}
          </mesh>
        </>
      )}
    </group>
  );
}

// ---------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------

function Clock() {
  useFrame(({ clock }) => {
    time.value = clock.elapsedTime;
  });
  return null;
}

function Scene(props: Board3DProps) {
  const { tiles, buildings, roads, ports, robberLocation, playerColors, roll } = props;
  const live = useIsLive();
  const shape = tiles.map((t) => t.id).join(' ');
  // The outline only changes when a new board is dealt
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const { center, radius } = useMemo(() => islandBounds(tiles.map((t) => t.coord)), [shape]);

  useMemo(() => {
    for (const port of ports) {
      const [px, , pz] = edgePoint(port.edge as EdgeCoord);
      const nearest = tiles.find((t) => {
        const [x, , z] = hexPoint(t.coord);
        return Math.hypot(x - px, z - pz) < 0.95;
      });
      if (nearest) portLands.set(port, nearest.coord);
    }
  }, [ports, tiles]);

  const total = roll ? roll.die1 + roll.die2 : 0;
  const color = playerHex(props.currentPlayerColor);
  const view = props.view ?? TILTED;
  // Clear of the harbours: to the left of the island, or in front of it on narrow screens
  const narrow = useThree(({ size }) => size.width - (props.insetRight ?? 0) < size.height);
  const diceAngle = narrow ? 1.1 : 0.6;
  const dice: Point = [
    center[0] - Math.cos(diceAngle) * radius * 1.34,
    SEA_LEVEL + 0.12,
    center[2] + Math.sin(diceAngle) * radius * 1.34,
  ];
  const lightTarget = useMemo(() => new THREE.Object3D(), []);
  lightTarget.position.set(...center);
  const reach = radius * 1.5;

  return (
    <>
      <Clock />
      <MetalSky />
      <CameraRig
        view={view}
        zoom={props.zoom ?? 1}
        center={center}
        radius={radius}
        insetRight={props.insetRight ?? 0}
        insetBottom={props.insetBottom ?? 0}
      />
      <color attach="background" args={['#8fdcf0']} />
      <hemisphereLight args={['#f4fbff', '#e8c58c', 1.25]} />
      <primitive object={lightTarget} />
      <directionalLight
        castShadow
        color="#fff0d0"
        intensity={2.5}
        position={[center[0] - radius * 0.9, radius * 1.8, center[2] + radius * 0.5]}
        target={lightTarget}
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0006}
        shadow-normalBias={0.03}
        shadow-camera-left={-reach}
        shadow-camera-right={reach}
        shadow-camera-top={reach}
        shadow-camera-bottom={-reach}
        shadow-camera-far={radius * 5}
      />

      <Sea />
      <Shallows tiles={tiles} />
      <Clouds radius={radius} />

      {tiles.map((tile) => (
        <Tile
          key={shape + tile.id}
          tile={tile}
          delay={150 + Math.hypot(hexPoint(tile.coord)[0] - center[0], hexPoint(tile.coord)[2] - center[2]) * 130}
          rollId={tile.number === total && roll ? roll.id : null}
          robbed={robberLocation?.q === tile.coord.q && robberLocation?.r === tile.coord.r}
        />
      ))}
      {ports.map((port) => (
        <Harbour key={port.id} port={port} />
      ))}
      {roads.map((road) => {
        const c = playerHex(playerColors[road.playerId]);
        return (
          <Piece
            kind="road"
            key={edgeKey(road.edge as EdgeCoord)}
            geometry={roadGeometry(c)}
            position={edgePoint(road.edge as EdgeCoord)}
            turn={edgeAngle(road.edge as EdgeCoord)}
            animate={live.current}
            color={c}
          />
        );
      })}
      {buildings.map((b) => {
        const c = playerHex(playerColors[b.playerId]);
        return (
          <Piece
            kind="building"
            key={`${vertexKey(b.vertex as VertexCoord)}${b.type}`}
            geometry={buildingGeometry(b.type, c)}
            position={vertexPoint(b.vertex as VertexCoord)}
            animate={live.current}
            color={c}
          />
        );
      })}
      {robberLocation && tiles.some((t) => t.hasRobber) && <Robber hex={robberLocation} />}

      {props.validSettlements.map((v) => (
        <VertexSpot key={`s${vertexKey(v)}`} vertex={v} type="settlement" color={color} quiet={props.quietSpots} onPick={props.onSettlement} />
      ))}
      {props.validCities.map((v) => (
        <VertexSpot key={`c${vertexKey(v)}`} vertex={v} type="city" color={color} quiet={props.quietSpots} onPick={props.onCity} />
      ))}
      {props.validRoads.map((e) => (
        <EdgeSpot key={edgeKey(e)} edge={e} color={color} quiet={props.quietSpots} onPick={props.onRoad} />
      ))}
      {props.validRobberHexes.map((h) => (
        <HexSpot key={`${h.q},${h.r}`} hex={h} onPick={props.onRobber} />
      ))}
      <Dice position={dice} roll={roll} canRoll={props.canRoll} onRoll={props.onRoll} />
    </>
  );
}

export default function Board3D(props: Board3DProps) {
  // Set before the pieces mount, since they decide on their first render
  setAnimationsOff(props.animations === false);
  return (
    <Canvas shadows dpr={[1, 1.75]} camera={{ fov: 34, near: 0.5, far: 90 }} style={{ touchAction: 'none' }}>
      <Scene {...props} />
    </Canvas>
  );
}

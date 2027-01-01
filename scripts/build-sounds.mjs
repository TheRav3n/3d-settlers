/**
 * The cartoon sounds of building a road, a settlement and a city. They follow
 * the animations in src/components/board3d/Board3D.tsx, so change the times
 * here when BUILD_MS, BLOWS, TOPPED_OUT, PLANK_MS or ROAD_PLANKS change there.
 */

const RATE = 44100;
const TAU = 2 * Math.PI;
/** Seconds until each plank lands, the hammer falls, and the finished house hops out */
const LAND = Array.from({ length: 7 }, (_, i) => i * 0.17 + 0.6 * 0.38);
const BLOWS = [0.2, 0.36, 0.52, 0.68].map((share) => share * 2.1);
const OUT = 0.74 * 2.1;

/** `hz` and `loud` say what the note does as the seconds go by */
function tone(seconds, hz, loud, warmth = 0.18) {
  const out = new Float64Array(Math.round(seconds * RATE));
  let phase = 0;
  return out.map((_, i) => {
    const t = i / RATE;
    phase += (TAU * hz(t)) / RATE;
    const wave = Math.sin(phase) + warmth * Math.sin(2 * phase) + warmth * 0.4 * Math.sin(3 * phase);
    return wave * loud(t) * Math.min(1, i / 60) * Math.min(1, (out.length - i) / 200);
  });
}

function layers(...parts) {
  const out = new Float64Array(Math.max(...parts.map(([sound]) => sound.length)));
  for (const [sound, gain] of parts) sound.forEach((v, i) => (out[i] += v * gain));
  return out;
}

/** The short scratch when wood meets wood */
function tick(rnd) {
  let low = 0;
  let lower = 0;
  return new Float64Array(Math.round(0.03 * RATE)).map((_, i) => {
    low += (rnd() * 2 - 1 - low) * 0.5;
    lower += (low - lower) * 0.05;
    return (low - lower) * Math.exp(-i / RATE / 0.003);
  });
}

/** A hollow "tok": the note drops as the wood lands */
const tok = (hz, rnd) =>
  layers(
    [tone(0.16, (t) => hz * (1 + 0.55 * Math.exp(-t / 0.008)), (t) => Math.exp(-t / 0.028)), 1],
    [tone(0.08, () => hz * 2.76, (t) => Math.exp(-t / 0.011), 0), 0.35],
    [tick(rnd), 0.8]
  );

/** A bubble popping out: the note shoots up */
const pop = (from, to, seconds) =>
  tone(
    seconds,
    (t) => from * (to / from) ** Math.min(1, t / (seconds * 0.7)),
    (t) => Math.sin(Math.PI * Math.min(1, t / seconds)) ** 0.6,
    0.1
  );

/** Wobbles until it stands still, like the house on the board */
const boing = (hz, seconds, deep) =>
  tone(
    seconds,
    (t) => hz * (1 + deep * Math.sin((t / seconds) * Math.PI * 6) * (1 - t / seconds) + 0.25 * Math.exp(-t / 0.03)),
    (t) => Math.exp(-t / (seconds * 0.3)),
    0.3
  );

const ding = (hz) =>
  layers([tone(0.5, () => hz, (t) => Math.exp(-t / 0.12), 0), 1], [tone(0.2, () => hz * 2.76, (t) => Math.exp(-t / 0.04), 0), 0.25]);

/** Puts sounds after each other, [when, sound, loudness], with a little room around them */
function place(seconds, parts) {
  const dry = new Float64Array(Math.round(seconds * RATE));
  for (const [at, sound, gain] of parts) {
    const start = Math.round(at * RATE);
    for (let i = 0; i < sound.length && start + i < dry.length; i++) dry[start + i] += sound[i] * gain;
  }
  const out = dry.slice();
  for (const [ms, gain] of [[11, 0.13], [19, 0.1], [31, 0.07], [47, 0.045], [68, 0.03]]) {
    const late = Math.round((ms * RATE) / 1000);
    let soft = 0;
    for (let i = late; i < out.length; i++) {
      soft += (dry[i - late] - soft) * 0.3;
      out[i] += soft * gain;
    }
  }
  return out.map((v, i) => v * Math.min(1, (out.length - i) / (0.06 * RATE)));
}

/** Two half notes up for every plank or blow */
const up = (i) => 2 ** ((i * 2) / 12);

export const road = (rnd) =>
  place(
    LAND.at(-1) + 0.35,
    LAND.flatMap((t, i) => [
      [t, tok(430 * up(i), rnd), 0.8 + 0.06 * i],
      [t + 0.085, tok(560 * up(i), rnd), 0.14],
    ])
  );

const house = (hz, rnd, wobble) => [
  [0.03, pop(hz * 0.55, hz * 1.5, 0.24), 0.16],
  ...BLOWS.flatMap((t, i) => [
    [t, tok(hz * up(i), rnd), 0.85],
    [t + 0.035, pop(hz * 0.8 * up(i), hz * 1.9 * up(i), 0.1), 0.26 + 0.05 * i],
  ]),
  [OUT, pop(hz * 0.9, hz * 2.6, 0.08), 0.9],
  [OUT + 0.06, ...wobble],
];

export const settlement = (rnd) => place(2.25, house(390, rnd, [boing(390 * 0.95, 0.5, 0.26), 0.6]));

/** The same house, only bigger, with a glint at the end */
export const city = (rnd) =>
  place(2.6, [
    ...house(290, rnd, [boing(290 * 0.95, 0.62, 0.3), 0.75]),
    ...BLOWS.map((t) => [t, tok(150, rnd), 0.6]),
    [OUT, tok(130, rnd), 0.9],
    ...[1568, 2093, 2637].map((hz, i) => [OUT + 0.16 + i * 0.075, ding(hz), 0.22]),
  ]);

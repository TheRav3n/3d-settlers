/**
 * Makes the sounds of the game out of wood, bells, cards and drums. The only
 * recording is the witch: "Witch Cackle" from opengameart.org (CC0).
 *
 * Run `node scripts/make-sounds.mjs` after changing one (needs ffmpeg).
 */

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RATE = 44100;
const OUT = fileURLToPath(new URL('../public/assets/sounds/', import.meta.url));

/** The same "random" numbers every time, so a file only changes with its recipe */
function dice(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mix = (a, b, t) => a + (b - a) * t;
const silence = (seconds) => new Float64Array(Math.round(seconds * RATE));
const add = (to, from, at, gain = 1) => {
  const start = Math.round(at * RATE);
  for (let i = 0; i < from.length && start + i < to.length; i++) to[start + i] += from[i] * gain;
};

/** Lets through only what is near `freq(t)` */
function band(input, freq, q) {
  const out = new Float64Array(input.length);
  let low = 0;
  let mid = 0;
  for (let i = 0; i < input.length; i++) {
    const g = Math.tan((Math.PI * freq(i / input.length)) / RATE);
    const k = 1 / q;
    const high = (input[i] - (k + g) * mid - low) / (1 + g * (g + k));
    const m = g * high + mid;
    const l = g * m + low;
    mid = g * high + m;
    low = g * m + l;
    out[i] = m * k;
  }
  return out;
}

const noise = (seconds, rnd) => silence(seconds).map(() => rnd() * 2 - 1);

/** Air rushing past: louder, then gone */
function swish(seconds, from, top, to, rnd, peak = 0.45) {
  const air = band(noise(seconds, rnd), (t) => (t < peak ? mix(from, top, t / peak) : mix(top, to, (t - peak) / (1 - peak))), 1.6);
  return air.map((v, i) => {
    const t = i / air.length;
    return v * Math.sin(Math.PI * Math.min(1, t < peak ? (t / peak) * 0.5 : 0.5 + ((t - peak) / (1 - peak)) * 0.5)) ** 2;
  });
}

/** A room around the sound, so it doesn't stop dead */
function echo(input, amount) {
  const out = Float64Array.from(input);
  for (const [ms, g] of [[43, 0.5], [71, 0.42], [97, 0.34], [131, 0.26]]) {
    const d = Math.round((ms / 1000) * RATE);
    const line = new Float64Array(input.length);
    for (let i = d; i < input.length; i++) {
      line[i] = input[i - d] + line[i - d] * g;
      out[i] += line[i] * amount * g;
    }
  }
  return out;
}

/** A card put down on a pile: a flick and a soft tap */
function card(seed, pitch) {
  const rnd = dice(seed);
  const out = silence(0.16);
  add(out, swish(0.07, 2200 * pitch, 5200 * pitch, 3000 * pitch, rnd, 0.7), 0, 1);
  const tap = band(noise(0.08, rnd), () => 900 * pitch, 2).map((v, i) => v * Math.exp(-i / (0.011 * RATE)));
  add(out, tap, 0.055, 3);
  return out;
}

function snatch() {
  const rnd = dice(21);
  const out = silence(0.42);
  add(out, swish(0.24, 700, 4200, 2400, rnd, 0.75), 0, 1.2);
  add(out, card(22, 1.15), 0.2, 1);
  return echo(out, 0.12);
}

/** Two wooden notes going down */
function undo() {
  const out = silence(0.42);
  for (const [at, hz] of [[0, 659], [0.1, 494]]) {
    const knock = silence(0.3).map((_, i) => {
      const t = i / RATE;
      const ring = Math.sin(2 * Math.PI * hz * t) + 0.35 * Math.sin(2 * Math.PI * hz * 3.9 * t) * Math.exp(-t * 60);
      return ring * Math.exp(-t * 17) * Math.min(1, t * 700);
    });
    add(out, knock, at);
  }
  return out;
}

/** Something struck: each part is [times the note, loudness, how fast it dies] */
function struck(hz, seconds, parts) {
  return silence(seconds).map((_, i) => {
    const t = i / RATE;
    const ring = parts.reduce((sum, [ratio, gain, decay]) => sum + gain * Math.exp(-t * decay) * Math.sin(2 * Math.PI * hz * ratio * t), 0);
    return ring * Math.min(1, t * 900);
  });
}

const NOTE = { C4: 262, E4: 330, G4: 392, A4: 440, C5: 523, D5: 587, E5: 659, G5: 784, A5: 880, C6: 1047, E6: 1319, G6: 1568 };
const marimba = (note, ring = 1) => struck(NOTE[note], 0.9 * ring, [[1, 1, 7 / ring], [3.93, 0.28, 22], [9.2, 0.07, 55]]);
const bell = (note, ring = 1) => struck(NOTE[note], 1.2 * ring, [[1, 1, 4.5 / ring], [2.76, 0.3, 9], [5.4, 0.12, 18]]);

/** Wood on wood */
function knock(hz, rnd, hard = 1) {
  const out = struck(hz, 0.22, [[1, 1, 34], [2.57, 0.55, 52], [4.3, 0.25, 80]]);
  add(out, band(noise(0.03, rnd), () => 2600, 0.9).map((v, i) => v * Math.exp(-i / (0.004 * RATE))), 0, 0.9 * hard);
  return out;
}

/** A skin drum: the note falls as it fades */
const drum = (hz) => {
  let phase = 0;
  return silence(0.5).map((_, i) => {
    const t = i / RATE;
    phase += (2 * Math.PI * hz * (1 + 0.7 * Math.exp(-t * 28))) / RATE;
    return Math.sin(phase) * Math.exp(-t * 9) * Math.min(1, t * 600);
  });
};

/** Puts sounds after each other: [when, sound, loudness] */
function play(seconds, parts, room = 0.1) {
  const out = silence(seconds);
  for (const [at, sound, gain = 1] of parts) add(out, sound, at, gain);
  return room ? echo(out, room) : out;
}

/** Two dice tumbling over a wooden tray: quick and loud, then slower and softer */
function roll(seed) {
  const rnd = dice(seed);
  const parts = [];
  for (const start of [0, 0.035 + rnd() * 0.03]) {
    let at = start;
    let gap = 0.05 + rnd() * 0.02;
    for (let hit = 0; hit < 8; hit++) {
      const loud = 0.9 * 0.8 ** hit * (0.7 + rnd() * 0.5);
      parts.push([at, knock(1250 + rnd() * 900, rnd, 1.6), loud * 0.7], [at, knock(250 + rnd() * 70, rnd, 0.3), loud]);
      at += gap * (0.75 + rnd() * 0.5);
      gap *= 1.16;
    }
  }
  return play(0.95, parts, 0.08);
}

const wood = dice(5);
const hammer = (times, hz) => times.map((t, i) => [t, knock(hz * (1 + 0.05 * i), wood, 1.2), 0.75 + 0.12 * i]);
const tune = (make, step, notes, ring) => notes.map((note, i) => [i * step, make(note, ring)]);
const later = (seconds, parts) => parts.map(([at, ...rest]) => [at + seconds, ...rest]);

function save(name, samples, peakDb) {
  const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const level = 10 ** (peakDb / 20) / peak;
  const fade = 0.03 * RATE;
  const pcm = Buffer.alloc(samples.length * 2);
  samples.forEach((v, i) => pcm.writeInt16LE(Math.round(v * level * Math.min(1, (samples.length - i) / fade) * 32767), i * 2));
  execFileSync(
    'ffmpeg',
    ['-v', 'error', '-y', '-f', 's16le', '-ar', RATE, '-ac', 1, '-i', '-', '-b:a', '96k', '-bitexact', `${OUT}sfx_${name}.mp3`].map(String),
    { input: pcm }
  );
}

for (const n of [1, 2, 3, 4]) save(`dice_roll_${n}`, roll(30 + n), -8);
save('road_place', play(0.5, hammer([0, 0.13], 300)), -10);
save('settlement_place', play(1, [...hammer([0, 0.12, 0.24], 380), [0.36, marimba('G4')], [0.36, marimba('C5'), 0.6]]), -10);
save('city_place', play(1.5, [...hammer([0, 0.1, 0.2, 0.3], 330), ...later(0.42, tune(marimba, 0.08, ['C5', 'E5', 'G5'], 1.3)), [0.42, drum(95), 0.8]]), -9);

save('your_turn', play(1.1, tune(bell, 0.13, ['G5', 'C6'])), -13);
save('timer_warning', play(0.6, [[0, knock(980, wood)], [0.25, knock(740, wood)]]), -12);
save('discard', play(0.9, [[0, drum(120)], [0.12, swish(0.2, 2600, 1800, 600, dice(41)), 0.9], [0.3, marimba('E4')], [0.3, card(42, 0.9), 0.8]]), -10);

save('trade_proposed', play(0.8, tune(marimba, 0.11, ['E5', 'G5'], 0.7)), -14);
save('trade_accepted', play(1, [[0, card(51, 1)], [0.09, card(52, 1.1)], ...later(0.14, tune(marimba, 0.09, ['G5', 'C6'], 0.8))]), -12);

save('devcard_bought', play(1.2, [[0, swish(0.16, 1800, 4200, 2600, dice(61))], [0.13, card(62, 1)], ...later(0.16, tune(bell, 0.07, ['E5', 'A5'], 0.8).map(([t, b]) => [t, b, 0.5]))]), -13);
save('devcard_used', play(1.3, [[0, card(63, 0.9)], ...later(0.06, tune(bell, 0.09, ['C5', 'G5', 'C6'], 0.8).map(([t, b]) => [t, b, 0.6]))]), -12);
save('year_of_plenty', play(1.6, tune(marimba, 0.07, ['C5', 'D5', 'E5', 'G5', 'A5', 'C6', 'E6'])), -12);
save('monopoly', play(1.6, [[0, drum(85)], ...later(0.1, ['G6', 'E6', 'C6', 'G5', 'E5', 'C5'].map((n, i) => [i * 0.07, bell(n, 0.4), 0.55])), [0.55, drum(70)]]), -10);
const STEEL = [[1, 1, 7], [1.51, 0.8, 9], [2.35, 0.7, 11], [3.77, 0.5, 15], [5.1, 0.35, 20]];
save('knight', play(1, [[0, swish(0.22, 2400, 6500, 5200, dice(71), 0.8), 0.7], [0.17, struck(1180, 0.8, STEEL), 0.4], [0.17, knock(420, wood), 0.5]], 0.14), -11);

save('achievement', play(1.3, tune(bell, 0.12, ['C5', 'E5', 'G5'])), -13);
save('longest_road', play(1.9, [...[0, 0.11, 0.28, 0.39, 0.56, 0.67].map((t, i) => [t, knock(i % 2 ? 460 : 360, wood, 0.5), 0.8]), ...later(0.78, tune(bell, 0.12, ['C5', 'G5', 'C6']))]), -11);
save('largest_army', play(1.9, [...[0, 0.18, 0.27, 0.36, 0.54].map((t) => [t, drum(110)]), ...later(0.7, tune(bell, 0.12, ['G4', 'C5', 'G5']))]), -10);
save('game_start', play(1.8, [[0, drum(90)], ...tune(marimba, 0.1, ['C5', 'E5', 'G5', 'C6'], 1.3), [0.4, drum(120), 0.7]]), -10);
save('victory', play(3.4, [
  ...tune(bell, 0.14, ['G4', 'C5', 'E5']), [0.42, bell('G5', 1.4)], [0.7, bell('E5')], [0.84, bell('G5', 2)], [0.84, bell('C6', 2), 0.9], [0.84, bell('E5', 2), 0.7],
  ...[0, 0.42, 0.84].map((t) => [t, drum(95), 0.9]),
], 0.14), -8);

save('click', play(0.08, [[0, knock(1500, wood, 0.6)]], 0), -20);
save('error', play(0.6, [[0, marimba('E4', 0.5)], [0.12, marimba('C4', 0.6)]]), -13);
save('chat_message', play(0.5, [[0, marimba('A5', 0.5)]]), -16);
save('player_joined', play(0.8, tune(marimba, 0.1, ['C5', 'G5'], 0.7)), -14);
save('player_left', play(0.8, tune(marimba, 0.1, ['G5', 'C5'], 0.7)), -15);
save('card_1', card(11, 1), -15);
save('card_2', card(12, 1.12), -15);
save('card_3', card(13, 0.9), -15);
save('card_snatch', snatch(), -11);
save('undo', undo(), -14);

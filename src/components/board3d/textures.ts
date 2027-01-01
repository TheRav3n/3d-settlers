/** Number coins and harbour signs, drawn on a canvas. */

import * as THREE from 'three';
import type { PortType } from '@/types/board';

const SIZE = 256;
const cache = new Map<string, THREE.CanvasTexture>();

function draw(key: string, paint: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const known = cache.get(key);
  if (known) return known;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext('2d')!;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  paint(context);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  cache.set(key, texture);
  return texture;
}

function disc(c: CanvasRenderingContext2D, radius: number, color: string) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(SIZE / 2, SIZE / 2, radius, 0, Math.PI * 2);
  c.fill();
}

const FONT = '"Baloo 2", "Trebuchet MS", system-ui, sans-serif';

export const numberTexture = (n: number) =>
  draw(`n${n}`, (c) => {
    const hot = n === 6 || n === 8;
    disc(c, 126, hot ? '#f0563d' : '#274060');
    disc(c, 108, '#fffaf0');
    c.fillStyle = hot ? '#e0432b' : '#274060';
    c.font = `800 122px ${FONT}`;
    c.fillText(String(n), SIZE / 2, SIZE / 2 - 10);
    const pips = 6 - Math.abs(7 - n);
    for (let i = 0; i < pips; i++) {
      c.beginPath();
      c.arc(SIZE / 2 + (i - (pips - 1) / 2) * 20, 194, 7, 0, Math.PI * 2);
      c.fill();
    }
  });

export const hiddenTexture = () =>
  draw('hidden', (c) => {
    disc(c, 126, '#5f7390');
    disc(c, 108, '#fffaf0');
    c.fillStyle = '#5f7390';
    c.font = `800 160px ${FONT}`;
    c.fillText('?', SIZE / 2, SIZE / 2 + 8);
  });

export const PORT_STYLE: Record<PortType, { color: string; icon: string }> = {
  generic: { color: '#5b6cf0', icon: '⚓' },
  brick: { color: '#d9774f', icon: '🧱' },
  lumber: { color: '#3f8f5b', icon: '🪵' },
  ore: { color: '#747f96', icon: '🪨' },
  grain: { color: '#e3a92f', icon: '🌾' },
  wool: { color: '#7fc255', icon: '🐑' },
};

export const portTexture = (type: PortType, ratio: number) =>
  draw(`p${type}${ratio}`, (c) => {
    const style = PORT_STYLE[type] ?? PORT_STYLE.generic;
    disc(c, 124, '#fffaf0');
    disc(c, 110, style.color);
    c.font = `86px ${FONT}`;
    c.fillStyle = '#ffffff';
    c.fillText(style.icon, SIZE / 2, 92);
    c.font = `800 74px ${FONT}`;
    c.fillText(`${ratio}:1`, SIZE / 2, 176);
  });

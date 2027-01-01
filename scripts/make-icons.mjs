/**
 * Draws the pieces, icons and resource cards used by the menus, in the style of
 * the start page logo: flat facets with light from the upper left.
 *
 * Run `node scripts/make-icons.mjs` after changing a drawing or a player colour.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const OUT = new URL('../public/assets/', import.meta.url);
for (const folder of ['buildings', 'cards', 'dice', 'icons', 'pieces', 'tiles']) mkdirSync(new URL(folder, OUT), { recursive: true });
const save = (path, size, body) =>
  writeFileSync(
    new URL(path, OUT),
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size[0]}" height="${size[1]}" viewBox="0 0 ${size[0]} ${size[1]}">${body.replace(/\n\s*/g, '')}</svg>\n`
  );

const mix = (a, b, t) => {
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [rgb(a), rgb(b)];
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
};
const light = (c, t) => mix(c, '#ffffff', t);
const dark = (c, t) => mix(c, '#14243d', t);

/** Gold, silver and bronze get a band of light across every face */
const common = readFileSync(new URL('../src/types/common.ts', import.meta.url), 'utf8');
const METALS = Object.fromEntries([...common.matchAll(/^\s+(\w+): \['(#\w{6})', '(#\w{6})', '(#\w{6})'\],$/gm)].map(([, name, ...tones]) => [name, tones]));
if (Object.keys(METALS).length !== 3) throw new Error('Could not read the metals');
const metallic = (drawing, [low, body, high]) => {
  const bands = [];
  const painted = drawing.replace(/fill="(#\w{6})"/g, (all, fill) => {
    const tones = { [body]: [0.15, 0.75], [light(body, 0.35)]: [0.5, 1], [light(body, 0.4)]: [0.5, 1], [light(body, 0.22)]: [0.35, 0.9], [dark(body, 0.35)]: [-0.6, 0.1], [dark(body, 0.3)]: [-0.5, 0.15], [dark(body, 0.28)]: [-0.4, 0.2], [dark(body, 0.48)]: [-0.9, -0.3] }[fill];
    if (!tones) return all;
    const tone = (t) => (t < 0 ? mix(body, low, -t) : mix(body, high, t));
    const id = 'm' + bands.length;
    const [from, to] = tones.map(tone);
    bands.push(`<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="0.6"><stop stop-color="${mix(from, low, 0.25)}"/><stop offset=".34" stop-color="${from}"/><stop offset=".5" stop-color="${to}"/><stop offset=".62" stop-color="${from}"/><stop offset="1" stop-color="${mix(from, low, 0.45)}"/></linearGradient>`);
    return `fill="url(#${id})"`;
  });
  return `<defs>${bands.join('')}</defs>${painted}`;
};

/** A pale edge around the whole drawing, so every colour shows on every background. */
const edged = (d, body, width = 7) =>
  `<path d="${d}" fill="#fffaf0" stroke="#fffaf0" stroke-width="${width}" stroke-linejoin="round"/>${body}`;
const p = (d, fill, more = '') => `<path d="${d}" fill="${fill}" ${more}/>`;

const WALL = '#f7ead2';
const WALL_SHADE = '#d6bf9b';
const WOOD = '#5f3d28';
const LAMP = '#ffd06b';

function house(c) {
  return `
    ${p('M12 47L30 25L49 53V86L12 75Z', WALL)}
    ${p('M49 53L85 43V74L49 86Z', WALL_SHADE)}
    ${p('M12 69L49 80V86L12 75ZM49 80L85 68V74L49 86Z', '#8c8478')}
    ${p('M23 78V61Q29 56 36 65V82Z', WOOD)}
    ${p('M57 61L66 58.4V68L57 70.8ZM72 56.6L80 54.2V63.6L72 66.2Z', LAMP, `stroke="${WOOD}" stroke-width="2"`)}
    ${p('M29 20L66 11L90 43L51 57Z', c)}
    ${p('M29 20L66 11L70 16.4L33 25.6Z', light(c, 0.35))}
    ${p('M41 38L78 27.6M46 47L84 35.6', 'none', `stroke="${dark(c, 0.3)}" stroke-width="2"`)}
    ${p('M29 20L6 48L11 52L29.6 30L46 57L51 57Z', dark(c, 0.35))}`;
}
const HOUSE_EDGE = 'M29 20L66 11L90 43L85 45V74L49 86L12 75V52L6 48Z';

const settlement = (c) => edged(HOUSE_EDGE, house(c));

function city(c) {
  const tower = `
    ${p('M12 40L27 45V84L12 78Z', WALL)}
    ${p('M27 45L43 40V79L27 84Z', WALL_SHADE)}
    ${p('M16.5 50L22 52V61L16.5 59Z', LAMP, `stroke="${WOOD}" stroke-width="1.6"`)}
    ${p('M26 13L7 41L27 48Z', light(c, 0.22))}
    ${p('M26 13L47 40L27 48Z', dark(c, 0.3))}`;
  const hall = `<g transform="translate(30 28) scale(.7)">${house(c)}</g>`;
  return `
    ${edged('M26 13L7 41L12 43V78L27 84L43 79V44L47 40Z', '')}
    <g transform="translate(30 28) scale(.7)">${edged(HOUSE_EDGE, '', 10)}</g>
    ${tower}${hall}`;
}

function road(c) {
  const planks = [0.17, 0.34, 0.5, 0.67, 0.84]
    .map((t) => `M${10 + 54 * t} ${62 - 46 * t}L${32 + 54 * t} ${75 - 46 * t}`)
    .join('');
  return edged(
    'M10 62L64 16L86 29V40L32 86L10 73Z',
    `${p('M10 62L64 16L86 29L32 75Z', c)}
     ${p('M10 62L64 16L68 18.4L14 64.4Z', light(c, 0.4))}
     ${p(planks, 'none', `stroke="${dark(c, 0.35)}" stroke-width="3"`)}
     ${p('M32 75L86 29V40L32 86Z', dark(c, 0.3))}
     ${p('M10 62L32 75V86L10 73Z', dark(c, 0.48))}`
  );
}

const SWORD = `
  ${p('M-4 -40L0 -48L4 -40V10H-4Z', '#dfe7f0')}${p('M0 -48L4 -40V10H0Z', '#9fb0c4')}
  ${p('M-13 9H13V15H-13Z', '#f2b632')}${p('M-3.5 15H3.5V28H-3.5Z', WOOD)}
  <circle cy="31" r="5" fill="#f2b632"/>`;

const knight = (c) => {
  const shield = 'M48 10Q64 20 82 20V46Q80 74 48 88Q16 74 14 46V20Q32 20 48 10Z';
  return edged(
    shield,
    `${p(shield, c)}${p('M48 10Q64 20 82 20V46Q80 74 48 88Z', dark(c, 0.28))}
     <g transform="translate(48 53) scale(.72)">${SWORD}</g>`
  );
};

const colors = [
  ...common.matchAll(
    /^\s+(\w+): \{ name: '[^']+', hex: '(#\w{6})' \}/gm
  ),
];
if (colors.length !== 12) throw new Error('Could not read the player colours');
for (const [, name, hex] of colors) {
  // Pure black would lose all its facets
  const c = name === 'black' ? '#3a3f4a' : (METALS[name]?.[1] ?? hex.toLowerCase());
  const finish = (drawing) => (METALS[name] ? metallic(drawing, METALS[name]) : drawing);
  save(`buildings/settlement_${name}.svg`, [96, 96], finish(settlement(c)));
  save(`buildings/city_${name}.svg`, [96, 96], finish(city(c)));
  save(`buildings/road_${name}.svg`, [96, 96], finish(road(c)));
  save(`pieces/knight_level1_active_${name}.svg`, [96, 96], finish(knight(c)));
}

// --- Icons -------------------------------------------------------------------

save('icons/icon_largest_army.svg', [96, 96], `
  <g transform="translate(46 54) rotate(-42) scale(1.12)">${SWORD}</g>
  <g transform="translate(50 54) rotate(42) scale(1.12)">${SWORD}</g>`);

const BEND = 'M20 90C20 60 78 66 74 42C71 26 40 32 40 8';
save('icons/icon_longest_road.svg', [96, 96], `
  ${p(BEND, 'none', 'stroke="#a8834b" stroke-width="28"')}
  ${p(BEND, 'none', 'stroke="#efe0b9" stroke-width="21"')}
  ${p(BEND, 'none', 'stroke="#c08d2c" stroke-width="4.5" stroke-dasharray="11 9"')}`);

const CLOAK = 'M48 8C30 14 28 32 30 42C18 52 14 70 12 88H84C82 70 78 52 66 42C68 32 66 14 48 8Z';
save('icons/icon_robber.svg', [96, 96], edged(CLOAK, `
  ${p(CLOAK, '#4a3b63')}
  ${p('M48 8C66 14 68 32 66 42C78 52 82 70 84 88H48Z', '#33274a')}
  ${p('M48 22C37 25 35 38 39 47Q48 54 57 47C61 38 59 25 48 22Z', '#191226')}
  <circle cx="43.5" cy="37" r="3.2" fill="#ffd23f"/><circle cx="52.5" cy="37" r="3.2" fill="#ffd23f"/>
  ${p('M28 52Q48 66 68 52L70 60Q48 74 26 60Z', '#8b5cd6')}`));

const TROPHY = `
  ${p('M28 18H12Q12 44 34 46M68 18H84Q84 44 62 46', 'none', 'stroke="#e0a21f" stroke-width="7"')}
  ${p('M42 50H54V72H42Z', '#c4851a')}${p('M28 72H68V86H28Z', '#7a4f32')}${p('M48 72H68V86H48Z', '#5b3823')}
  ${p('M26 10H70V34Q68 58 48 58Q28 58 26 34Z', '#ffd23f')}
  ${p('M48 10H70V34Q68 58 48 58Z', '#e8ae26')}${p('M26 10H70V17H26Z', '#ffe893')}`;
save('icons/icon_trophy.svg', [96, 96], TROPHY);

// --- Cards -------------------------------------------------------------------

const hexagon = (x, y, r) =>
  `M${[0, 1, 2, 3, 4, 5].map((i) => {
    const a = (i * Math.PI) / 3 - Math.PI / 2;
    return `${(x + Math.cos(a) * r).toFixed(1)} ${(y + Math.sin(a) * r).toFixed(1)}`;
  }).join('L')}Z`;

const card = ([top, rim, ground], body) => `
  <rect x="4" y="4" width="284" height="398" rx="44" fill="#fffaf0"/>
  <clipPath id="c"><rect x="22" y="22" width="248" height="362" rx="30"/></clipPath>
  <g clip-path="url(#c)">
    <rect width="292" height="406" fill="${top}"/>
    ${p('M0 0H292L0 250Z', rim, 'opacity=".55"')}
    ${p('M0 304Q90 262 170 290T292 276V406H0Z', ground)}
    ${body}
  </g>`;

const TIER = 'M0 -15C-2 -8 -6 -3 -10.5 0Q-8 .4 -7.2 -.4Q-6 2 -4.4 .8Q-2.6 3 0 1.6Q2.4 3.2 4.2 1Q6 2 7 -.2Q8.4 .5 10.5 0C6 -3 2 -8 0 -15Z';
const TIER_SHADE = 'M0 -15C.8 -9 -.6 -4 1 1.8Q2.8 2.8 4.2 1Q6 2 7 -.2Q8.4 .5 10.5 0C6 -3 2 -8 0 -15Z';
const pine = (x, y, s) => `
  <g transform="translate(${x} ${y}) scale(${s})">
    <ellipse cx="3" cy="2" rx="11" ry="2.6" fill="#173d29" opacity=".35"/>
    ${p('M-1.6 2L-1.2 -8H1.2L1.6 2Z', WOOD)}
    ${[[0, 1], [-7, 0.84], [-13.5, 0.66], [-19, 0.46]].map(([dy, k]) => `
      <g transform="translate(0 ${dy - 3}) scale(${k})">
        ${p(TIER, '#2f7a50')}${p(TIER_SHADE, '#1f5a3b')}
        ${p('M-.6 -12C-2.6 -7 -5.4 -3.4 -8.4 -.9C-5.6 -2 -2.6 -5 -.6 -12Z', '#57a274')}
      </g>`).join('')}
  </g>`;

const brick = (x, y) => `
  <g transform="translate(${x} ${y})">
    ${p('M0 0L62 -22L100 -6L38 18Z', '#e8906a')}
    ${p('M0 0L38 18V56L0 38Z', '#c35a38')}
    ${p('M38 18L100 -6V32L38 56Z', '#98402a')}
  </g>`;

const sheep = `
  <ellipse cx="146" cy="306" rx="92" ry="16" fill="#3f6d2a" opacity=".4"/>
  ${p('M104 250H122V304H104ZM168 250H186V304H168Z', '#3a3340')}
  ${[[96, 222, 38], [128, 190, 42], [172, 190, 42], [202, 222, 38], [172, 242, 40], [124, 244, 40]]
    .map(([x, y, r]) => `<circle cx="${x}" cy="${y + 6}" r="${r}" fill="#d3dbe2"/>`).join('')}
  ${[[96, 218, 36], [128, 186, 40], [170, 186, 40], [198, 218, 34], [160, 224, 44], [122, 228, 40]]
    .map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fffdf7"/>`).join('')}
  ${p('M52 176Q38 168 34 180Q42 192 56 188ZM110 172Q124 162 130 174Q122 188 108 186Z', '#2c2632')}
  ${p('M52 164Q82 142 112 164Q116 220 82 232Q48 220 52 164Z', '#453d4d')}
  <circle cx="82" cy="158" r="22" fill="#fffdf7"/><circle cx="62" cy="164" r="14" fill="#fffdf7"/><circle cx="102" cy="164" r="14" fill="#fffdf7"/>
  <circle cx="68" cy="192" r="6" fill="#fff"/><circle cx="96" cy="192" r="6" fill="#fff"/>`;

const ear = (x, lean, top) => `
  <g transform="translate(${x} 330) rotate(${lean})">
    ${p(`M-4 0H4V${top}H-4Z`, '#b07a22')}
    ${[0, 1, 2, 3, 4].map((i) => {
      const y = top + 8 + i * 24;
      return p(`M0 ${y}Q-26 ${y - 8} -24 ${y - 34}Q-2 ${y - 26} 0 ${y}Z`, '#fbe08f') +
        p(`M0 ${y}Q26 ${y - 8} 24 ${y - 34}Q2 ${y - 26} 0 ${y}Z`, '#d79a2b');
    }).join('')}
    ${p(`M0 ${top}Q-14 ${top - 20} 0 ${top - 44}Q14 ${top - 20} 0 ${top}Z`, '#f3c659')}
  </g>`;

const rocks = `
  <ellipse cx="150" cy="306" rx="108" ry="17" fill="#2c3547" opacity=".4"/>
  ${p('M44 298L62 214L110 158L168 142L214 190L246 262L240 302L148 318Z', '#8a96aa')}
  ${p('M110 158L168 142L156 206L94 226L62 214Z', '#dbe3ec')}
  ${p('M168 142L214 190L206 246L156 206Z', '#a9b5c5')}
  ${p('M156 206L206 246L148 318L94 226Z', '#76839a')}
  ${p('M206 246L214 190L246 262L240 302L148 318Z', '#4f5b70')}
  ${p('M116 268L130 252L146 266L136 286ZM196 214L206 204L214 218L204 230ZM80 240L92 236L92 254Z', '#ffd06b')}`;

save('cards/card_lumber.svg', [292, 406], card(['#7cc48f', '#a5dcb2', '#3d8453'],
  pine(84, 292, 6.6) + pine(212, 296, 6.2) + pine(146, 334, 8.6)));
save('cards/card_brick.svg', [292, 406], card(['#f0b48f', '#f9d2b7', '#b8623f'],
  brick(46, 262) + brick(142, 284) + brick(94, 212)));
save('cards/card_wool.svg', [292, 406], card(['#b5e08f', '#d3f0b6', '#6fae4a'], sheep));
save('cards/card_grain.svg', [292, 406], card(['#f8d778', '#fdebb0', '#cf982f'],
  ear(84, -12, -190) + ear(208, 12, -190) + ear(146, 0, -226)));
save('cards/card_ore.svg', [292, 406], card(['#b9c6d8', '#dbe4ee', '#69768c'], rocks));

const back = ([top, rim, line], body) => `
  <rect x="4" y="4" width="284" height="398" rx="44" fill="#fffaf0"/>
  <rect x="22" y="22" width="248" height="362" rx="30" fill="${top}"/>
  ${p('M52 22H240Q258 22 266 32L22 262V52Q22 22 52 22Z', rim, 'opacity=".45"')}
  ${p(hexagon(146, 203, 98), 'none', `stroke="${line}" stroke-width="12"`)}
  ${body}`;
save('cards/card_rescardback.svg', [292, 406], back(['#2f6fdb', '#6fa3f2', '#a9c9fb'],
  [['#8fc765', 146, 166], ['#e9b949', 114, 221], ['#e08a62', 178, 221]]
    .map(([c, x, y]) => p(hexagon(x, y, 35), c, 'stroke="#fffaf0" stroke-width="5"')).join('')));
const STAR = `M${Array.from({ length: 10 }, (_, i) => {
  const a = (i * Math.PI) / 5 - Math.PI / 2;
  const r = i % 2 ? 27 : 64;
  return `${(146 + Math.cos(a) * r).toFixed(1)} ${(205 + Math.sin(a) * r).toFixed(1)}`;
}).join('L')}Z`;
const devBack = back(['#7a4fc9', '#a98be6', '#cdb8f5'], p(STAR, '#ffd23f', 'stroke="#ffd23f" stroke-width="10" stroke-linejoin="round"'));
save('cards/card_devcardback.svg', [292, 406], devBack);
save('icons/icon_buy_dev_card.svg', [292, 406], devBack);

const on = (x, y, s, body, turn = 0) => `<g transform="translate(${x} ${y}) rotate(${turn}) scale(${s})">${body}</g>`;
const mini = ([ground, rim], body) => `
  <rect x="-54" y="-76" width="108" height="152" rx="18" fill="${ground}" stroke="#fffaf0" stroke-width="9"/>
  ${p('M-48 -60Q-48 -70 -38 -70H40L-48 44Z', rim, 'opacity=".5"')}${body}`;
// Two cards changing places
const swap = (c) => edged('M49 9Q74 7 77 25L87 24L72 42L57 27L66 26Q64 19 49 21Z',
  p('M49 9Q74 7 77 25L87 24L72 42L57 27L66 26Q64 19 49 21Z', c) + p('M49 9Q74 7 77 25L87 24L72 42L71.5 25.5Q69 13 49 15Z', dark(c, 0.25)), 6);
save('icons/icon_trade.svg', [96, 96], `
  ${on(28, 37, 0.42, mini(['#4f9a67', '#8fcaa0'], on(0, 52, 4.1, pine(0, 0, 1))), -8)}
  ${on(68, 59, 0.42, mini(['#f0b48f', '#f9d2b7'], on(-46, 14, 0.92, brick(0, 0))), -8)}
  ${swap('#ffd23f')}<g transform="rotate(180 48 48)">${swap('#ffd23f')}</g>`);
const CROWN = 'M-84 62L-98 -40L-46 6L0 -74L46 6L98 -40L84 62Z';
save('cards/card_dev_knight.svg', [292, 406], card(['#b9a2e8', '#d9cbf6', '#6b4bab'], on(36, 88, 2.3, knight('#d8453a'))));
save('cards/card_dev_roadBuilding.svg', [292, 406], card(['#9fd6ea', '#c9ebf5', '#4f9dbb'],
  on(58, 66, 1.85, road('#d98a4b')) + on(58, 172, 1.85, road('#d98a4b'))));
save('cards/card_dev_yearOfPlenty.svg', [292, 406], card(['#a9dc96', '#cdeebd', '#5a9a48'],
  on(106, 196, 1.12, mini(['#4f9a67', '#8fcaa0'], on(0, 52, 4.1, pine(0, 0, 1))), -12) +
  on(188, 222, 1.12, mini(['#9a5f1c', '#c98a35'], on(0, 62, 0.62, ear(0, 0, -150).replace('330', '0'))), 12)));
save('cards/card_dev_monopoly.svg', [292, 406], card(['#f2a08c', '#f9c8ba', '#b2493a'], on(146, 210, 1, `
  ${p(CROWN, '#ffd23f', 'stroke="#fffaf0" stroke-width="12" stroke-linejoin="round"')}${p(CROWN, '#ffd23f')}
  ${p('M0 -74L46 6L98 -40L84 62H0Z', '#e8ae26')}${p('M-84 62L-81 38H81L84 62Z', '#c4851a')}
  <circle cx="-98" cy="-44" r="13" fill="#ffe893"/><circle cy="-78" r="15" fill="#ffe893"/><circle cx="98" cy="-44" r="13" fill="#ffe893"/>
  <circle cx="-42" cy="50" r="8" fill="#5cc48f"/><circle cy="50" r="8" fill="#e5432f"/><circle cx="42" cy="50" r="8" fill="#6fa3f2"/>`)));
save('cards/card_dev_victoryPoint.svg', [292, 406], card(['#8fb7ef', '#bdd6f9', '#4673b8'], on(36, 92, 2.3, TROPHY)));

// --- Dice --------------------------------------------------------------------

const PIPS = { 1: [4], 2: [2, 6], 3: [2, 4, 6], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
for (const [name, face, pip] of [['dice_', '#fffdf7', '#14243d'], ['dice_red_', '#e5432f', '#fffdf7']])
  for (const [n, pips] of Object.entries(PIPS))
    save(`dice/${name}${n}.svg`, [96, 96], `
      <rect x="5" y="5" width="86" height="86" rx="15" fill="${face}" stroke="#2a3342" stroke-width="4"/>
      ${p('M20 9H76Q87 9 87 20L20 87Q9 87 9 76V20Q9 9 20 9Z', light(face, 0.5), 'opacity=".35"')}
      ${p('M9 72V76Q9 87 20 87H76Q87 87 87 76V72Q87 81 76 81H20Q9 81 9 72Z', dark(face, 0.25), 'opacity=".6"')}
      ${pips.map((i) => `<circle cx="${25 + (i % 3) * 23}" cy="${25 + Math.floor(i / 3) * 23}" r="9" fill="${pip}" stroke="${dark(name === 'dice_' ? pip : face, 0.35)}" stroke-width="1.5"/>`).join('')}`);

// --- Land for the flat board, which is shown on machines without 3D ----------

const land = ([ground, rim], body) => `
  <clipPath id="c">${p(hexagon(87, 100, 100), '#fff')}</clipPath>
  <g clip-path="url(#c)">
    <rect width="174" height="200" fill="${ground}"/>
    ${p('M0 0H174L0 150Z', rim, 'opacity=".5"')}
    ${body}
  </g>`;
const small = (x, y, s, body) => `<g transform="translate(${x} ${y}) scale(${s})">${body}</g>`;
save('tiles/tile_lumber.svg', [174, 200], land(['#3d8453', '#5fa673'],
  pine(54, 84, 2.6) + pine(118, 84, 2.6) + pine(86, 72, 2.9) + pine(34, 142, 2.5) + pine(140, 142, 2.5) + pine(87, 190, 2.3)));
save('tiles/tile_brick.svg', [174, 200], land(['#c8704a', '#e39a72'],
  small(34, 70, 0.55, brick(0, 0) + brick(96, 22) + brick(48, -48))));
save('tiles/tile_wool.svg', [174, 200], land(['#8cc763', '#b2dd8b'],
  small(44, 14, 0.3, sheep) + small(4, 74, 0.2, sheep) + small(112, 88, 0.2, sheep)));
save('tiles/tile_grain.svg', [174, 200], land(['#e0b04a', '#f6d587'],
  [[30, 84], [58, 76], [87, 70], [116, 76], [144, 84], [22, 168], [152, 168]]
    .map(([x, y]) => small(x, y - 330 * 0.36, 0.36, ear(0, 0, -150))).join('')));
save('tiles/tile_ore.svg', [174, 200], land(['#8492a8', '#b4c0d0'],
  small(20, -32, 0.45, rocks) + small(2, 66, 0.24, rocks) + small(104, 70, 0.24, rocks)));
const DUNES = p('M0 90Q50 62 96 84T174 76V112Q120 96 80 116T0 120Z', '#f2dca8') + p('M0 146Q60 118 110 142T174 136V200H0Z', '#d3b273');
save('tiles/tile_desert.svg', [174, 200], land(['#e2c68a', '#f3e0b4'], DUNES));
save('tiles/tile_gold.svg', [174, 200], land(['#cf982f', '#f3c659'], small(54, 20, 0.22, p(STAR, '#ffe893')) + DUNES));
save('tiles/tile_sea.svg', [174, 200], land(['#4bb3b8', '#74cbcf'],
  p('M30 70Q45 58 60 70T90 70M84 120Q99 108 114 120T144 120M34 160Q49 148 64 160T94 160', 'none', 'stroke="#c9f0ee" stroke-width="5" stroke-linecap="round"')));
save('tiles/tile_fog.svg', [174, 200], land(['#34557f', '#4d719f'],
  '<text x="87" y="128" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="84" fill="#a9c9fb">?</text>'));

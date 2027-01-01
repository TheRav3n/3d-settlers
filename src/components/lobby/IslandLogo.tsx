/** The island on the start page. Light falls from the upper left. */

const TILES = [
  { x: 0, y: 26, top: '#4a9a62', side: '#2c6b45' },
  { x: 88, y: 26, top: '#e9b949', side: '#c08d2c' },
  { x: -44, y: 76, top: '#8fc765', side: '#639c42' },
  { x: 44, y: 76, top: '#c9734c', side: '#99502f' },
  { x: 132, y: 76, top: '#8792a5', side: '#5d687c' },
];

// One layer of branches, drooping and slightly uneven
const TIERS = [
  { y: 0, s: 1 },
  { y: -7, s: 0.84 },
  { y: -13.5, s: 0.66 },
  { y: -19, s: 0.46 },
];

function Pine({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <ellipse cx="5" cy="1.5" rx="12" ry="3.6" fill="#173d29" opacity="0.32" />
      <path d="M-1.4 1.5L-1 -8H1L1.5 1.5Q0 2.4 -1.4 1.5Z" fill="#5b4030" />
      {TIERS.map((t) => (
        <g key={t.y} transform={`translate(0 ${t.y - 3}) scale(${t.s})`}>
          <path
            d="M0 -15C-2 -8 -6 -3 -10.5 0Q-8 .4 -7.2 -.4Q-6 2 -4.4 .8Q-2.6 3 0 1.6Q2.4 3.2 4.2 1Q6 2 7 -.2Q8.4 .5 10.5 0C6 -3 2 -8 0 -15Z"
            fill="#2f7a50"
          />
          <path
            d="M0 -15C.8 -9 -.6 -4 1 1.8Q2.8 2.8 4.2 1Q6 2 7 -.2Q8.4 .5 10.5 0C6 -3 2 -8 0 -15Z"
            fill="#1f5a3b"
          />
          <path d="M-.6 -12C-2.6 -7 -5.4 -3.4 -8.4 -.9C-5.6 -2 -2.6 -5 -.6 -12Z" fill="#57a274" />
        </g>
      ))}
    </g>
  );
}

function Mountain() {
  return (
    <g transform="translate(132 88)">
      <ellipse cx="8" cy="0" rx="37" ry="8" fill="#2c3547" opacity="0.32" />
      {/* Lower peak behind */}
      <path d="M4 -4L13 -28L18 -40L23 -33L28 -20L36 -3Q20 4 4 -4Z" fill="#69758a" />
      <path d="M18 -40L23 -33L28 -20L36 -3Q28 1 21 0L19 -14L21 -25Z" fill="#4a5468" />
      <path d="M13 -28L18 -40L23 -33L25 -27L21.5 -29L19.5 -24L17 -28L14.5 -25Z" fill="#f3f7fb" />
      <path d="M18 -40L23 -33L25 -27L21.5 -29L20.4 -26Z" fill="#c3cfde" />
      {/* Main peak */}
      <path d="M-35 -1L-27 -15L-22 -19L-14 -38L-9 -45L-3 -62L3 -52L8 -36L14 -27L18 -12L25 0Q-4 9 -35 -1Z" fill="#8a96aa" />
      <path d="M-3 -62L3 -52L8 -36L14 -27L18 -12L25 0Q12 5 0 4.5L4 -10L-2 -24L2 -38Z" fill="#566176" />
      <path d="M-27 -15L-22 -19L-14 -38L-16 -20L-22 -8L-20 2Q-28 1.4 -35 -1Z" fill="#a5b0c0" />
      <path d="M-14 -38L-9 -45L-10 -28L-5 -14L-9 3.4L-14 3L-12 -14L-15 -24Z" fill="#747f94" />
      <path d="M2 -38L8 -22L7 -8L12 3L0 4.5L4 -10L-2 -24Z" fill="#475165" />
      {/* Snow runs down the gullies */}
      <path d="M-3 -62L3 -52L8 -36L5.4 -39L4.6 -31L1 -40L-1.6 -30L-4.4 -38L-7.6 -27L-9.4 -36L-13 -30L-14 -38L-9 -45Z" fill="#fbfdff" />
      <path d="M-3 -62L3 -52L8 -36L5.4 -39L4.6 -31L1 -40L1.4 -47Z" fill="#c5d1e0" />
      {/* Boulders */}
      <path d="M-31 5L-28 0L-22 -1L-18 4L-22 8H-29Z" fill="#9ba6b7" />
      <path d="M-22 -1L-18 4L-22 8L-24 3Z" fill="#5d687c" />
      <path d="M13 8L16 3L21 3L24 7L20 10H15Z" fill="#8a96aa" />
      <path d="M21 3L24 7L20 10L19 6Z" fill="#4c566a" />
    </g>
  );
}

function House() {
  return (
    <g transform="translate(39 95)">
      <path d="M-18 -7L4 5L38 -10L24 -16Z" fill="#5a2c19" opacity="0.32" />
      {/* Stone footing and plastered walls */}
      <path d="M0 0L-16 -8V-25L-8 -34L0 -17Z" fill="#f4e7cf" />
      <path d="M0 0L22 -11V-28L0 -17Z" fill="#cdb692" />
      <path d="M0 0L-16 -8V-11L0 -3L22 -14V-11Z" fill="#8c8478" />
      <path d="M0 0L22 -11V-14L0 -3Z" fill="#6c655c" />
      {/* Timber frame */}
      <g fill="none" stroke="#6a452e" strokeWidth="1.3" strokeLinejoin="round">
        <path d="M-16 -11V-24M0 -3V-17M-16 -24L0 -16M-8 -20V-32" />
        <path d="M22 -14V-27M11 -8.5V-22" stroke="#523422" />
      </g>
      <path d="M-11 -5.5V-14.5Q-8.4 -16.4 -6 -12V-3Z" fill="#54341f" />
      <circle cx="-7.2" cy="-8" r=".6" fill="#f2c96a" />
      {/* Lit windows */}
      <path d="M3.4 -8.2V-14L8 -16.3V-10.5Z" fill="#ffd98a" stroke="#523422" />
      <path d="M14.2 -13.6V-19.4L18.8 -21.7V-15.9Z" fill="#ffd98a" stroke="#523422" />
      <path d="M5.7 -9.4V-15.1M16.5 -14.8V-20.5" stroke="#523422" strokeWidth=".7" />
      {/* Chimney, then the roof in front of it */}
      <path d="M6 -36V-50L9.5 -48.3V-34Z" fill="#a4735a" />
      <path d="M9.5 -34V-48.3L13 -50V-36Z" fill="#79503d" />
      <path d="M5.4 -50L9.5 -52L13.6 -50L9.5 -48Z" fill="#c49a80" />
      <path d="M-10 -36L15 -48.5L26 -27L2 -14Z" fill="#34618f" />
      <path d="M-10 -36L15 -48.5L17 -44.6L-7.8 -32Z" fill="#4c7eb0" />
      <path d="M-7 -30.5L18 -43M-4 -25L20.8 -37.6M-1 -19.5L23.6 -32.2" stroke="#234a72" strokeWidth=".9" />
      <path d="M-1.8 -40.1L1 -34.5M6 -44L8.8 -38.4M1.4 -34.7L4.2 -29.2M10 -39L12.8 -33.5M18 -36.2L20.8 -30.7M3 -27.5L6 -22M12 -32L15 -26.7" stroke="#234a72" strokeWidth=".6" />
      <path d="M-10 -36L-20 -22.5L-18.4 -20.6L-9.4 -32.6L.6 -12.8L2 -14Z" fill="#24476c" />
    </g>
  );
}

const WHEAT = [
  [62, 27], [71, 21], [80, 15], [89, 9], [74, 33], [83, 27], [92, 21], [101, 15],
  [86, 39], [95, 33], [104, 27], [113, 21],
];

export function IslandLogo() {
  return (
    <svg viewBox="-100 -34 288 172" aria-hidden="true">
      <ellipse cx="44" cy="96" rx="142" ry="42" fill="#6fd5d8" />
      <ellipse cx="44" cy="94" rx="128" ry="36" fill="#a9ebe6" />
      {TILES.map((t) => (
        <g key={`${t.x},${t.y}`} transform={`translate(${t.x} ${t.y})`}>
          <path d="M-44 -14V14L0 38V10Z" fill="#cdb27c" />
          <path d="M44 -14V14L0 38V10Z" fill="#b3965f" />
          <path d="M0 -36L44 -14V10L0 32L-44 10V-14Z" fill="#efe0b9" />
          <path d="M-37.5 -11V8.6L0 27.4L37.5 8.6V-11Z" fill={t.side} />
          <path d="M0 -31.5L37.5 -12.6V5.6L0 24.4L-37.5 5.6V-12.6Z" fill={t.top} />
        </g>
      ))}
      {WHEAT.map(([x, y]) => (
        <g key={`${x},${y}`} transform={`translate(${x} ${y})`} fill="none" strokeLinecap="round">
          <path d="M-3 3Q-3 -3 -5 -7M0 4V-8M3 3Q3 -3 5 -6" stroke="#a87820" />
          <path d="M-4.2 -4L-5.4 -8M0 -5V-10M4.2 -3.6L5.4 -7.6" stroke="#fbe08f" strokeWidth="2.2" />
        </g>
      ))}
      <path d="M-74 74Q-60 60 -44 71Q-30 62 -14 76Q-42 88 -74 74Z" fill="#a3d57a" />
      <path d="M-44 71Q-30 62 -14 76Q-26 81 -38 81Q-34 75 -44 71Z" fill="#7bb554" />
      <Pine x={-20} y={16} s={0.86} />
      <Pine x={16} y={12} s={0.8} />
      <Pine x={-2} y={20} s={1.18} />
      <Pine x={-24} y={34} s={0.94} />
      <Pine x={21} y={29} s={0.96} />
      <Pine x={-5} y={42} s={0.84} />
      <Pine x={-62} y={92} s={0.6} />
      <House />
      <Mountain />
    </svg>
  );
}

export default IslandLogo;

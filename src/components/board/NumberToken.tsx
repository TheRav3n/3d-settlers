/** The number on a tile, with a dot for each way two dice can make it. */

interface NumberTokenProps {
  number: number;
  size?: number;
}

export function NumberToken({ number, size = 32 }: NumberTokenProps) {
  const ways = 6 - Math.abs(7 - number);
  const color = ways === 5 ? '#d8402c' : '#14243d';
  return (
    <g style={{ pointerEvents: 'none' }}>
      <circle r={size / 2} fill="#fffaf0" stroke="#14243d" strokeWidth={1.5} />
      <text y={size * 0.08} textAnchor="middle" fontSize={size * 0.5} fontWeight={800} fontFamily="var(--font-display)" fill={color}>
        {number}
      </text>
      {Array.from({ length: ways }, (_, i) => (
        <circle key={i} cx={(i - (ways - 1) / 2) * size * 0.11} cy={size * 0.25} r={size * 0.04} fill={color} />
      ))}
    </g>
  );
}

export default NumberToken;

import React, { useEffect, useRef, useState } from 'react';

interface AnimatedRobberProps {
  position: { x: number; y: number };
  onClick?: () => void;
}

/**
 * AnimatedRobber - Renders the robber piece with smooth movement animation.
 * When the position changes, the robber glides to the new location.
 */
export const AnimatedRobber: React.FC<AnimatedRobberProps> = ({ position, onClick }) => {
  const [currentPos, setCurrentPos] = useState(position);
  const [isAnimating, setIsAnimating] = useState(false);
  const prevPosRef = useRef(position);

  useEffect(() => {
    // Check if position has changed
    if (prevPosRef.current.x !== position.x || prevPosRef.current.y !== position.y) {
      setIsAnimating(true);

      // Animate to new position
      const startPos = { ...currentPos };
      const endPos = { ...position };
      const duration = 600; // ms
      const startTime = performance.now();

      const animate = (currentTime: number) => {
        const elapsed = currentTime - startTime;
        const progress = Math.min(elapsed / duration, 1);

        // Easing function (ease-out cubic)
        const eased = 1 - Math.pow(1 - progress, 3);

        setCurrentPos({
          x: startPos.x + (endPos.x - startPos.x) * eased,
          y: startPos.y + (endPos.y - startPos.y) * eased,
        });

        if (progress < 1) {
          requestAnimationFrame(animate);
        } else {
          setIsAnimating(false);
          prevPosRef.current = position;
        }
      };

      requestAnimationFrame(animate);
    }
  }, [position.x, position.y]);

  // Update ref on mount
  useEffect(() => {
    prevPosRef.current = position;
    setCurrentPos(position);
  }, []);

  return (
    <g
      className="robber"
      style={{
        cursor: onClick ? 'pointer' : 'default',
        filter: isAnimating ? 'drop-shadow(0 4px 8px rgba(0,0,0,0.5))' : 'drop-shadow(0 2px 3px rgba(0,0,0,0.45))',
      }}
      onClick={onClick}
    >
      <defs>
        <radialGradient id="robberWoodBody" cx="35%" cy="25%" r="75%">
          <stop offset="0%" stopColor="#4a3524" />
          <stop offset="55%" stopColor="#2e2015" />
          <stop offset="100%" stopColor="#15100a" />
        </radialGradient>
        <radialGradient id="robberWoodHead" cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#5c4330" />
          <stop offset="60%" stopColor="#36271a" />
          <stop offset="100%" stopColor="#1a130c" />
        </radialGradient>
      </defs>

      {/* Animated group */}
      <g transform={`translate(${currentPos.x}, ${currentPos.y})`}>
        {/* Shadow during animation */}
        {isAnimating && (
          <ellipse
            cx={0}
            cy={20}
            rx={14}
            ry={6}
            fill="rgba(0, 0, 0, 0.3)"
            style={{ opacity: 0.5 }}
          />
        )}

        {/* Robber body - carved wooden pawn */}
        <ellipse
          cx={0}
          cy={8}
          rx={10}
          ry={6}
          fill="url(#robberWoodBody)"
          stroke="#0c0804"
          strokeWidth={1}
        />
        <ellipse
          cx={0}
          cy={-2}
          rx={7}
          ry={10}
          fill="url(#robberWoodBody)"
          stroke="#0c0804"
          strokeWidth={1}
        />
        <circle
          cx={0}
          cy={-14}
          r={7}
          fill="url(#robberWoodHead)"
          stroke="#0c0804"
          strokeWidth={1}
        />

        {/* Carved highlight catching the light */}
        <ellipse cx={-2.5} cy={-16} rx={2.2} ry={1.4} fill="rgba(255, 220, 170, 0.35)" />

        {/* Eyes - gives it a menacing look */}
        <circle cx={-2.5} cy={-14} r={1.3} fill="#c0392b" />
        <circle cx={2.5} cy={-14} r={1.3} fill="#c0392b" />
      </g>
    </g>
  );
};

export default AnimatedRobber;

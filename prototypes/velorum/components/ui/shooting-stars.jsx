'use client';

// Aceternity UI Shooting Stars, scoped to the sky above the reserve horizon.
// A short SVG track avoids window-sized coordinates and per-frame React updates.
import { useId } from 'react';

export function ShootingStars({
  starColor = '#ffffff',
  trailColor = '#86d8ff',
  starWidth = 72,
  starHeight = 1.1,
}) {
  const gradient = 'trail-' + useId().replace(/[^a-z0-9-]/gi, '');
  return (
    <svg
      className="shooting-stars"
      aria-hidden="true"
      viewBox="0 0 360 180"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <linearGradient id={gradient} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={trailColor} stopOpacity="0" />
          <stop offset="100%" stopColor={starColor} stopOpacity="1" />
        </linearGradient>
      </defs>
      <g transform="translate(3 76) rotate(-23)">
        <g className="comet">
          <rect
            x={-starWidth}
            y={-starHeight / 2}
            width={starWidth}
            height={starHeight}
            rx=".55"
            fill={'url(#' + gradient + ')'}
          />
          <circle r="1.25" fill={starColor} />
        </g>
      </g>
    </svg>
  );
}

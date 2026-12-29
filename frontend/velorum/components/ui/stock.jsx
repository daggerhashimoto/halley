import { memo } from 'react';
import { Icon, Star } from '../../marks.jsx';

// Aceternity Noise Background. The pigment and grain stay fixed, so only
// the light along the panel edge needs to move.
export const NoiseBackground = memo(function NoiseBackground() {
  return (
    <div className="pigment" aria-hidden="true">
      <i />
      <i />
      <i />
      <span />
    </div>
  );
});

// A banknote's interlaced linework emanates from the mint mark.
const curves = Array.from({ length: 38 }, (_, i) => {
  const phase = i * 0.12;
  let commands = [];
  for (let j = 0; j <= 175; j++) {
    const t = (j / 175) * Math.PI * 2 - Math.PI;
    const r = 69 + i * 3.5 + Math.sin(4 * t + phase) * 9 + Math.cos(3 * t - 2 * phase) * 6;
    commands.push((j ? 'L' : 'M') + (Math.cos(t) * r).toFixed(1) + ' ' + (Math.sin(t) * r).toFixed(1));
  }
  return commands.join('') + 'Z';
});
export const Watermark = memo(function Watermark() {
  return (
    <svg
      className="guilloche"
      viewBox="-180 -180 360 360"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
    >
      {curves.map((curve, i) => (
        <path key={i} d={curve} strokeWidth=".72" />
      ))}
    </svg>
  );
});
const stars = Array.from({ length: 36 }, (_, i) => ({
  cx: 145 + Math.cos(i * 75) * (50 + i * 3.8),
  cy: 120 + Math.sin(i * 75) * (50 + i * 3.8),
}));
export const Starfield = memo(function Starfield() {
  return (
    <svg viewBox="0 0 290 240" className="field" aria-hidden="true">
      {stars.map(({ cx, cy }, i) => (
        <circle
          key={i}
          cx={cx.toFixed(3)}
          cy={cy.toFixed(3)}
          r={i % 7 === 0 ? 1.15 : 0.64}
          fill="currentColor"
          opacity={i % 3 === 0 ? 0.92 : 0.6}
        />
      ))}
    </svg>
  );
});

export function Archive() {
  return (
    <div className="archive" aria-hidden="true">
      <svg className="time-ring" viewBox="0 0 252 140" fill="none" stroke="currentColor">
        <circle cx="126" cy="70" r="55" strokeDasharray="1 4.76" strokeWidth="4" opacity=".53" />
        <circle cx="126" cy="70" r="43" strokeOpacity=".5" strokeWidth=".8" />
        <ellipse
          cx="126"
          cy="70"
          rx="106"
          ry="25"
          transform="rotate(-15 126 70)"
          strokeOpacity=".55"
          strokeWidth=".7"
        />
        <ellipse
          cx="126"
          cy="70"
          rx="88"
          ry="33"
          transform="rotate(-15 126 70)"
          strokeOpacity=".4"
          strokeWidth=".7"
          strokeDasharray="2 4"
        />
      </svg>
      <span>
        <Star size={13} />
        <Star size={18} />
        <Star size={9} />
        <Star size={9} />
      </span>
      <b>
        <Icon name="history" size={35} stroke={1.15} />
      </b>
    </div>
  );
}
export function ReceiptStars() {
  return (
    <div className="receipt-stars" aria-hidden="true">
      {Array.from({ length: 14 }, (_, i) => (
        <i
          key={i}
          style={{
            '--bearing': (i * 360) / 14 + 'deg',
            '--out': (i % 2 === 0 ? 74 : 61) + 'px',
            '--delay': (i % 3) * 0.065 + 's',
          }}
        >
          <Star size={i % 4 === 0 ? 13 : i % 2 === 1 ? 7 : 10} />
        </i>
      ))}
    </div>
  );
}

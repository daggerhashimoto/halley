import { useId, memo } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ShootingStars } from './shooting-stars.jsx';
import { Watermark, Starfield } from './stock.jsx';
import { Coin, Star, palette } from '../../marks.jsx';

import { Flare, StarDust } from './sky.jsx';

// These guides share the 1774 by 887 coordinate space of the photographic plate.
const tracks = [
  'M194 718 C258 879 851 736 1300 456 C1698 208 1657 32 1300 91',
  'M1523 226 C1035 -68 294 164 297 490 C299 826 1388 754 1518 384',
  'M221 484 C345 687 783 816 1402 607 C1738 493 1622 335 1531 254',
];
const points = [
  [413, 196, 2.35],
  [588, 137, 1.48],
  [355, 405, 1.16],
  [673, 274, 1.35],
  [863, 121, 1.16],
  [273, 565, 2.15],
  [421, 622, 1.66],
  [653, 634, 1.35],
  [544, 734, 1.63],
  [1111, 732, 2.14],
  [1302, 538, 1.05],
  [1361, 361, 1.37],
  [1199, 205, 2.04],
  [1059, 511, 0.88],
  [1160, 381, 0.96],
  [530, 499, 0.84],
  [1398, 157, 1.12],
  [967, 687, 0.92],
  [1178, 621, 1.52],
  [1020, 292, 0.96],
  [919, 204, 0.73],
  [1300, 708, 1.28],
  [1422, 499, 2.45],
  [773, 757, 0.73],
];
export const Atlas = memo(function Atlas() {
  return (
    <div className="atlas" aria-hidden="true">
      <div className="landscape" />
      <svg className="sundial" viewBox="0 0 1774 887" fill="none">
        <StarDust />
        <g className="sky-ring" strokeWidth="1.6" stroke="#f9d898">
          <circle cx="887" cy="418" r="384" strokeDasharray="2 13.08" opacity=".57" />
          <circle cx="887" cy="418" r="367" strokeWidth="1" opacity=".48" />
          {Array.from({ length: 80 }, (_, i) => (
            <path
              key={i}
              d={'M887 32v' + (i % 10 === 0 ? 26 : i % 5 === 0 ? 15 : 6)}
              transform={'rotate(' + i * 4.5 + ' 887 418)'}
              opacity={i % 5 === 0 ? 0.92 : 0.55}
            />
          ))}
        </g>
        {tracks.map((d, i) => (
          <g key={i}>
            <path
              d={d}
              stroke={i === 1 ? '#a4c2ff' : '#ffce85'}
              strokeWidth="1.7"
              opacity={i === 1 ? 0.33 : 0.6}
              strokeDasharray={i === 2 ? '3 10' : undefined}
            />
            <path
              className="orbit-streak"
              style={{ animationDelay: -i * 2.6 + 's' }}
              d={d}
              pathLength="100"
              stroke="#fff2ba"
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray="3 97"
            />
          </g>
        ))}
        <g transform="translate(887 418)">
          <g className="north-light">
            <circle r="114" fill="url(#topaz-glow)" opacity=".82" />
            <path
              d="M0-264C1.5-18 4-5 13-4L315 0 13 4C4 5 1.5 18 0 264C-1.5 18 -4 5 -13 4L-315 0 -13-4C-4-5 -1.5-18 0-264Z"
              fill="#fff4d6"
            />
            <circle r="9" fill="#fff" />
          </g>
        </g>
        {points.map(([x, y, size], i) => (
          <Flare x={x} y={y} size={size} index={i + 1} key={i} cold={i % 3 === 1} />
        ))}
      </svg>
      <ShootingStars starColor="#fff6db" trailColor="#7baeff" starWidth={58} starHeight={1.1} />
    </div>
  );
});

// Aceternity Background Beams re-routed to follow the actual basket on mint and redeem.
const rowCenter = (i) => (i + 0.5) * 220 / palette.length;
const paths = palette.map((_, i) => {
  const y = rowCenter(i);
  return 'M5 ' + y + ' C57 ' + y + ' 46 110 101 110 L144 110';
});
export const BackgroundBeams = memo(function BackgroundBeams(/** @type {{reverse:boolean,active:number|null,enabled:boolean,trigger:string}} */ { reverse, active, enabled, trigger }) {
  const reduced = useReducedMotion(),
    id = useId().replace(/[^a-z0-9]/gi, '');
  return (
    <div
      className={'confluence' + (reverse ? ' outflow' : '') + (enabled ? '' : ' disabled')}
      style={{ '--active-tone': palette[active] }}
      aria-hidden="true"
    >
      <svg className="beams" viewBox="0 0 148 220" preserveAspectRatio="none" fill="none">
        <defs>
          {paths.map((d, i) => (
            <linearGradient key={i} id={id + 'tone' + i} gradientUnits="userSpaceOnUse" x1="0" x2="140">
              <stop stopColor={palette[i]} />
              <stop offset=".72" stopColor="#b9b6f6" />
              <stop offset="1" stopColor="#eec589" />
            </linearGradient>
          ))}
          {!reduced &&
            enabled &&
            paths.map((_, i) => (
              <motion.linearGradient
                id={id + 'light' + i}
                key={i + '-' + reverse}
                gradientUnits="userSpaceOnUse"
                y1="0"
                y2="0"
                initial={{ x1: reverse ? 160 : -58, x2: reverse ? 110 : 0 }}
                animate={{ x1: reverse ? [160, -10] : [-58, 150], x2: reverse ? [110, -60] : [0, 208] }}
                transition={{
                  duration: 2.4,
                  ease: 'easeInOut',
                  repeat: Infinity,
                  repeatDelay: 1.4,
                  delay: -1.65 + Math.abs(i - (paths.length - 1) / 2) * 0.22,
                }}
              >
                <stop stopColor={palette[i]} stopOpacity="0" />
                <stop offset=".75" stopColor={palette[i]} />
                <stop offset=".89" stopColor="#ffcc77" />
                <stop offset="1" stopColor="#fff5ce" stopOpacity="0" />
              </motion.linearGradient>
            ))}
        </defs>
        {paths.map((d, i) => (
          <g
            key={i}
            className="ray"
            data-lit={active === i}
            style={{ '--ray': palette[i] }}
            opacity={active === null || active === i ? 1 : 0.22}
          >
            <path
              d={d}
              stroke={'url(#' + id + 'tone' + i + ')'}
              strokeWidth={active === i ? 2 : 1.1}
              opacity={active === i ? 1 : 0.53}
              vectorEffect="non-scaling-stroke"
            />
            {!reduced && enabled && (
              <path
                d={d}
                stroke={'url(#' + id + 'light' + i + ')'}
                strokeWidth="1.9"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {/* A round cap stays circular even when the beams stretch horizontally. */}
            <path
              d={'M5 ' + rowCenter(i) + 'h.01'}
              stroke={palette[i]}
              strokeLinecap="round"
              strokeWidth={active === i ? 7 : 4.5}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ))}
        {!reduced && enabled && (
          <g key={trigger} className="order-impulse">
            {paths.map((d, i) => (
              <path
                key={i}
                d={d}
                pathLength="100"
                stroke={palette[i]}
                strokeWidth="1.55"
                strokeDasharray="16 100"
                strokeLinecap="round"
              />
            ))}
          </g>
        )}
      </svg>
      <div className="output-token">
        <Watermark />
        <Starfield />
        <span className="circles">
          <Star size={12} />
          <Star size={8} />
          <Star size={7} />
        </span>
        <Coin shared shine size="var(--token-size)" />
      </div>
    </div>
  );
});

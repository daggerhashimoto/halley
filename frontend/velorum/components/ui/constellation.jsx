import { useId, memo } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useVault } from '@/components/vault-context';
import { Coin, palette } from '../../marks.jsx';

// Aceternity Background Beams re-routed to follow the actual basket on mint and redeem.
const rowCenter = (i) => (i + 0.5) * 220 / palette.length;
const paths = palette.map((_, i) => {
  const y = rowCenter(i);
  return 'M5 ' + y + ' C57 ' + y + ' 46 110 101 110 L144 110';
});
export const BackgroundBeams = memo(function BackgroundBeams(/** @type {{reverse:boolean,active:number|null,enabled:boolean,trigger:string}} */ { reverse, active, enabled, trigger }) {
  const { tokens } = useVault();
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
        <Coin symbol={tokens.eUSD} shared size="var(--token-size)" />
      </div>
    </div>
  );
});

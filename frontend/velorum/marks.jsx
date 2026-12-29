import { assets, legacy, symbols } from '@/lib/model';
import { motion } from 'motion/react';

const paths = {
  send: 'M3 11 21 3l-8 18-2-8-8-2Zm8 2L21 3',
  arrow: 'M3.5 12h16M13 5.5l6.5 6.5-6.5 6.5',
  diagonal: 'M5 19 19 5M6 5h13v13',
  chevron: 'm6 9 6 6 6-6',
  right: 'm9 5.5 6.5 6.5L9 18.5',
  check: 'm4 12.5 5 5L20 6',
  close: 'M5 5l14 14M19 5 5 19',
  history: 'M3.5 10a8.75 8.75 0 1 1 2.1 8.1M3.5 5v5h5M12 7v5l3.6 2.1',
  reset: 'M20 10a8.3 8.3 0 1 0-.6 6M20 5v5h-5',
  info: 'M21.5 12a9.5 9.5 0 1 0-19 0 9.5 9.5 0 1 0 19 0M12 16v-5.2M12 7.5v.35',
  Stellar: 'M3.5 11.8A8.5 8.5 0 0 1 18 6M20.5 12.2A8.5 8.5 0 0 1 6 18M1.5 15.2l21-11M1.5 19.8l21-11',
  mint: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12h8M12 8v8',
  redeem: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12h8',
  wrap: 'M2.6 7 12 2l9.4 5L12 12 2.6 7ZM2.6 12 12 17l9.4-5M2.6 17l9.4 5 9.4-5',
  swap: 'M7 20V4L3 8M7 4l4 4M17 4v16l-4-4m4 4 4-4',
  lock: 'M6 10h12a1.1 1.1 0 0 1 1 1v9a1.1 1.1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1.1 1.1 0 0 1 1-1ZM8 10V7a4 4 0 1 1 8 0v3M12 14v3',
  shield: 'M12 2.5 20 6v5c0 5.4-3.6 8.1-8 10.5C7.6 19.1 4 16.4 4 11V6l8-3.5ZM8.7 11.5l2.5 2.6 4.6-5',
  edit: 'm14 5 5 5M3 21l5-1L21 7a2.8 2.8 0 0 0-4-4L4 16Z',
};
export const Icon = ({ name, size = 18, stroke = 1.65, ...props }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={stroke}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    {...props}
  >
    <path d={paths[name]} />
  </svg>
);
export const Star = ({ size = 16, ...props }) => (
  <svg width={size} height={size} aria-hidden="true" viewBox="0 0 40 40" fill="currentColor" {...props}>
    <path d="M20 0C21.8 16.9 23.1 18.2 40 20C23.1 21.8 21.8 23.1 20 40C18.2 23.1 16.9 21.8 0 20C16.9 18.2 18.2 16.9 20 0Z" />
  </svg>
);
export function Logo({ size = 48 }) {
  return (
    <svg width={size} height={size} aria-hidden="true" viewBox="0 0 64 64" className="logo" fill="none">
      <defs>
        <linearGradient id="sunlit" x1="0" y1="0" x2="1" y2=".6">
          <stop stopColor="#ffe6aa" />
          <stop offset=".48" stopColor="#fff9df" />
          <stop offset="1" stopColor="#edaf60" />
        </linearGradient>
        <linearGradient id="leaf" x1="0" y1="0" x2=".65" y2="1">
          <stop stopColor="#ffcf7a" />
          <stop offset=".5" stopColor="#ad632e" />
          <stop offset="1" stopColor="#ffde97" />
        </linearGradient>
      </defs>
      {[0, 90, 180, 270].map((angle) => (
        <g key={angle} transform={'rotate(' + angle + ' 32 32)'}>
          <path fill="url(#sunlit)" d="M32 1v31l-5.5-5.5Z" />
          <path fill="url(#leaf)" d="M32 1v31l5.5-5.5Z" />
          <path fill="url(#sunlit)" d="M37.5 26.5 44 20l-3.6 6Z" />
          <path fill="url(#leaf)" d="M37.5 26.5 44 20l-6 3.6Z" />
          <path
            fill="url(#sunlit)"
            d="M48.8 9.5q.4 4.9 5.8 5.7-5.4.4-5.8 5.7-.7-5.3-5.8-5.7 5.1-.8 5.8-5.7"
          />
        </g>
      ))}
      <path fill="#fff8db" d="m32 25 1.3 5.7L39 32l-5.7 1.3L32 39l-1.3-5.7L25 32l5.7-1.3Z" />
    </svg>
  );
}
const coinPaths = [
  '',
  '',
  'M2 9V7l10-5 10 5v2zm2 2h3v8H4zm6.5 0h3v8h-3zm6.5 0h3v8h-3zM2 20h20v2H2z',
  'M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701',
  'M8.948 8.798v-1.43a6.7 6.7 0 0 1 .424-.018c3.922-.124 6.493 3.374 6.493 3.374s-2.774 3.851-5.75 3.851c-.398 0-.787-.062-1.158-.185v-4.346c1.528.185 1.837.857 2.747 2.385l2.04-1.714s-1.492-1.952-4-1.952a6.016 6.016 0 0 0-.796.035m0-4.735v2.138l.424-.027c5.45-.185 9.01 4.47 9.01 4.47s-4.08 4.964-8.33 4.964c-.37 0-.733-.035-1.095-.097v1.325c.3.035.61.062.91.062 3.957 0 6.82-2.023 9.593-4.408.459.371 2.34 1.263 2.73 1.652-2.633 2.208-8.772 3.984-12.253 3.984-.335 0-.653-.018-.971-.053v1.864H24V4.063zm0 10.326v1.131c-3.657-.654-4.673-4.46-4.673-4.46s1.758-1.944 4.673-2.262v1.237H8.94c-1.528-.186-2.73 1.245-2.73 1.245s.68 2.412 2.739 3.11M2.456 10.9s2.164-3.197 6.5-3.533V6.201C4.153 6.59 0 10.653 0 10.653s2.35 6.802 8.948 7.42v-1.237c-4.84-.6-6.492-5.936-6.492-5.936z',
];
// All four marks share the same view box, stroke and optical center.
const collateralMarks = {
  deJAAA: 'M2 7 12 2l10 5-10 5L2 7Zm0 5 10 5 10-5M2 17l10 5 10-5',
  deJTRSY: 'M2 8 12 3l10 5H2Zm3 3v7m4.7-7v7m4.6-7v7m4.7-7v7M2 21h20',
  CETES: 'M9 3v2m6-2v2M9 19v2m6-2v2M17 7c-1.2-2.4-9.8-3-9.8 1 0 4.6 9.6 3.2 9.6 7.8 0 4.2-8.6 3.8-10 1M3 10h2m14 4h2',
  XAUM: 'M9 4h6l2.2 6.5H6.8L9 4Zm-5 9.5h6l2 6.5H2l2-6.5Zm10 0h6l2 6.5H12l2-6.5Z',
};
export const palette = legacy ? ['#80baff', '#b69aff', '#f6bb6a', '#d9dfee', '#75deb4']
  : symbols.map(symbol => assets[symbol].color);
export function Token({ index: i, size = 36, shared = false }) {
  return (
    <motion.span
      className="token"
      aria-hidden="true"
      layoutId={shared ? 'token-' + i : undefined}
      transition={{ type: 'spring', bounce: 0.12, duration: 0.42 }}
      style={{ '--tone': palette[i], width: size, height: size }}
    >
      {!legacy ? (
        <svg className="collateral-mark" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d={collateralMarks[symbols[i]]} />
        </svg>
      ) : i < 2 ? (
        <svg
          viewBox="0 0 30 30"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.7"
        >
          <path d="M10.6 4.7a11.2 11.2 0 0 0 0 20.6M19.4 4.7a11.2 11.2 0 0 1 0 20.6" />
          {i === 0 ? (
            <path d="M19 11.8c-.3-3.8-8.2-4.1-8.2.3 0 3.7 8.4 2.1 8.4 6.1 0 4.3-8.2 4.2-8.5.3M15 7v2m0 12v2" />
          ) : (
            <path d="M19.8 10.5C16 7 11 9 11 15s5 8 8.8 4.5M8.6 13.4h8M8.6 16.7h7" />
          )}
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" fill="currentColor" className={'asset-' + i}>
          <path d={coinPaths[i]} />
        </svg>
      )}
    </motion.span>
  );
}
export function Coin({ size = 26, wrapped = false, shine = false, shared = false }) {
  return (
    <motion.span
      layoutId={shared ? 'order-coin' : undefined}
      transition={{ type: 'spring', bounce: 0.085, duration: 0.52 }}
      className={'medal' + (wrapped ? ' wrapped' : '') + (shine ? ' shine' : '')}
      aria-hidden="true"
      style={{ '--diameter': typeof size === 'number' ? size + 'px' : size }}
    >
      <span className="metal" />
      {wrapped && (
        <span className="latch">
          <Icon name="lock" size="69%" stroke={2.35} />
        </span>
      )}
    </motion.span>
  );
}

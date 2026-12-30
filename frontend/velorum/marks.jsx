import { assets, symbols } from '@/lib/model';
import { motion } from 'motion/react';

const paths = {
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2M12 20v2M2 12h2M20 12h2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42',
  moon: 'M20.8 14.3A9.25 9.25 0 0 1 9.7 3.2 9.1 9.1 0 1 0 20.8 14.3Z',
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
  zap: 'M13 2 4 14h7l-1 8 9-12h-7l1-8Z',
  redeem: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12h8',
  wrap: 'M2.6 7 12 2l9.4 5L12 12 2.6 7ZM2.6 12 12 17l9.4-5M2.6 17l9.4 5 9.4-5',
  swap: 'M7 20V4L3 8M7 4l4 4M17 4v16l-4-4m4 4 4-4',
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
export function Logo() {
  return <img className="logo" src="/halley.svg" width="48" height="48" alt="" draggable={false} />;
}
export const palette = symbols.map(symbol => assets[symbol].color);

const artAliases = {
  hyUSD: 'eUSD',
  hYIELD: 'weUSD',
  syUSD: 'sUSD',
  xYIELD: 'xBASKET',
};

export function TokenArt({ symbol }) {
  const file = artAliases[symbol] || symbol;
  return <img className="token-art" src={`/tokens/velorum/${file}.svg`} alt="" draggable={false} />;
}

export function Token({ symbol, size = 36 }) {
  return (
    <span className="token" data-token={symbol} aria-hidden="true"
      style={{ width: size, height: size }}>
      <TokenArt symbol={symbol} />
    </span>
  );
}
export function Coin({ size = 26, wrapped = false, shared = false }) {
  const symbol = wrapped ? 'weUSD' : 'eUSD';
  return (
    <motion.span
      layoutId={shared ? 'order-coin' : undefined}
      transition={{ type: 'spring', bounce: 0.085, duration: 0.52 }}
      className="medal"
      data-token={symbol}
      aria-hidden="true"
      style={{ '--diameter': typeof size === 'number' ? size + 'px' : size }}
    >
      <TokenArt symbol={symbol} />
    </motion.span>
  );
}

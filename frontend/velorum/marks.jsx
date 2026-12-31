import { assets, symbols } from '@/lib/model';
import { motion } from 'motion/react';

export { Icon, Logo } from './icons.jsx';

export const Star = ({ size = 16, ...props }) => (
  <svg width={size} height={size} aria-hidden="true" viewBox="0 0 40 40" fill="currentColor" {...props}>
    <path d="M20 0C21.8 16.9 23.1 18.2 40 20C23.1 21.8 21.8 23.1 20 40C18.2 23.1 16.9 21.8 0 20C16.9 18.2 18.2 16.9 20 0Z" />
  </svg>
);
export const palette = symbols.map(symbol => assets[symbol].color);

export function tokenArtSrc(symbol) {
  return `/tokens/velorum/${symbol}.svg`;
}

export function TokenArt({ symbol }) {
  return <img className="token-art" src={tokenArtSrc(symbol)} alt="" draggable={false} />;
}

export function Token({ symbol, size = 36 }) {
  return (
    <span className="token" data-token={symbol} aria-hidden="true"
      style={{ width: size, height: size }}>
      <TokenArt symbol={symbol} />
    </span>
  );
}
export function Coin({ symbol, size = 26, shared = false }) {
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

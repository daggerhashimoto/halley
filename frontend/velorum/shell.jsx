import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Icon, Logo, Star } from './marks.jsx';
import { Magnetic, HoverEffect, AnimatedTooltip } from './components/ui/atelier.jsx';

export const screens = { Overview: 'Vault', Portfolio: 'Portfolio', Risk: 'Risk split', Simulator: 'Simulator' };
export function Header({ view, go, open, hasActivity, pending, walletLabel }) {
  const [hover, setHover] = useState(null);
  const reduce = useReducedMotion();
  return (
    <header>
      <a className="skip-link" href="#main" onClick={event => {
        event.preventDefault();
        document.getElementById('main')?.focus({ preventScroll: true });
        window.scrollTo(0, 0);
      }}>Skip to main content</a>
      <div className="shell mast">
        <button className="brand" aria-label="Velorum vault" onClick={() => go('Overview')}>
          <Logo />
          <span>Velorum</span>
        </button>
        <nav aria-label="Main navigation" onPointerLeave={() => setHover(null)}>
          {Object.entries(screens).map(([key, title]) => (
            <button
              key={key}
              data-do={key}
              aria-current={view === key ? 'page' : undefined}
              onPointerEnter={event => { if (event.pointerType !== 'touch') setHover(key); }}
              onClick={() => go(key)}
            >
              <HoverEffect active={key === hover} id="nav-hover" />
              <span>{title}</span>
              {key === view && (
                <motion.span
                  layoutId={reduce ? undefined : 'nav-line'}
                  transition={{ type: 'spring', bounce: 0.18, duration: 0.44 }}
                  className="nav-line"
                >
                  <Star size={12} />
                </motion.span>
              )}
            </button>
          ))}
        </nav>
        <div className="controls">
          <span className="network">
            <Icon name="Stellar" size={17} stroke={1.72} />
            Testnet
          </span>
          <AnimatedTooltip label="Activity">
            <Magnetic
              data-do="activity"
              className={'round history' + (hasActivity ? ' populated' : '') + (pending ? ' pending' : '')}
              aria-label={pending ? "Activity · Transaction in progress" : "Activity"}
              aria-haspopup="dialog"
              onClick={() => open('activity')}
            >
              <Icon name="history" size={20} />
            </Magnetic>
          </AnimatedTooltip>
          <button
            className="wallet"
            aria-label={walletLabel}
            aria-haspopup="dialog"
            data-do="wallet"
            onClick={() => open('wallet')}
          >
            <span className="avatar">
              <Star size={14} />
            </span>
            <span>{walletLabel}</span>
            <Icon name="chevron" size={14} />
          </button>
        </div>
      </div>
    </header>
  );
}

export function Footer({ ledger, refresh, disabled, refreshing, stale }) {
  return (
    <footer className="shell">
      <span className="smallprint">
        <Icon name="Stellar" size={17} />
        <span className="foot-network">Stellar</span>
        <span className="foot-dot" />
        Testnet
        <span className="foot-dot" />
        Test tokens only
      </span>
      <div className="meridian" aria-hidden="true">
        <i />
        <Star size={6} />
        <i />
        <Star size={10} />
        <i />
        <Star size={18} />
        <i />
        <Star size={10} />
        <i />
        <Star size={6} />
        <i />
      </div>
      <button title="Refresh on-chain state" disabled={disabled} onClick={refresh}>
        <Icon name="reset" size={15} className={refreshing ? 'spinning' : ''} />
        <span className="sr-only">Refresh on-chain state · </span>
        {stale && ledger && 'Last read · '}
        {ledger ? 'Ledger ' + ledger.toLocaleString('en-US') : 'Refresh'}
      </button>
    </footer>
  );
}

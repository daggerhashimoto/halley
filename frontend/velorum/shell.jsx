import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { toggleTheme } from '@/lib/theme';
import { Icon, Logo } from './marks.jsx';
import { Magnetic, HoverEffect, AnimatedTooltip } from './components/ui/atelier.jsx';

export const screens = { Overview: 'Vaults', Portfolio: 'Portfolio', Risk: 'Risk split', Simulator: 'Simulator', Proofs: 'Proofs' };

function ThemeSwitch() {
  const label = <><span className="show-sun">Switch to light mode</span><span className="show-moon">Switch to dark mode</span></>;
  return <AnimatedTooltip label={label} className="appearance">
    <button type="button" className="round theme-switch" onClick={toggleTheme}>
      <Icon name="sun" size={20} className="show-sun" />
      <Icon name="moon" size={20} className="show-moon" />
      <span className="sr-only">{label}</span>
    </button>
  </AnimatedTooltip>;
}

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
        <button className="brand" aria-label="Halley vault" onClick={() => go('Overview')}>
          <Logo />
          <span>Halley</span>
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
                />
              )}
            </button>
          ))}
        </nav>
        <div className="controls">
          <span className="network">
            <Icon name="Stellar" size={17} stroke={1.72} />
            Testnet
          </span>
          <ThemeSwitch />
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
      </span>
      <button title="Refresh on-chain state" disabled={disabled} onClick={refresh}>
        <Icon name="reset" size={15} className={refreshing ? 'spinning' : ''} />
        <span className="sr-only">Refresh on-chain state · </span>
        {stale && ledger && 'Last read · '}
        {ledger ? 'Ledger ' + ledger.toLocaleString('en-US') : 'Refresh'}
      </button>
    </footer>
  );
}

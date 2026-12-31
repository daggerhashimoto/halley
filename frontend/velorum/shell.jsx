import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { toggleTheme } from '@/lib/theme';
import { Icon, Logo } from './marks.jsx';
import { Magnetic, HoverEffect, AnimatedTooltip } from './components/ui/atelier.jsx';

const mainScreens = { Overview: 'Vaults', Risk: 'Tranches', Portfolio: 'Portfolio' };
export const screens = { ...mainScreens, Proofs: 'Proofs', Simulator: 'Simulator' };

function NavLine() {
  const reduce = useReducedMotion();
  return <motion.span
    layoutId={reduce ? undefined : 'nav-line'}
    transition={{ type: 'spring', bounce: 0.18, duration: 0.44 }}
    className="nav-line"
  />;
}

const proofLinks = [
  { key: 'Proofs', icon: 'book', hint: 'Explore the vault math' },
  { key: 'Simulator', icon: 'sliders', hint: 'Preview a price move' },
];

function ProofsMenu({ view, go, hover, setHover }) {
  const [expanded, setExpanded] = useState(false);
  const group = useRef(null);
  const trigger = useRef(null);
  const focusOnOpen = useRef(null);
  const active = proofLinks.some(item => item.key === view);

  useEffect(() => {
    if (!expanded) return;
    focusOnOpen.current?.focus();
    focusOnOpen.current = null;
    const close = () => setExpanded(false);
    function outside(event) {
      if (!group.current?.contains(event.target)) close();
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    window.addEventListener('hashchange', close);
    window.addEventListener('popstate', close);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      window.removeEventListener('hashchange', close);
      window.removeEventListener('popstate', close);
    };
  }, [expanded]);

  function dismiss() {
    setExpanded(false);
    trigger.current.focus({ preventScroll: true });
  }

  function onKeyDown(event) {
    if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      dismiss();
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const next = event.key === 'ArrowDown';
    const items = [...group.current.querySelectorAll('.proofs-links button')];
    const current = items.indexOf(event.target);
    const index = current < 0 ? (next ? 0 : items.length - 1)
      : (current + (next ? 1 : -1) + items.length) % items.length;
    if (expanded) items[index].focus();
    else {
      focusOnOpen.current = items[index];
      setExpanded(true);
    }
  }

  return <div className="proofs-nav" ref={group} onKeyDown={onKeyDown}
    onPointerEnter={event => { if (event.pointerType !== 'touch') setHover('Proofs'); }}>
    <button type="button" ref={trigger} className="proofs-trigger" title="Proofs and simulator"
      aria-expanded={expanded} aria-controls="proofs-links"
      aria-current={active && !expanded ? 'true' : undefined}
      onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        setExpanded(!expanded);
      }}>
      <HoverEffect active={hover === 'Proofs'} id="nav-hover" />
      <span>Proofs</span><Icon name="chevron" size={14} />
      {active && <NavLine />}
    </button>
    <div id="proofs-links" className="proofs-links" hidden={!expanded} role="group" aria-label="Proofs and simulator">
      {proofLinks.map(({ key, icon, hint }) => (
        <button type="button" key={key} data-do={key}
          aria-current={expanded && view === key ? 'page' : undefined}
          onClick={() => { dismiss(); go(key); }}>
          <Icon name={icon} size={20} />
          <span>{screens[key]}<small>{hint}</small></span>
          {view === key && <Icon name="check" size={17} />}
        </button>
      ))}
    </div>
  </div>;
}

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
          {Object.entries(mainScreens).map(([key, title]) => (
            <button
              key={key}
              data-do={key}
              aria-current={view === key ? 'page' : undefined}
              onPointerEnter={event => { if (event.pointerType !== 'touch') setHover(key); }}
              onClick={() => go(key)}
            >
              <HoverEffect active={key === hover} id="nav-hover" />
              <span>{title}</span>
              {key === view && <NavLine />}
            </button>
          ))}
          <ProofsMenu view={view} go={go} hover={hover} setHover={setHover} />
          <a className="docs-link" href="/docs" target="_blank" rel="noopener" title="Open documentation in a new tab"
            onPointerEnter={event => { if (event.pointerType !== 'touch') setHover('Docs'); }}>
            <HoverEffect active={hover === 'Docs'} id="nav-hover" />
            Docs <Icon name="diagonal" size={14} />
          </a>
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

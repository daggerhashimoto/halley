import { useState, useRef, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig, motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { initial } from './vault.js';
import { Icon, Logo, Star } from './marks.jsx';
import { Summary, AssetList } from './reserve.jsx';
import { NightSky } from './components/ui/sky.jsx';
import { NoiseBackground } from './components/ui/stock.jsx';
import { Processing } from './components/ui/stateful-button.jsx';
import { Trade } from './trade.jsx';
import { Receipt, Overlay } from './sheets.jsx';
import { Simulator, Risk } from './labs.jsx';
import {
  Magnetic,
  GlowingEffect,
  HoverEffect,
  AnimatedTooltip,
  Scene,
} from './components/ui/atelier.jsx';

const screens = { Trade: 'Vault', Simulator: 'Simulator', Risk: 'Risk split' };
function Header({ view, go, open, hasActivity }) {
  const [hover, setHover] = useState(null);
  const reduce = useReducedMotion();
  return (
    <header>
      <div className="shell mast">
        <button className="brand" aria-label="Velorum vault" onClick={() => go('Trade')}>
          <Logo />
          <span>Velorum</span>
        </button>
        <nav aria-label="Main navigation" onPointerLeave={() => setHover(null)}>
          {Object.entries(screens).map(([key, title]) => (
            <button
              key={key}
              data-do={key}
              aria-current={view === key ? 'page' : undefined}
              onPointerEnter={() => setHover(key)}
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
            Stellar
          </span>
          <AnimatedTooltip side="right" label="Activity">
            <Magnetic
              data-do="activity"
              className={'round history' + (hasActivity ? ' populated' : '')}
              aria-label="Activity"
              onClick={() => open('activity')}
            >
              <Icon name="history" size={20} />
            </Magnetic>
          </AnimatedTooltip>
          <button
            className="wallet"
            aria-label="Demo wallet"
            data-do="wallet"
            onClick={() => open('wallet')}
          >
            <span className="avatar">
              <Star size={14} />
            </span>
            <span>Demo wallet</span>
            <Icon name="chevron" size={14} />
          </button>
        </div>
      </div>
    </header>
  );
}

function Footer({ open }) {
  return (
    <footer className="shell">
      <span className="smallprint">
        <Icon name="Stellar" size={17} />
        <span className="foot-network">Stellar</span>
        <span className="foot-dot" />
        Offline demo
        <span className="foot-dot" />
        Illustrative balances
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
      <button data-do="reset" onClick={() => open('reset')}>
        <Icon name="reset" size={15} />
        Reset demo
      </button>
    </footer>
  );
}
function App() {
  const [v, setV] = useState(initial),
    [view, setView] = useState('Trade'),
    [receipt, setReceipt] = useState(null);
  const [modal, setModal] = useState(null),
    [selected, setSelected] = useState(null);
  const [mode, setMode] = useState('Mint'),
    [amount, setAmount] = useState('100');
  const [market, setMarket] = useState(-1),
    [request, setRequest] = useState(0);
  const [restored, setRestored] = useState(false);
  const returnFocus = useRef(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!modal && returnFocus.current) {
      returnFocus.current.focus({ preventScroll: true });
      returnFocus.current = null;
    }
  }, [modal]);
  function go(next, asset = -1) {
    returnFocus.current = null;
    setModal(null);
    setReceipt(null);
    setSelected(null);
    setMarket(asset);
    setView(next);
    setRequest((x) => x + 1);
    if (next === 'Trade' && receipt) {
      setAmount('100');
      setMode('Mint');
    }
    window.scrollTo(0, 0);
  }
  function open(type, index) {
    if (!modal) returnFocus.current = document.activeElement;
    setModal({ type, index });
  }
  function close() {
    setModal(null);
    setSelected(null);
  }
  function reset() {
    setV(initial());
    go('Trade');
    setMode('Mint');
    setAmount('100');
    setRestored(true);
  }
  useEffect(() => {
    if (!restored) return;
    const timer = setTimeout(() => setRestored(false), 2300);
    return () => clearTimeout(timer);
  }, [restored]);
  function complete(updated) {
    setV(updated);
    setReceipt(updated.events[0]);
    setSelected(null);
  }
  return (
    <>
      <Processing.Provider value={setBusy}>
        <div className="canvas" inert={!!modal || busy} aria-busy={busy}>
          <NightSky />
          <Header {...{ view, go, open }} hasActivity={!!v.events.length} />
          <main className="shell spread">
            <Summary v={v} open={open} />
            <section className="ticket" aria-label={screens[view]}>
              <NoiseBackground />
              <GlowingEffect />
              <Scene key={request} mode="workspace">
                {receipt ? (
                  <Receipt record={receipt} go={go} open={open} />
                ) : view === 'Trade' ? (
                  <Trade
                    {...{ v, mode, setMode, amount, setAmount, complete, open, selected, setSelected }}
                  />
                ) : view === 'Simulator' ? (
                  <Simulator v={v} {...{ market, setMarket, complete }} />
                ) : (
                  <Risk />
                )}
              </Scene>
            </section>
            <AssetList {...{ v, open, selected, setSelected, modal }} />
          </main>
          <Footer open={open} />
          <div role="status" className={'toast' + (restored ? ' show' : '')}>
            {restored && (
              <>
                <Icon name="check" />
                Demo restored
              </>
            )}
          </div>
        </div>
      </Processing.Provider>
      <div role="status" className="sr-only">
        {busy ? 'Updating demo wallet' : ''}
      </div>
      <AnimatePresence>
        {modal && <Overlay key="modal" {...{ modal, v, go, open, close, reset, mode }} />}
      </AnimatePresence>
    </>
  );
}
createRoot(document.getElementById('app')).render(
  <MotionConfig reducedMotion="user">
    <App />
  </MotionConfig>,
);

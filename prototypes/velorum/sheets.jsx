import { useEffect, useRef, useLayoutEffect } from 'react';
import { Watermark, Starfield, Archive, ReceiptStars } from './components/ui/stock.jsx';
import { motion, useIsPresent, useReducedMotion } from 'motion/react';
import { model, names, symbols } from './vault.js';
import { Coin, Token, Icon, Star, palette } from './marks.jsx';
import { fmt, usd, nice, price, pct } from './format.js';
import { Primary, TextGenerateEffect, Scene, ease } from './components/ui/atelier.jsx';
import { Basket, Pair, focusStep } from './trade.jsx';

function recordCopy({ kind, value, market, before: a, after: b }) {
  const n = nice(value);
  if (kind === 'Rebase')
    return [
      (market < 0 ? 'Basket' : symbols[market]) + ' ' + pct(value),
      'The reserve ' +
        (b.total > a.total ? 'rose' : 'fell') +
        ' by ' +
        usd(Math.abs(b.total - a.total)) +
        '. Your weUSD count stayed fixed.',
    ];
  return {
    Mint: [n + ' eUSD minted', 'Your five assets joined the reserve in proportion to their weights.'],
    Redeem: [n + ' eUSD redeemed', 'All five assets returned to your demo wallet.'],
    Wrap: [nice(value / a.rate) + ' weUSD received', 'Your share count stays fixed through a rebase.'],
    Unwrap: [nice(value * a.rate) + ' eUSD received', 'Your eUSD balance will adjust with the reserve.'],
  }[kind];
}
function Ledger({ record: r }) {
  const move = (a, b) => (Math.abs(b - a) < 1e-8 ? nice(a) + ' (fixed)' : nice(a) + ' → ' + nice(b));
  return (
    <div className="ledger">
      <Pair label="eUSD">{move(r.before.balance, r.after.balance)}</Pair>
      <Pair label="weUSD">{move(r.oldWrapped, r.newWrapped)}</Pair>
      <Pair label="1 weUSD">{nice(r.after.rate)} eUSD</Pair>
      <Pair label="Reserve value">{usd(r.after.total)}</Pair>
    </div>
  );
}

export function Receipt({ record, go, open }) {
  const ref = useRef(null);
  useEffect(() => {
    focusStep(ref.current);
  }, []);
  const [label, note] = recordCopy(record);
  const sim = record.kind === 'Rebase',
    next = sim ? 'Trade' : 'Simulator';
  return (
    <Scene mode="receipt">
      <div className="line list-header">
        <span className="inline">
          <Icon name="check" size={16} />
          Demo receipt
        </span>
        <button className="quiet" data-do="activity" onClick={() => open('activity')}>
          Activity
          <Icon name="diagonal" size={15} />
        </button>
      </div>
      <div className="seal">
        <ReceiptStars />
        <Watermark />
        <Starfield />
        <div className="circles">
          <Star size={11} />
          <Star size={8} />
          <Star size={10} />
        </div>
        <Coin shared size={80} shine wrapped={record.kind === 'Wrap'} />
        <span className="stamped">
          <Icon name="check" size={16} stroke={2} />
        </span>
      </div>
      <h2 ref={ref} tabIndex={-1}>
        <TextGenerateEffect text={label} />
      </h2>
      <p>{note}</p>
      <Ledger record={record} />
      <Primary action={next} onClick={() => go(next)}>
        {sim ? 'Trade tokens' : 'Simulate a rebase'}
      </Primary>
      <button className="again" data-do="again" onClick={() => go(sim ? 'Simulator' : 'Trade')}>
        {sim ? 'Run another rebase' : 'Make another trade'}
      </button>
    </Scene>
  );
}

function AssetChart({ i, m }) {
  const weight = m.weights[i],
    color = palette[i],
    reduce = useReducedMotion();
  return (
    <div className="profile" style={{ '--tone': color }}>
      <div className="compass">
        <svg aria-hidden="true" width="100%" viewBox="0 0 140 140" fill="none">
          <circle cx="70" cy="70" r="55" stroke="currentColor" strokeOpacity=".14" strokeWidth="5" />
          <circle
            cx="70"
            cy="70"
            r="64"
            stroke="currentColor"
            pathLength="300"
            strokeDasharray=".5 2.5"
            strokeWidth="4"
            opacity=".5"
          />
          <motion.circle
            cx="70"
            cy="70"
            r="55"
            stroke={color}
            strokeWidth="5"
            transform="rotate(-90 70 70)"
            strokeLinecap="round"
            initial={reduce ? false : { pathLength: 0 }}
            animate={{ pathLength: weight }}
            transition={{ duration: 0.7, ease }}
          />
        </svg>
        <Token shared index={i} size={65} />
      </div>
      <div>
        <small>
          {symbols[i]} · {nice(weight * 100, 2)}% of reserve
        </small>
        <strong>{usd(weight * m.total)}</strong>
      </div>
    </div>
  );
}

function Content({ modal, v, mode, open, go, close, reset }) {
  const { type, index: i } = modal,
    m = model(v);
  let title, body;
  const done = (
    <Primary action="close" onClick={close}>
      Done
    </Primary>
  );
  switch (type) {
    case 'wallet':
      title = 'Demo wallet';
      body = (
        <>
          <div className="folio-summary">
            <span>Token value</span>
            <strong>{usd(m.worth)}</strong>
          </div>
          <Pair
            label={
              <span className="inline">
                <Coin />
                eUSD
              </span>
            }
          >
            {nice(m.balance)}
          </Pair>
          <Pair
            label={
              <span className="inline">
                <Coin wrapped />
                weUSD
              </span>
            }
          >
            {nice(v.locked)}
          </Pair>
          <div className="line list-header">
            <h3>Available basket</h3>
            <b>{usd(m.capacity)}</b>
          </div>
          <Basket m={m} n={m.capacity} />
          <p className="fine">Illustrative balances. Reloading restores the starting wallet.</p>
          <Primary action="Trade" onClick={() => go('Trade')}>
            Trade tokens
          </Primary>
        </>
      );
      break;
    case 'about':
      title = 'One reserve, two balances';
      body = (
        <>
          <p>
            Five assets back the reserve. As their prices change, each eUSD still represents $1 of value
            in this demo.
          </p>
          <div className="info-pair">
            <Coin size={40} />
            <div>
              <b>eUSD</b>
              <p>Your number of tokens rises or falls when the reserve rebases.</p>
            </div>
          </div>
          <div className="info-pair">
            <Coin size={40} wrapped />
            <div>
              <b>weUSD</b>
              <p>Each token holds one share. The count stays fixed and its value changes.</p>
            </div>
          </div>
          <Primary action="Simulator" onClick={() => go('Simulator')}>
            Simulate a rebase
          </Primary>
        </>
      );
      break;
    case 'quote':
      title = mode === 'Mint' ? 'Basket deposit' : 'Basket returned';
      body = (
        <>
          <p>Each asset follows its current share of the reserve.</p>
          <div className="allocation heads">
            <span>Asset</span>
            <span>Units</span>
            <span>Value</span>
          </div>
          <Basket m={m} n={i} />
          <Pair label="Basket value">{usd(i)}</Pair>
          <Primary action="close" onClick={close}>
            Back to {mode.toLowerCase()}
          </Primary>
        </>
      );
      break;
    case 'asset':
      title = names[i];
      body = (
        <>
          <AssetChart i={i} m={m} />
          <Pair label="Unit price">{price(m.prices[i])}</Pair>
          <Pair label="Reserve units">{nice(v.supply * v.units[i])}</Pair>
          <Pair label="Available to deposit">{nice(v.free * v.units[i])}</Pair>
          <p className="fine">Test asset · Illustrative price</p>
          <Primary action="assetShock" onClick={() => go('Simulator', i)}>
            Simulate a price change
          </Primary>
        </>
      );
      break;
    case 'details':
      title = 'Vault details';
      body = (
        <>
          <p>
            The vault accepts all five assets in the proportions below. Redeeming returns the same mix.
          </p>
          <div className="bar-map">
            {m.weights.map((w, i) => (
              <i key={i} style={{ flex: w, background: palette[i] }} />
            ))}
          </div>
          <Pair label="Total reserve">{usd(m.total)}</Pair>
          <Pair label="Total shares">{nice(v.supply)}</Pair>
          <Pair label="Value per share">{nice(m.rate)} eUSD</Pair>
          <Pair label="Available to deposit">{usd(m.capacity)}</Pair>
          <p className="fine">This demo runs offline. No transactions are sent to Stellar.</p>
          {done}
        </>
      );
      break;
    case 'activity':
      title = 'Activity';
      body = v.events.length ? (
        <div className="journal">
          {v.events.map((e, index) => (
            <button
              key={index}
              className="entry"
              onClick={() => open('event', index)}
              data-do={'log' + index}
            >
              <Coin size={35} wrapped={e.kind === 'Wrap'} />
              <span>
                {recordCopy(e)[0]}
                <small>{e.time} · Demo</small>
              </span>
              <Icon name="right" size={16} />
            </button>
          ))}
        </div>
      ) : (
        <div className="empty">
          <Archive />
          <h3>No transactions yet</h3>
          <p>Your demo trades and rebases will appear here.</p>
          {done}
        </div>
      );
      break;
    case 'event': {
      const record = v.events[i],
        [heading, note] = recordCopy(record);
      title = heading;
      body = (
        <>
          <p>{note}</p>
          <Ledger record={record} />
          <Primary action="activity" onClick={() => open('activity')}>
            Back to activity
          </Primary>
        </>
      );
      break;
    }
    case 'reset':
      title = 'Reset demo?';
      body = (
        <>
          <p>This restores the starting prices and balances and clears this tab’s demo activity.</p>
          <Primary action="start" onClick={reset}>
            Reset demo
          </Primary>
          <button className="again" data-do="close" onClick={close}>
            Cancel
          </button>
        </>
      );
  }
  return (
    <>
      <div className="line sheet-heading">
        <h2 id="modalTitle">{title}</h2>
        <button className="round close" onClick={close} data-do="close" aria-label="Close">
          <Icon name="close" />
        </button>
      </div>
      {body}
    </>
  );
}

// Aceternity Animated Modal, with a contained tab order and an inert underlying workspace.
export function Overlay(props) {
  const { modal, close } = props,
    ref = useRef(null),
    active = useIsPresent(),
    reduce = useReducedMotion();
  useLayoutEffect(() => {
    if (!active) return;
    const panel = ref.current;
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.querySelector('.close').focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = old;
    };
  }, [modal, active]);
  function keys(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
    if (e.key !== 'Tab') return;
    const controls = [...ref.current.querySelectorAll('button:not([disabled])')];
    const start = controls[0],
      end = controls.at(-1);
    if (e.shiftKey && e.target === start) {
      e.preventDefault();
      end.focus();
    }
    if (!e.shiftKey && e.target === end) {
      e.preventDefault();
      start.focus();
    }
  }
  return (
    <motion.div
      className="veil"
      inert={!active}
      aria-hidden={!active || undefined}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduce ? 0 : 0.2 }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && active) close();
      }}
      style={{ pointerEvents: active ? 'auto' : 'none' }}
    >
      <motion.div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modalTitle"
        className="sheet"
        onKeyDown={active ? keys : undefined}
        initial={reduce ? false : { opacity: 0, y: 22, rotateX: 7, scale: 0.945 }}
        animate={{ opacity: 1, y: 0, scale: 1, rotateX: 0 }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.97 }}
        transition={{ duration: reduce ? 0 : 0.34, ease }}
      >
        <Scene mode="sheet-content" key={modal.type}>
          <Content {...props} />
        </Scene>
      </motion.div>
    </motion.div>
  );
}

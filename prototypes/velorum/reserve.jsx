import { motion } from 'motion/react';
import { model, names, symbols } from './vault.js';
import { Icon, Token, Coin, palette } from './marks.jsx';
import { fmt, usd, nice, price } from './format.js';
import { Atlas } from './components/ui/constellation.jsx';
import { AnimatedTooltip, NumberFlow, HoverEffect } from './components/ui/atelier.jsx';

export function Summary({ v, open }) {
  const m = model(v);
  return (
    <section className="summary" aria-label="Vault overview">
      <Atlas />
      <div className="numbers">
        <h1>
          Total reserve
          <AnimatedTooltip label="How eUSD keeps a $1 unit value" side="left">
            <button
              data-do="about"
              aria-label="How eUSD works"
              className="info"
              onClick={() => open('about')}
            >
              <Icon name="info" size={16} />
            </button>
          </AnimatedTooltip>
        </h1>
        <div className={'total' + (m.total >= 100000 ? ' long' : '')}>
          <span className="currency">$</span>
          <NumberFlow value={fmt(m.total)} />
        </div>
        <div className="rates">
          <span>
            1 eUSD <span className="math">=</span> $1.00
          </span>
          <span>
            1 weUSD <span className="math">=</span> {nice(m.rate, 5)} eUSD
          </span>
        </div>
      </div>
      <div className="portfolio">
        <button
          onClick={() => open('wallet')}
          aria-label={'Your eUSD balance ' + fmt(m.balance)}
          data-do="liquid"
        >
          <Coin size="var(--balance-size)" />
          <span>
            <small>Your eUSD</small>
            <b id="liquid">
              <NumberFlow value={fmt(m.balance)} />
            </b>
          </span>
        </button>
        <button
          onClick={() => open('wallet')}
          aria-label={'Your weUSD balance ' + fmt(v.locked)}
          data-do="locked"
        >
          <Coin wrapped size="var(--balance-size)" />
          <span>
            <small>Your weUSD</small>
            <b id="locked">
              <NumberFlow value={fmt(v.locked)} />
            </b>
          </span>
        </button>
      </div>
    </section>
  );
}
export function AssetList({ v, open, selected, setSelected, modal }) {
  const m = model(v);
  return (
    <section className="reserves">
      <div className="line table-heading">
        <h2>Reserve basket</h2>
        <button className="quiet" data-do="details" onClick={() => open('details')}>
          Vault details <Icon name="diagonal" size={15} />
        </button>
      </div>
      <div className="columns heads" aria-hidden="true">
        <span>Asset</span>
        <span>Unit price</span>
        <span>Reserve value</span>
        <span>Weight</span>
        <span />
      </div>
      <div id="assets" onPointerLeave={() => setSelected(null)}>
        {symbols.map((s, i) => (
          <button
            key={s}
            data-asset={i}
            data-active={i === selected}
            className="columns asset"
            onFocus={() => setSelected(i)}
            onBlur={() => setSelected(null)}
            onPointerEnter={(e) => {
              if (e.pointerType !== 'touch') setSelected(i);
            }}
            onClick={() => {
              setSelected(null);
              open('asset', i);
            }}
            aria-label={
              names[i] +
              ', ' +
              s +
              ', unit price ' +
              price(m.prices[i]) +
              ', reserve value ' +
              usd(m.total * m.weights[i]) +
              ', weight ' +
              nice(m.weights[i] * 100, 2) +
              '%'
            }
            style={{ '--tone': palette[i] }}
          >
            <HoverEffect active={i === selected} id="asset-hover" />
            <span className="asset-name">
              <Token
                size="var(--asset-size)"
                index={i}
                shared={!(modal?.type === 'asset' && modal.index === i)}
              />
              <span>
                <b>{s}</b>
                <small>{names[i]}</small>
              </span>
            </span>
            <span>{price(m.prices[i])}</span>
            <b>{usd(m.total * m.weights[i])}</b>
            <span className="weight">
              <span className="track">
                <motion.span
                  initial={false}
                  animate={{ scaleX: m.weights[i] }}
                  transition={{ duration: 0.47 }}
                />
              </span>
              <span>{nice(m.weights[i] * 100, 1)}%</span>
            </span>
            <Icon className="eject" name="diagonal" size={15} />
          </button>
        ))}
      </div>
    </section>
  );
}

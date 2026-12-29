import { motion } from 'motion/react';
import { assets, feeds, legacy, symbols } from '@/lib/model';
import { Icon, Token, Coin, palette } from './marks.jsx';
import { formatUnits as fmt, money, price, summarize, weight, USD, SHARES } from '@/lib/units';
import { Atlas } from './components/ui/constellation.jsx';
import { AnimatedTooltip, NumberFlow, HoverEffect } from './components/ui/atelier.jsx';

export function Summary({ vault, connected, balances, open }) {
  const liquid = balances ? summarize(balances.eusd, USD) : '—';
  const locked = balances ? summarize(balances.wrapped, SHARES) : '—';
  const rate = summarize(vault.rate, USD);
  const wrappedRate = <>1 weUSD {rate === fmt(vault.rate, USD) ? '=' : '≈'} {rate} eUSD</>;
  return (
    <section className="summary" data-connected={connected} aria-label="Vault overview">
      <Atlas />
      <div className="numbers">
        <h1>
          Assets backing eUSD <span className="compact-network">Testnet</span>
          <AnimatedTooltip label="Why your eUSD balance changes">
            <button
              data-do="about"
              aria-label="How eUSD works"
              className="info"
              aria-haspopup="dialog"
              onClick={() => open('about')}
            >
              <Icon name="info" size={18} />
            </button>
          </AnimatedTooltip>
        </h1>
        <div className={'total' + (vault.supply >= 1000000000000n ? ' long' : '')}>
          <span className="currency">$</span>
          <NumberFlow value={fmt(vault.supply, USD, 2, 2)} />
        </div>
        <div className="rates">
          <span>1 eUSD = $1.00</span>
          <span>{wrappedRate}</span>
        </div>
      </div>
      {connected ? <div className="portfolio">
        <button
          onClick={() => open('balances')}
          title={balances ? fmt(balances.eusd) + ' eUSD · Open portfolio' : 'Open portfolio'}
          data-do="liquid"
        >
          <Coin size="var(--balance-size)" />
          <span>
            <small>Your eUSD</small>
            <b id="liquid">
              <NumberFlow value={liquid} />
            </b>
          </span>
        </button>
        <button
          onClick={() => open('balances')}
          title={balances ? fmt(balances.wrapped, SHARES) + ' weUSD · Open portfolio' : 'Open portfolio'}
          data-do="locked"
        >
          <Coin wrapped size="var(--balance-size)" />
          <span>
            <small>Your weUSD</small>
            <b id="locked">
              <NumberFlow value={locked} />
            </b>
          </span>
        </button>
      </div> : (
        <button className="token-difference" onClick={() => open('about')} aria-haspopup="dialog">
          <span>
            <Coin size="var(--balance-size)" />
            <span><b>1 eUSD = $1.00</b><small>Your balance adjusts</small></span>
          </span>
          <span>
            <Coin wrapped size="var(--balance-size)" />
            <span><b>{wrappedRate}</b><small>The token price adjusts</small></span>
          </span>
          <Icon name="diagonal" size={15} />
        </button>
      )}
    </section>
  );
}
export function AssetList({ vault, open, selected, setSelected }) {
  const total = vault.basket.reduce((sum, row) => sum + row.value_usd, 0n);
  const weights = vault.basket.map(row => weight(row.value_usd, total));
  const live = feeds.filter(feed => vault.live[feed]).length;
  const simulated = vault.live.CETES === false ? 1 : 0;
  const unknown = feeds.filter(feed => vault.live[feed] === null).length;
  const prices = vault.basket.map(row => price(row.price_usd));
  return (
    <section className="reserves" aria-labelledby="basket-heading">
      <div className="line table-heading">
        <h2 id="basket-heading">{legacy ? 'Reserve basket' : 'All-Weather basket'}</h2>
        <button className="quiet" data-do="details" onClick={() => open('vault')}>
          Vault details <Icon name="diagonal" size={15} />
        </button>
      </div>
      <p className="backing-copy">{legacy
        ? 'The basket tracks the US dollar, the euro, Mexican government bills, Apple and NVIDIA.'
        : 'The basket tracks corporate loans, US Treasury bills, Mexican government bills and gold.'}</p>
      <div className="columns heads" aria-hidden="true">
        <span>Asset</span>
        <span className="unit-price">Unit price</span>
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
            aria-haspopup="dialog"
            onFocus={() => setSelected(i)}
            onBlur={() => setSelected(null)}
            onPointerEnter={(e) => {
              if (e.pointerType !== 'touch') setSelected(i);
            }}
            onClick={() => {
              setSelected(null);
              open(s);
            }}
            style={{ '--tone': palette[i] }}
          >
            <HoverEffect active={i === selected} id="asset-hover" />
            <span className="asset-name">
              <Token size="var(--asset-size)" symbol={s} />
              <span>
                <b>{s}</b>
                <small>{s === 'deJAAA' ? 'AAA CLOs' : s === 'deJTRSY' ? 'US T‑bills' :
                    s === 'tCETES' || s === 'CETES' ? 'Mexican T‑bills' : assets[s].name}</small>
              </span>
            </span>
            <span className="unit-price"><span className="sr-only">Unit price </span>{prices[i]}</span>
            <b><span className="sr-only">Reserve value </span>{money(vault.basket[i].value_usd)}</b>
            <span className="weight">
              <span className="track">
                <motion.span
                  initial={false}
                  animate={{ scaleX: weights[i] / 100 }}
                  transition={{ duration: 0.47 }}
                />
              </span>
              <span><span className="sr-only">Weight </span>{weights[i].toFixed(1)}%</span>
            </span>
            <Icon className="eject" name="diagonal" size={15} />
          </button>
        ))}
      </div>
      <button className="feed-summary" onClick={() => open('vault')}>
        <Icon name="info" size={14} />
        {legacy ? <>{live} live · {feeds.length - live - simulated - unknown} fallback · {simulated} simulated</>
          : <>Prices based on a RedStone snapshot</>}
        {unknown > 0 && " · " + unknown + " unavailable"}
      </button>
    </section>
  );
}

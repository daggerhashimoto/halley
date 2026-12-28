import { useState } from 'react';
import { motion } from 'motion/react';
import { names, symbols, model, transact, split } from './vault.js';
import { usd, pct, nice, fmt } from './format.js';
import { Coin, Token, Icon, Star } from './marks.jsx';
import { StatefulButton } from './components/ui/stateful-button.jsx';
import { NumberFlow, ease } from './components/ui/atelier.jsx';
import { Pair } from './trade.jsx';

function Scale({ id, title, value, onChange, min = -30, max = 30 }) {
  const progress = ((value - min) / (max - min)) * 100;
  return (
    <div className="scale">
      <div className="line">
        <label htmlFor={id}>{title}</label>
        <output htmlFor={id} className={value < 0 ? 'loss' : value > 0 ? 'gain' : ''}>
          {pct(value)}
        </output>
      </div>
      <div
        className="engraving"
        style={{ '--point': progress + '%', '--origin': (-min / (max - min)) * 100 + '%' }}
      >
        <div className="marks" aria-hidden="true">
          {Array.from({ length: max - min + 1 }, (_, i) => (
            <i key={i} style={{ height: i % 10 === 0 ? 15 : i % 5 === 0 ? 11 : 6 }} />
          ))}
        </div>
        <div className="gauge">
          <i />
        </div>
        <span className="needle">
          <Star size={14} />
        </span>
        <input
          id={id}
          aria-valuetext={pct(value)}
          type="range"
          min={min}
          max={max}
          value={value}
          step="1"
          onChange={(e) => onChange(+e.target.value)}
        />
      </div>
      <div className="line scale-ends">
        <button onClick={() => onChange(min)}>{pct(min)}</button>
        <button data-do="zero" onClick={() => onChange(0)}>
          Reset
        </button>
        <button onClick={() => onChange(max)}>{pct(max)}</button>
      </div>
    </div>
  );
}
function Delta({ from, to }) {
  return (
    <span className="delta">
      <span>{from}</span>
      <Icon name="arrow" size={16} />
      <NumberFlow value={to} />
    </span>
  );
}
export function Simulator({ v, market, setMarket, complete }) {
  const [shock, adjust] = useState(-20);
  const a = model(v),
    b = model(v, shock, market);
  const beyond = b.rate < 0.05 || b.rate > 10;
  return (
    <div className="lab">
      <h2>Simulate a rebase</h2>
      <p>Change an asset price to see how the reserve and your balances would move.</p>
      <div className="chooser">
        {market < 0 ? (
          <span className="stack">
            {symbols.map((s, i) => (
              <Token key={s} index={i} size={22} />
            ))}
          </span>
        ) : (
          <Token index={market} size={26} />
        )}
        <span>{market < 0 ? 'All five assets' : names[market]}</span>
        <Icon name="chevron" size={16} />
        <select
          id="market"
          aria-label="Asset to simulate"
          value={market}
          onChange={(e) => setMarket(+e.target.value)}
        >
          <option value="-1">All five assets</option>
          {symbols.map((s, i) => (
            <option key={s} value={i}>
              {s} · {names[i]}
            </option>
          ))}
        </select>
      </div>
      <Scale id="shock" title="Price change" value={shock} onChange={adjust} />
      <div id="impact">
        <Pair label="Projected reserve">
          <NumberFlow value={usd(b.total)} />
        </Pair>
        <Pair
          label={
            <span className="inline">
              <Coin size={23} />
              Your eUSD
            </span>
          }
        >
          <Delta from={fmt(a.balance)} to={fmt(b.balance)} />
        </Pair>
        <Pair
          label={
            <span className="inline">
              <Coin size={23} wrapped />
              Your weUSD
            </span>
          }
        >
          <span className="fixed-note">Fixed</span> {nice(v.locked, 5)}
        </Pair>
        <Pair label="1 weUSD after">
          <NumberFlow value={nice(b.rate, 6)} /> eUSD
        </Pair>
      </div>
      <StatefulButton
        action="rebase"
        disabled={!shock || beyond}
        onClick={() => transact(v, 'Rebase', shock, market)}
        onComplete={complete}
      >
        {beyond ? 'Outside the demo range' : !shock ? 'Choose a price change' : 'Apply demo rebase'}
      </StatefulButton>
    </div>
  );
}

function RiskTrack({ start, amount, max, label }) {
  const width = (n) => (n / max) * 100 + '%';
  const shares = [Math.min(100, amount), Math.max(0, amount - 100)];
  return (
    <div className={'risk-chart-row ' + (start ? 'start' : '')}>
      <span>{label}</span>
      <div className="tranches" aria-hidden="true">
        {shares.map((n, i) => (
          <motion.span
            key={i}
            initial={false}
            animate={{ width: width(n) }}
            transition={{ duration: 0.2, ease }}
          />
        ))}
        <i style={{ left: width(100) }} />
      </div>
      <b>{usd(amount)}</b>
    </div>
  );
}
export function Risk() {
  const [value, change] = useState(-20);
  const { senior, junior, collateral } = split(value);
  const outcome =
    value > 0
      ? 'xBASKET gains ' + usd(collateral - 150) + '. The sUSD claim stays at $100.'
      : value === 0
        ? 'Both holdings keep their starting value.'
        : senior < 100
          ? 'xBASKET loses all $50. sUSD absorbs the remaining ' + usd(100 - senior) + '.'
          : 'xBASKET absorbs the entire ' +
            usd(150 - collateral) +
            ' loss. The sUSD claim stays at $100.';
  return (
    <div className="lab risk">
      <h2>Who takes the loss?</h2>
      <p>
        $150 of weUSD backs two tokens. xBASKET absorbs the first $50 in losses before they reach sUSD.
      </p>
      <Scale id="risk" title="Collateral change" value={value} min={-60} onChange={change} />
      <div id="split">
        <div className="risk-chart">
          <RiskTrack start label="Before" max={Math.max(150, collateral)} amount={150} />
          <RiskTrack label="After" max={Math.max(150, collateral)} amount={collateral} />
        </div>
        <Pair
          label={
            <span className="inline">
              <i className="key" />
              sUSD
            </span>
          }
        >
          <Delta from="$100" to={usd(senior)} />
        </Pair>
        <Pair
          label={
            <span className="inline">
              <i className="key second" />
              xBASKET
            </span>
          }
        >
          <Delta from="$50" to={usd(junior)} />
        </Pair>
      </div>
      <p id="outcome" aria-live="polite">
        {outcome}
      </p>
      <div className="disclosure">
        <Icon name="info" size={16} />
        Separate illustration with a fixed $100 sUSD claim. Your demo wallet stays unchanged.
      </div>
    </div>
  );
}

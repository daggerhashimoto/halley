import { useRef, useEffect, useState } from 'react';
import { model, apply, limit, symbols, transact } from './vault.js';
import { usd, nice, money, bounded, denomination } from './format.js';
import { Token, Icon, Coin } from './marks.jsx';
import { Tabs } from './components/ui/tabs.jsx';
import { StatefulButton } from './components/ui/stateful-button.jsx';
import { Primary, NumberFlow, AnimatedTooltip, Scene } from './components/ui/atelier.jsx';
import { BackgroundBeams } from './components/ui/constellation.jsx';

export function Pair({ label, children, cls = '' }) {
  return (
    <div className={'pair ' + cls}>
      <span>{label}</span>
      <b>{children}</b>
    </div>
  );
}
export function Basket({ m, n }) {
  return (
    <div className="breakdown">
      {symbols.map((s, i) => (
        <div className="allocation" key={s}>
          <span className="inline">
            <Token size={25} index={i} />
            {s}
          </span>
          <span>{nice((n * m.weights[i]) / m.prices[i])}</span>
          <b>{money(n * m.weights[i])}</b>
        </div>
      ))}
    </div>
  );
}

const tabs = ['Mint', 'Redeem', 'Wrap'].map((value) => ({ value, title: value }));
function Assembly({ m, n, mint, preview, selected, setSelected }) {
  const [pulse, trigger] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => trigger((k) => k + 1), 160);
    return () => clearTimeout(timer);
  }, [n, mint]);
  return (
    <section className="assembly">
      <div className="line">
        <h3>{mint ? 'You deposit' : 'You receive'}</h3>
        <button className="quiet" data-do="quote" onClick={preview}>
          Breakdown
          <Icon name="diagonal" size={14} />
        </button>
      </div>
      <div className="flow" id="quote">
        <div className="items" onPointerLeave={() => setSelected(null)}>
          {symbols.map((s, i) => (
            <button
              key={s}
              className="ingredient"
              aria-label={
                nice((n * m.weights[i]) / m.prices[i]) +
                ' ' +
                s +
                ' worth ' +
                money(n * m.weights[i]) +
                '. Open breakdown'
              }
              data-current={selected === i}
              onPointerEnter={(e) => {
                if (e.pointerType !== 'touch') setSelected(i);
              }}
              onFocus={() => setSelected(i)}
              onBlur={() => setSelected(null)}
              onClick={() => {
                setSelected(null);
                preview();
              }}
            >
              <Token index={i} size="var(--piece)" />
              <span>{s}</span>
              <b>{nice((n * m.weights[i]) / m.prices[i])}</b>
            </button>
          ))}
        </div>
        <BackgroundBeams enabled={n > 0} reverse={!mint} trigger={pulse} active={selected} />
      </div>
      <div className="line quote-total">
        <span>Basket value</span>
        <b>
          <NumberFlow value={money(n)} />
        </b>
      </div>
    </section>
  );
}
function Wrapper({ n, m, reverse, un }) {
  const output = un ? n * m.rate : n / m.rate;
  return (
    <div className="wrapping">
      <div className="swap-line">
        <AnimatedTooltip label={un ? 'Switch to wrap' : 'Switch to unwrap'}>
          <button
            className="lift"
            aria-label={un ? 'Switch to wrap' : 'Switch to unwrap'}
            data-do="reverse"
            onClick={reverse}
          >
            <Icon name="swap" size={17} />
          </button>
        </AnimatedTooltip>
      </div>
      <div className="amount-block target">
        <h3>You receive</h3>
        <div className="line output">
          <span id="receive" className={nice(output).length > 8 ? 'long' : ''}>
            <NumberFlow value={nice(output)} />
          </span>
          <span className="denom">
            <Coin shared wrapped={!un} />
            {un ? 'eUSD' : 'weUSD'}
          </span>
        </div>
      </div>
      <p>
        {un
          ? 'Your eUSD balance will adjust with the next rebase.'
          : 'Each weUSD holds one share. After a rebase, your weUSD count stays fixed while its value changes.'}
      </p>
      <Pair label="Exchange rate">1 weUSD = {nice(m.rate)} eUSD</Pair>
    </div>
  );
}
export function focusStep(heading) {
  heading?.focus({ preventScroll: true });
  if (innerWidth < 861) heading?.closest('.ticket')?.scrollIntoView({ block: 'start' });
}
function Review({ v, n, mode, edit, complete }) {
  const heading = useRef(null);
  useEffect(() => {
    focusStep(heading.current);
    const cancel = (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !heading.current?.closest('[inert]')) edit();
    };
    document.addEventListener('keydown', cancel);
    return () => document.removeEventListener('keydown', cancel);
  }, []);
  const next = { ...v };
  apply(next, mode, n);
  const m = model(next),
    un = mode === 'Unwrap',
    mint = mode === 'Mint';
  const wrap = un || mode === 'Wrap',
    name = mode.toLowerCase();
  return (
    <Scene mode="review">
      <div className="line">
        <h2 ref={heading} tabIndex={-1}>
          Review {name}
        </h2>
        <button className="quiet" data-do="edit" onClick={edit}>
          <Icon name="edit" size={14} /> Edit
        </button>
      </div>
      <div className="summary-quote">
        <Coin shared size={52} wrapped={un} shine />
        <span>
          <small>{mint ? 'You receive' : 'You ' + name}</small>
          <strong>
            {nice(n)} {denomination(mode)}
          </strong>
        </span>
      </div>
      {wrap ? (
        <>
          <Pair label="You receive">
            {nice(un ? n * m.rate : n / m.rate)} {un ? 'eUSD' : 'weUSD'}
          </Pair>
          <Pair label="New weUSD balance">{nice(next.locked)}</Pair>
          <Pair label="Value per weUSD">{nice(m.rate)} eUSD</Pair>
        </>
      ) : (
        <>
          <div className="line list-header">
            <h3>{mint ? 'Basket deposit' : 'Basket returned'}</h3>
            <b>{usd(n)}</b>
          </div>
          <Basket m={m} n={n} />
        </>
      )}
      <Pair label="New eUSD balance">{nice(m.balance)}</Pair>
      <div className="disclosure">
        <Icon name="shield" size={16} />
        Only your demo wallet will change.
      </div>
      <StatefulButton onClick={() => transact(v, mode, n)} onComplete={complete} action="confirm">
        Confirm {name}
      </StatefulButton>
    </Scene>
  );
}

export function Trade({ v, mode, setMode, amount, setAmount, open, complete, selected, setSelected }) {
  const [review, setReview] = useState(false);
  const input = useRef(null),
    returning = useRef(false);
  const n = Number(amount) || 0,
    un = mode === 'Unwrap',
    wrap = un || mode === 'Wrap',
    mint = mode === 'Mint',
    m = model(v);
  const max = limit(v, mode),
    token = denomination(mode);
  const error =
    n > max + 1e-9
      ? (mint
          ? 'The basket covers up to ' + nice(max) + ' eUSD.'
          : 'Only ' + nice(max) + ' ' + token + ' available.') + ' Try Max.'
      : n > 0 && n < 0.01
        ? 'Enter at least 0.01 ' + token + '.'
        : '';
  const valid = !error && n >= 0.01;
  useEffect(() => {
    if (!review && returning.current) {
      returning.current = false;
      input.current?.focus({ preventScroll: true });
    }
  }, [review]);
  function edit() {
    returning.current = true;
    setReview(false);
  }
  function change(e) {
    const x = e.target.value.trim().replace(',', '.');
    if (/^\d{0,7}(\.\d{0,7})?$/.test(x)) setAmount(x);
  }
  function quick(f) {
    setAmount(bounded(max * f));
  }
  if (review) return <Review v={v} n={n} mode={mode} edit={edit} complete={complete} />;
  return (
    <div className="trade">
      <Tabs id="trade" label="Trade type" tabs={tabs} active={un ? 'Wrap' : mode} onChange={setMode}>
        <div className="amount-block">
          <div className="line">
            <label htmlFor="quantity">{mode} amount</label>
            <div className="shortcuts">
              <button data-do="half" onClick={() => quick(0.5)}>
                50%
              </button>
              <button data-do="max" onClick={() => quick(1)}>
                Max
              </button>
            </div>
          </div>
          <div className="line input">
            <input
              id="quantity"
              type="text"
              inputMode="decimal"
              spellCheck="false"
              autoComplete="off"
              aria-invalid={!!error}
              ref={input}
              aria-describedby="available amount-error"
              value={amount}
              onChange={change}
              placeholder="0"
              className={
                amount.length > 10
                  ? 'tiny'
                  : amount.length > 7
                    ? 'wide'
                    : amount.length > 5
                      ? 'medium'
                      : ''
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' && valid) setReview(true);
              }}
            />
            <AnimatedTooltip label={un ? 'Fixed share count' : 'Rebasing dollar balance'} side="right">
              <button className="denom" aria-label="About this currency" onClick={() => open('about')}>
                <Coin wrapped={un} />
                {token}
              </button>
            </AnimatedTooltip>
          </div>
          <div className="line capacity">
            <span>≈ {usd(un ? n * m.rate : n)}</span>
            <span id="available">
              {mint ? 'Limit' : 'Available'}{' '}
              <b>
                {nice(max, 5)} {token}
              </b>
            </span>
          </div>
        </div>
        <div className="error" role="status" id="amount-error">
          {error}
        </div>
        {wrap ? (
          <Wrapper m={m} n={n} un={un} reverse={() => setMode(un ? 'Wrap' : 'Unwrap')} />
        ) : (
          <Assembly
            m={m}
            n={n}
            mint={mint}
            preview={() => open('quote', n)}
            {...{ selected, setSelected }}
          />
        )}
        <Primary action="review" disabled={!valid} onClick={() => setReview(true)}>
          Review {mode.toLowerCase()}
        </Primary>
      </Tabs>
    </div>
  );
}

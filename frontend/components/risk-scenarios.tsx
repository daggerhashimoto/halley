import { settlementCoverage, seniorShare } from "@/lib/model";
import { useRef } from "react";
import type { TrancheState } from "@/lib/read";
import { compareHoldings, exampleStake, firstSeniorLoss } from "@/lib/risk";
import { dollarValue, formatUnits as fmt, quantity, weight } from "@/lib/units";
import { Delta, Pair, Scale } from "./instruments";
import { Coin, Icon, Primary, Ticket } from "./ui";

type Scenario = { pool: TrancheState; move: number; change: (move: number) => void };
type Result = ReturnType<typeof compareHoldings>;

export function Presets({ move, change }: Omit<Scenario, "pool">) {
  return <div className="shock-tools">
    <div className="shock-presets" role="group" aria-label="Pool change">
      {[-10, 0, 10].map(n => <button type="button" key={n} aria-pressed={move === n} onClick={() => change(n)}>
        {n === 0 ? "No change" : n < 0 ? "−10%" : "+10%"}
      </button>)}
    </div>
    <details className="more custom-move"><summary>Custom change</summary>
      <Scale label="Pool change" range={100} value={move} change={change} />
    </details>
  </div>;
}

const riskTokens = [
  ["sUSD", "First claim"], ["xBASKET", "Remaining value"], ["weUSD", "Follows basket"],
] as const;

export function StakeValues({ result, bars = false, stake = exampleStake }: {
  result: Pick<Result, "weUSD" | "sUSD" | "xBASKET"> & { eUSD?: bigint | null }; bars?: boolean; stake?: bigint;
}) {
  const outcomes = result.eUSD === undefined ? riskTokens : [
    ["eUSD", "Count changes"], ["weUSD", "Price changes"], ["sUSD", "Losses last"], ["xBASKET", "Losses first"],
  ] as const;
  const maximum = outcomes.reduce((max, [token]) => {
    const value = result[token] ?? 0n;
    return value > max ? value : max;
  }, stake);
  return <div className={bars ? "risk-chart stake-values" : "stake-values"} aria-live="polite" aria-atomic="true">
    {outcomes.map(([token, label]) => {
      const value = result[token] ?? null;
      return <div key={token} data-symbol={token} className="outcome">
        <span className="token-name"><Coin symbol={token} size={36} />{token}</span>
        {bars && <>
          <span className="outcome-role">{label}</span>
          <span className="result-track" aria-hidden="true">
            <span style={{ width: weight(value ?? 0n, maximum) + "%" }} />
            {maximum > stake && <i style={{ left: weight(stake, maximum) + "%" }} />}
          </span>
        </>}
        <b>{value === null ? "Unavailable" : dollarValue(value)}</b>
      </div>;
    })}
    {bars && maximum > stake && <small>The line marks the original ${fmt(stake)}.</small>}
    {outcomes.some(([token]) => result[token] === null) && <small>A comparison needs a position with a positive starting value.</small>}
  </div>;
}

export function PositionExample({ pool, move, change, back, gains }: Scenario & {
  back: () => void; gains: () => void;
}) {
  const result = compareHoldings(pool, move);
  const heading = useRef<HTMLHeadingElement>(null);
  const { after } = result;
  const juniorLoss = pool.junior_nav_usd - after.junior;
  const seniorLoss = pool.eff_senior_nav_usd - after.senior;
  const threshold = firstSeniorLoss(pool);
  function poolValue(from: bigint, to: bigint) {
    return from === to ? dollarValue(to) : <Delta from={dollarValue(from)} to={dollarValue(to)} />;
  }
  return <div className="spread workspace-view risk lesson-view position-example">
    <section>
      <button className="link back-link" onClick={back}><Icon name="arrow" />Back to positions</button>
      <h1>What happens to $10?</h1>
      <p className="intro-copy">Compare $10 in each position with keeping $10 in weUSD. Try a change in the pool’s value.</p>
      <Presets move={move} change={change} />
      <h2 ref={heading} tabIndex={-1}>{move === 0 ? "At the current pool value" :
        <>If the pool {move > 0 ? "rises" : "falls"} <em>{Math.abs(move)}%</em></>}</h2>
      <StakeValues result={result} />
      <p className="ticket-note">Local example · Before settlement · No transaction</p>
    </section>
    <Ticket title="Pool breakdown">
      <h2>How the split works</h2>
      <p className="lesson-copy" aria-live="polite">
        {!move ? "sUSD has the first claim on the pool. xBASKET holds the rest. Keeping weUSD means you follow the basket directly." :
          seniorLoss > 0n ? <>{juniorLoss > 0n && <>xBASKET absorbs {dollarValue(juniorLoss)}. </>}
            The remaining {dollarValue(seniorLoss)} comes from sUSD.</> :
          juniorLoss > 0n ? <>xBASKET absorbs the {dollarValue(juniorLoss)} drop, so sUSD keeps its value.</> :
          move > 0 ? <>{seniorLoss < 0n && <>sUSD first recovers {dollarValue(-seniorLoss)}. </>}
            {juniorLoss < 0n ? <>xBASKET gains {dollarValue(-juniorLoss)} before settlement. </>
              : "The pool is still covering the sUSD claim. "}
            Settlement can share new gains with sUSD.</> : "The pool’s value has not changed."}
      </p>
      <Pair label="Entire pool">{poolValue(pool.total_nav_usd, after.total)}</Pair>
      <Pair label={<span className="token-name"><Coin symbol="sUSD" />sUSD</span>}>
        {poolValue(pool.eff_senior_nav_usd, after.senior)}
      </Pair>
      <Pair label={<span className="token-name"><Coin symbol="xBASKET" />xBASKET</span>}>
        {poolValue(pool.junior_nav_usd, after.junior)}
      </Pair>
      {threshold !== null && <details className="more">
        <summary>When would sUSD lose value?</summary>
        <p className="help">{pool.junior_nav_usd > 0n ?
          <>In today’s pool, xBASKET can absorb {dollarValue(pool.junior_nav_usd)}. Any further loss reduces sUSD.</> :
          "xBASKET has no value left, so any further loss reduces sUSD."}</p>
        <button className="link" onClick={() => {
          change(threshold);
          requestAnimationFrame(() => {
            heading.current?.focus({ preventScroll: true });
            heading.current?.scrollIntoView({ block: "center" });
          });
        }}>Try a {Math.abs(threshold)}% drop <Icon name="right" /></button>
      </details>}
      <Primary onClick={gains}>How gains are shared <Icon name="arrow" /></Primary>
    </Ticket>
  </div>;
}

function signedChange(value: bigint) {
  return value < 0n ? "−" + dollarValue(-value) : value > 0n ? "+" + dollarValue(value) : "$0.00";
}

export function Gains({ pool, move, change, back, details }: Scenario & { back: () => void; details: () => void }) {
  const result = compareHoldings(pool, move, true);
  const { after, paid, owed } = result;
  const gain = after.total - pool.total_nav_usd;
  const senior = after.senior - pool.eff_senior_nav_usd;
  const junior = after.junior - pool.junior_nav_usd;
  return <div className="spread workspace-view risk lesson-view">
    <section>
      <button className="link back-link" onClick={back}><Icon name="arrow" />Back to positions</button>
      <h1>How are gains shared?</h1>
      <p className="intro-copy">Example if weUSD rises {move}% and the pool settles.</p>
      <div className="shock-presets" role="group" aria-label="Price increase">
        {[5, 10, 20].map(p => <button key={p} aria-pressed={move === p} onClick={() => change(p)}>+{p}%</button>)}
      </div>
      <div className="gain-amount" aria-live="polite">
        <span>{dollarValue(pool.total_nav_usd)}</span><Icon name="arrow" size={32} /><span>{dollarValue(after.total)}</span>
      </div>
      <h2>Where the {dollarValue(gain)} goes</h2>
      {gain > 0n && junior >= 0n && <div className="split-gain" aria-hidden="true">
        <div style={{ width: weight(senior, gain) + "%" }} />
      </div>}
      <div className="gain-key">
        <span><Coin symbol="sUSD" />sUSD <b>{signedChange(senior)}</b></span>
        <span><Coin symbol="xBASKET" />xBASKET <b>{signedChange(junior)}</b></span>
      </div>
      <p className="lesson-copy">
        {senior > paid && <>sUSD first recovers {dollarValue(senior - paid)} of its shortfall. </>}
        {owed ? <>sUSD can earn {seniorShare}% of the growth on its own {dollarValue(pool.senior_nav_usd)} portion above the previous paid price.
          {paid < owed && " Only part can settle while keeping " + settlementCoverage + "% backing."} </> :
          "There are no new gains to settle above the previous paid price. "}
        {junior < 0n ? "Settlement also transfers previously earned gains from xBASKET to sUSD." : "xBASKET gets the rest."}
      </p>
      <button className="link detail-link" onClick={details}>How settlement works <Icon name="right" /></button>
    </section>
    <Ticket title="Gains example">
      <h2>If you started with $10</h2>
      <p className="intro-copy">Value after settlement</p>
      <StakeValues result={result} />
      <p className="lesson-copy">sUSD only shares in new highs when the pool has enough backing. xBASKET takes losses first.</p>
      <details className="more"><summary>Calculation details</summary>
        <Pair label="Previous paid price">{quantity(pool.hwm_rate)} eUSD</Pair>
        <Pair label="Example weUSD price">{quantity(result.rate)} eUSD</Pair>
        <Pair label="Eligible for sUSD">{dollarValue(owed)}</Pair>
        <Pair label="Paid to sUSD">{dollarValue(paid)}</Pair>
        <p className="help">Assumes a live valuation, no deposits or withdrawals and at least {settlementCoverage}% backing after any payment.</p>
        <p className="help">Calculations use unrounded amounts. Displayed totals can differ by a cent.</p>
      </details>
      <Primary onClick={back}>Back to positions</Primary>
      <p className="ticket-note">Example only · No transaction</p>
    </Ticket>
  </div>;
}

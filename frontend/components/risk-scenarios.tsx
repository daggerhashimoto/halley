import { useState, type ReactNode } from "react";
import { tokenLabel, type VaultConfig } from "@/lib/vaults";
import type { TrancheState } from "@/lib/read";
import { compareHoldings, exampleStake, firstSeniorLoss, type depositImpact, type Position } from "@/lib/risk";
import { dollarValue, formatUnits as fmt, quantity, weight } from "@/lib/units";
import { useVault } from "./vault-context";
import { Scale } from "./instruments";
import { Coin, Icon } from "./ui";
import { Constellation, PositionButton, positions, RiskSeal, type Choices } from "./risk-positions";

type Result = ReturnType<typeof compareHoldings>;
type Scenario = { pool: TrancheState; move: number; change: (move: number) => void };
type Impact = ReturnType<typeof depositImpact>;

const riskTokens = [
  ["sUSD", "First claim"], ["xBASKET", "Remaining value"], ["weUSD", "Follows basket"],
] as const;

export function StakeValues({ result, bars = false, stake = exampleStake }: {
  result: Pick<Result, "weUSD" | "sUSD" | "xBASKET"> & { eUSD?: bigint | null }; bars?: boolean; stake?: bigint;
}) {
  const cfg = useVault();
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
        <span className="token-name"><Coin symbol={token} size={36} />{tokenLabel(cfg, token)}</span>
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

function Movement({ move, change }: Omit<Scenario, "pool">) {
  return <div className="rs-changes" role="group" aria-label="Basket change">
    {[10, -10].map(n => <button type="button" key={n} aria-pressed={move === n} onClick={() => change(n)}>
      <Icon name={n > 0 ? "up" : "crash"} />
      {n > 0 ? "Basket grows 10%" : "Basket falls 10%"}
    </button>)}
  </div>;
}

function story(result: Result, token: Position, cfg: VaultConfig) {
  const { sUSD, xBASKET } = cfg.tokens;
  const value = result[token];
  if (value === null) return "A comparison needs a positive starting value.";
  if (token === "sUSD") {
    if (value < exampleStake) return `The drop exceeds ${xBASKET}’s value. ${sUSD} covers the difference.`;
    if (value > exampleStake) return result.paid ? `Your balance grows as ${sUSD} shares in gains above the previous paid price.` :
      `The basket recovers, restoring part of the value owed to ${sUSD}.`;
    return result.weUSD !== null && result.weUSD < exampleStake ? `${xBASKET} covers this drop. Your ${sUSD} balance stays the same.` :
      `No new gains are paid to ${sUSD} at this price.`;
  }
  if (value === 0n) return `The drop uses all of ${xBASKET}’s value.`;
  if (value < exampleStake) return `${xBASKET} covers losses first, so the token price falls.`;
  return value > exampleStake ? `The token price rises with the gains left after ${sUSD} gets its share.` : `The value left for ${xBASKET} stays the same.`;
}

function Change({ from, to }: { from: bigint; to: bigint }) {
  const diff = to - from;
  return <span className="rs-change">{diff === 0n ? "No change" :
    (diff > 0n ? "+" : "−") + dollarValue(diff > 0n ? diff : -diff)}</span>;
}

export function Comparison({ pool, move, change, deposit, ...choices }: Scenario & Choices & {
  deposit?: {
    selected: Position; impact: Impact; other?: Impact; otherError?: string; retry: () => void;
    budget: string; paid?: bigint;
  };
}) {
  const cfg = useVault();
  const { weUSD, sUSD, xBASKET } = cfg.tokens;
  const result = compareHoldings(pool, move, true, cfg);
  const selected = deposit?.selected;
  const rising = move >= 0;
  return <>
    <h1 tabIndex={-1}>{deposit ? <>How could your {deposit.budget} {rising ? "grow" : "change"}?</> : "Compare $10 in each"}</h1>
    {deposit ? <p className="rs-intro">Starting value of your position · {dollarValue(deposit.impact.currentValue)}</p> :
      <p className="rs-intro">See how the same $10 in each position could change after settlement.</p>}
    <Movement move={move} change={change} />
    {!deposit && <details className="more rs-custom"><summary>Custom change{Math.abs(move) !== 10 && " (" + (move > 0 ? "+" : "") + move + "%)"}</summary>
      <Scale label="Basket change" range={100} value={move} change={change} />
    </details>}
    <Constellation stake={deposit ? <>{move > 0 ? "+" : "−"}{Math.abs(move)}%<small>basket</small></> : <>$10<small>in each</small></>} move={move} />
    <div className="rs-branches rs-simulation" aria-live="polite" aria-atomic="true">
      {positions.map(token => {
        const shown = tokenLabel(cfg, token);
        const impact = token === selected ? deposit?.impact : deposit?.other;
        const value = deposit ? impact?.value : result[token];
        return <section className="rs-option" data-symbol={token} key={token} aria-label={shown}>
          <h2><RiskSeal token={token} size={56} />{shown}</h2>
          <strong className="rs-result">{value != null ? dollarValue(value) : "—"}</strong>
          {deposit ? impact ? <Change from={impact.currentValue} to={impact.value} /> :
            <span className="rs-change">{deposit.otherError ? "Unavailable" : "Checking…"}</span> :
            <p className="rs-description">{story(result, token, cfg)}</p>}
          <PositionButton token={token} selected={selected} {...choices} />
        </section>;
      })}
    </div>
    {deposit ? <>
      <p className="rs-note">Estimated value after settlement</p>
      {deposit.otherError && <p className="rs-note" role="status">{deposit.otherError}
        {" "}<button className="link" onClick={deposit.retry}>Retry</button></p>}
      <details className="more rs-math"><summary>How are these calculated?</summary>
        <p>Each example puts the whole deposit into one position. The pool starts at {dollarValue(pool.total_nav_usd)}, with {dollarValue(pool.senior_nav_usd)} owed to {sUSD}.</p>
        <p>{deposit.paid !== undefined ? <>The quote spends about {quantity(deposit.paid)} USDC for </> : "You deposit "}
          {dollarValue(deposit.impact.deposit)} of {weUSD}. The change shown is relative to the value of your new position, excluding any positions you already own.</p>
        <p>{rising ? `${sUSD} shares in eligible gains above the previous paid price. ${xBASKET} receives what remains.` :
          `${xBASKET} covers losses first. Once its value runs out, ${sUSD} also loses value.`} Actual prices and settlement can differ.</p>
      </details>
    </> : <>
      {result.weUSD !== null && <p className="rs-reference"><Coin symbol="weUSD" size={23} />
        <span>Keeping $10 in {weUSD} would give you <b>{dollarValue(result.weUSD)}</b>.</span></p>}
      <p className="rs-note">Based on the {pool.underlying_status ? "last accepted" : "current"} pool. These examples show existing holdings after settlement.</p>
    </>}
  </>;
}

const chapters = ["The basket", "Sharing gains", "Covering losses"] as const;

function Outcome({ token, value, children }: { token: Position; value: bigint | null; children: ReactNode }) {
  const cfg = useVault();
  return <section className="rs-option" data-symbol={token}>
    <RiskSeal token={token} />
    <h2>{tokenLabel(cfg, token)}</h2>
    <strong className="rs-result">{value === null ? "—" : dollarValue(value)}</strong>
    <p className="rs-description">{children}</p>
  </section>;
}

export function Walkthrough({ pool, details, compare }: { pool: TrancheState; details: () => void; compare: () => void }) {
  const cfg = useVault();
  const { eUSD, weUSD, sUSD, xBASKET } = cfg.tokens;
  const [chapter, setChapter] = useState(0);
  const gain = chapter === 1;
  const move = gain ? 10 : -10;
  const result = compareHoldings(pool, move, true, cfg);
  const threshold = firstSeniorLoss(pool);
  return <div className="rs-walk">
    <h1 tabIndex={-1}>How the pool works</h1>
    <div className="rs-chapters" role="group" aria-label="How the pool works">
      {chapters.map((title, i) => <button key={title} onClick={() => setChapter(i)} aria-pressed={chapter === i}>
        <span>{i + 1}</span>{title}
      </button>)}
    </div>
    <div aria-live="polite">
      {!chapter ? <>
        <p className="rs-intro">Both positions share a pool of {weUSD}. Its price follows the four assets in the {cfg.name} basket.</p>
        <Constellation />
        <div className="rs-branches">
          <Outcome token="sUSD" value={pool.eff_senior_nav_usd}>{sUSD} has first claim on the pool. Your balance can change as the pool shares gains.</Outcome>
          <Outcome token="xBASKET" value={pool.junior_nav_usd}>{xBASKET} holds the rest. Your token count stays fixed while the price changes.</Outcome>
        </div>
        <p className="rs-note">Current pool value · {dollarValue(pool.total_nav_usd)}</p>
        <div className="rs-assets">{cfg.symbols.map(symbol => <span key={symbol}>
          <Coin symbol={symbol} size={28} /><b>{symbol}</b>{cfg.assets[symbol].name}
        </span>)}</div>
      </> : <>
        <p className="rs-intro">If the basket {gain ? "grows" : "falls"} 10%, here’s how $10 in each position could look after settlement.</p>
        <Constellation stake={<>$10<small>in each</small></>} move={move} />
        <div className="rs-branches rs-simulation">
          {positions.map(token => <Outcome key={token} token={token} value={result[token]}>{story(result, token, cfg)}</Outcome>)}
        </div>
        <p className="rs-explanation">{gain ? <>{sUSD} can earn {cfg.seniorShare}% of the growth on its portion above the previous paid price of {quantity(pool.hwm_rate)} {eUSD} per {weUSD}. The pool must keep at least {(cfg.settlementCoverage / 100).toFixed(2)}× coverage after payment.</> :
          <>{xBASKET} currently covers the first {dollarValue(pool.junior_nav_usd)} of losses.{threshold !== null && <> At a {Math.abs(threshold)}% drop, the pool would no longer cover the full value of {sUSD}.</>}</>}</p>
      </>}
    </div>
    <div className="rs-steps">
      <button className="link" onClick={details}>Pool details <Icon name="right" /></button>
      <button className="rs-go" onClick={chapter < 2 ? () => setChapter(chapter + 1) : compare}>
        {chapters[chapter + 1] ?? "Compare $10 in each"} <Icon name="arrow" />
      </button>
    </div>
  </div>;
}

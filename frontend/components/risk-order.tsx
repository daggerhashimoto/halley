import { useEffect, useState } from "react";
import { coverage, type TradeContext, type TrancheMethod } from "@/lib/model";
import type { TrancheState } from "@/lib/read";
import { tradePause, type depositImpact, type Position } from "@/lib/risk";
import { assetsFor, dollarValue, formatUnits as fmt, quantity, inputUnits, parseUnits, SHARES, weight } from "@/lib/units";
import { Coin, Icon, Primary } from "./ui";
import { Pair } from "./instruments";
import { AmountField, Submit } from "./trade";
import { Presets } from "./risk-scenarios";

type Choice = { token: Position; mint: boolean };
type Impact = ReturnType<typeof depositImpact>;

function methodFor({ token, mint }: Choice): TrancheMethod {
  if (token === "sUSD") return mint ? "mint_senior" : "redeem_senior";
  return mint ? "mint_junior" : "redeem_junior";
}

export function useRiskQuote(context: TradeContext, choice: Choice | undefined, input: string,
  pool?: TrancheState, ledger?: number, available?: bigint) {
  const [quote, setQuote] = useState<{ key: string; output?: bigint; error?: string; suggestion?: bigint }>();
  const [attempt, setAttempt] = useState(0);
  const amount = parseUnits(input, SHARES);
  const method = choice && methodFor(choice);
  const paused = pool && choice && tradePause(pool, choice.token, choice.mint);
  const insufficient = !!amount && available !== undefined && amount > available;
  // A vault and pool read can straddle a ledger close. Don't build a
  // personalized deposit example from two different exchange rates.
  const changed = choice?.mint && pool && (context.vault.rate !== pool.current_weusd_rate ||
    assetsFor(pool.weusd_balance, context.vault) !== pool.total_nav_usd);
  const invalid = input && !amount ? "Enter a positive amount with up to 13 decimal places." :
    insufficient ? "This exceeds your balance." :
    changed ? "The basket price changed during the pool update. Refresh before depositing." : undefined;
  const key = [context.wallet?.address, method, amount, ledger, available, attempt].join("/");
  const currentPrice = !!pool && !paused && !invalid && !context.loadError;
  const ready = currentPrice && !context.busy;
  useEffect(() => {
    if (!method || !amount || !ready) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const { quoteRisk } = await import("@/lib/read");
        const result = await quoteRisk(method, amount);
        if (current) setQuote({ key, ...result });
      } catch (err) {
        if (current) setQuote({ key, error: err instanceof Error ? err.message : "Quote unavailable." });
      }
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [key, amount, method, ready]);
  const result = currentPrice && quote?.key === key ? quote : undefined;
  return { amount, method, output: result?.output, paused, insufficient, error: invalid || result?.error,
    changed, suggestion: result?.suggestion, retryable: !!result?.error, retry: () => setAttempt(n => n + 1) };
}

type Quote = ReturnType<typeof useRiskQuote>;

export function RiskOrder({ context, choice, quote, input, setInput, available, loading, retry, pool, impact, prepare, explore }: {
  context: TradeContext; choice: Choice; quote: Quote; input: string; setInput: (s: string) => void;
  available?: bigint; loading: boolean; retry: () => void; pool: TrancheState;
  impact?: Impact; prepare: () => void; explore: () => void;
}) {
  const { mint, token } = choice;
  const { amount, method, output, error, paused, suggestion } = quote;
  const unit = token === "sUSD" ? "sUSD shares" : "xBASKET";
  const receiving = mint ? unit : "weUSD";
  const value = amount ? mint ? assetsFor(amount, context.vault) :
    token === "sUSD" ? amount * pool.eff_senior_nav_usd / pool.total_senior_shares :
      amount * pool.junior_nav_usd / pool.total_junior_shares : undefined;
  const usable = !loading && !!output && !error && !paused && available !== undefined && !context.loadError;
  const estimatedValue = mint ? impact?.currentValue : output ? assetsFor(output, context.vault) : undefined;
  return <form className="risk-order" onSubmit={e => {
    e.preventDefault();
    if (!usable || !method || !amount || !output || context.busy) return;
    context.review({ method, amount, minimum: output, estimatedValue },
      (mint ? "Mint " : "Redeem ") + token + " · " + quantity(amount, SHARES) + " " + (mint ? "weUSD" : unit), () => setInput(""));
  }}>
    <fieldset disabled={context.busy}>
      <AmountField label={mint ? "You deposit" : "You redeem"} unit={mint ? "weUSD" : unit}
        amount={input} setAmount={setInput} balance={available} error={error}
        conversion={value !== undefined && !error && <span className="conversion">≈ {dollarValue(value)}</span>} />
      <div className="flow-down"><Icon name="vertical" size={22} /></div>
      <div className="receive-value" aria-live="polite">
        <div className="line">You receive
          {estimatedValue !== undefined && <span className="quote-value">≈ {dollarValue(estimatedValue)}</span>}
        </div>
        <strong><Coin symbol={receiving} size={29} />
          {output ? "≈ " + quantity(output, SHARES) : amount && !error && !context.loadError ? "Checking…" : "—"} {receiving}
        </strong>
      </div>
      {output && <details className="more"><summary>Exact quote and minimum</summary>
        <Pair label="Minimum return">{fmt(output, SHARES)} {receiving}</Pair>
        <p className="help">The transaction stops if you would receive less than this.</p>
      </details>}
      {mint && <p className="help">{token === "sUSD" ?
        "Each share represents part of the pool’s sUSD. Your share count stays fixed as your sUSD balance changes." :
        "Your token count stays fixed. The price reflects the gains left after sUSD and absorbs losses first."}</p>}
      {impact && <div className="compact-impact">
        <button type="button" className="link" onClick={explore}>Try a price change with my deposit <Icon name="right" size={17} /></button>
      </div>}
      {!mint && <p className="help">Keep the weUSD or unwrap it to get eUSD. Redeeming eUSD for the basket is a separate step.</p>}
      <Submit context={context} enabled={usable}>
        {mint ? "Review " + token + " mint" : "Review " + token + " redemption"}
      </Submit>
      {quote.insufficient && mint && <button className="link more-link" type="button" onClick={prepare}>
        Get more weUSD <Icon name="arrow" />
      </button>}
      {quote.changed ? <button type="button" className="link more-link" disabled={loading} onClick={context.refresh}>
        Refresh prices
      </button> : suggestion ? <button type="button" className="link more-link" onClick={() => setInput(inputUnits(suggestion, SHARES))}>
        Try {quantity(suggestion, SHARES)} {mint ? "weUSD" : unit} <Icon name="arrow" />
      </button> : quote.retryable && <button type="button" className="link more-link" disabled={loading}
        onClick={() => { quote.retry(); retry(); }}>Refresh quote</button>}
    </fieldset>
  </form>;
}

export function DepositScenario({ pool, impact, token, move, change, back, returnToOrder }: {
  pool: TrancheState; impact: Impact; token: Position;
  move: number; change: (n: number) => void; back: () => void; returnToOrder: () => void;
}) {
  const { before, deposit, value } = impact;
  const junior = token === "xBASKET";
  return <section className="deposit-scenario">
    <button className="link back-link" onClick={back}><Icon name="arrow" />Back to positions</button>
    <h1 tabIndex={-1}>Your {token} deposit</h1>
    <p className="intro-copy">{move === 0 ? "Try a price change to see how your position could move." :
      "Example if the pool " + (move < 0 ? "falls " : "rises ") + Math.abs(move) + "% after your deposit."}</p>
    <div className="gain-amount" aria-live="polite">
      <span>{dollarValue(deposit)}<small>Deposit value</small></span>
      <Icon name="arrow" size={40} />
      <span data-symbol={token}>{dollarValue(value)}<small>{move < 0 ? "After the drop" : "Estimated value"}</small></span>
    </div>
    <Presets move={move} change={change} />
    <h2>How your deposit changes the pool</h2>
    <p className="lesson-copy">The pool grows from {dollarValue(pool.total_nav_usd)} to {dollarValue(before.total)}.
      {" "}xBASKET would absorb the first {dollarValue(before.junior)} of losses
      {" "}({weight(before.junior, before.total).toFixed(1)}% of the new pool).</p>
    <p className="pause-note"><Icon name="caution" />{junior ?
      "You could lose the full " + dollarValue(deposit) + ". Withdrawals can pause even when your position still has value." :
      "sUSD can lose value once xBASKET runs out. You could lose your entire deposit."}</p>
    <p className="example-label">Estimate for this deposit only, before future settlement.</p>
    <button className="link phone-only return-order" onClick={returnToOrder}>Back to your deposit <Icon name="vertical" /></button>
  </section>;
}

export function Paused({ reason, pool, refresh, loading, choice, value }: {
  reason: string; pool: TrancheState; refresh: () => void; loading: boolean; choice: Choice; value?: bigint;
}) {
  const priceHold = pool.underlying_status !== 0;
  return <div className="paused-trade">
    {!choice.mint && value !== undefined && <Pair label="Current position value">{dollarValue(value)}</Pair>}
    <div className="pause-notice">
      <h3><Icon name="clock" />{choice.mint ? "Minting paused" : "Redemptions paused"}</h3>
      <p>{!choice.mint && !!value && "Your tokens are still in your wallet. "}{reason}</p>
      {priceHold ? <p>{pool.underlying_status === 1 ? "One or more prices are stale." :
        "The vault needs a fresh price check."} You can check without signing.</p> : <>
        <Pair label="Pool value">{dollarValue(pool.total_nav_usd)}</Pair>
        <Pair label="sUSD claim">{dollarValue(pool.senior_nav_usd)}</Pair>
        <Pair label="Coverage">{pool.cr_bps === 0xffffffff ? "Unbounded" : fmt(BigInt(pool.cr_bps), 2) + "%"}</Pair>
      </>}
    </div>
    {!priceHold && <details className="more"><summary>How coverage works</summary>
      <p className="help">Coverage compares the pool’s value with the amount owed to sUSD. At the {coverage}% minimum, each $1 claimed by sUSD has ${(coverage / 100).toFixed(2)} of backing. The pool also accounts for unpaid gains before allowing a trade.</p>
    </details>}
    {priceHold ? <a className="secondary large check-sync" href="#simulator/shared">
      Check price sync <Icon name="arrow" />
    </a> : <Primary disabled={loading} onClick={refresh}>{loading ? "Refreshing…" : "Refresh pool"}<Icon name="sync" /></Primary>}
  </div>;
}

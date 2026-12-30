import { useEffect, useState, type ReactNode } from "react";
import { type TradeContext, type TrancheMethod } from "@/lib/model";
import { tokenLabel } from "@/lib/vaults";
import type { TrancheState, readRisk } from "@/lib/read";
import { tradePause, depositImpact, positionAmount, type Position } from "@/lib/risk";
import { assetsFor, dollarValue, formatUnits as fmt, quantity, inputUnits, parseUnits, SHARES, sharesFor, USD } from "@/lib/units";
import { useVault } from "./vault-context";
import { Coin, Icon, Primary } from "./ui";
import { Pair } from "./instruments";
import { AmountField, starterRequests, Submit } from "./trade";
import { useZapQuote, ZapFields } from "./zap";

type Choice = { token: Position; mint: boolean };
type Impact = ReturnType<typeof depositImpact>;

function methodFor({ token, mint }: Choice): TrancheMethod {
  if (token === "sUSD") return mint ? "mint_senior" : "redeem_senior";
  return mint ? "mint_junior" : "redeem_junior";
}

export function useRiskQuote(context: TradeContext, choice: Choice | undefined, input: string,
  pool?: TrancheState, ledger?: number, available?: bigint) {
  const cfg = context.config;
  const [quote, setQuote] = useState<{ key: string; output?: bigint; error?: string; suggestion?: bigint }>();
  const [attempt, setAttempt] = useState(0);
  const amount = parseUnits(input, SHARES);
  const method = choice && methodFor(choice);
  const paused = pool && choice && tradePause(pool, choice.token, choice.mint, cfg);
  const insufficient = !!amount && available !== undefined && amount > available;
  const changed = choice?.mint && pool && (context.vault.rate !== pool.current_weusd_rate ||
    assetsFor(pool.weusd_balance, context.vault) !== pool.total_nav_usd);
  const invalid = input && !amount ? "Enter a positive amount with up to 13 decimal places." :
    insufficient ? "This exceeds your balance." :
    changed ? "The basket price changed during the pool update. Refresh before depositing." : undefined;
  const key = [cfg.id, context.wallet?.address, method, amount, ledger, available, attempt].join("/");
  const currentPrice = !!pool && !paused && !invalid && !context.loadError;
  const ready = currentPrice && !context.busy;
  useEffect(() => {
    if (!method || !amount || !ready) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const { quoteRisk } = await import("@/lib/read");
        const result = await quoteRisk(method, amount, cfg);
        if (current) setQuote({ key, ...result });
      } catch (err) {
        if (current) setQuote({ key, error: err instanceof Error ? err.message : "Quote unavailable." });
      }
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [key, amount, method, ready, cfg]);
  const result = currentPrice && quote?.key === key ? quote : undefined;
  return { amount, method, output: result?.output, paused, insufficient, error: invalid || result?.error,
    changed, suggestion: result?.suggestion, retryable: !!result?.error, retry: () => setAttempt(n => n + 1) };
}

type Quote = ReturnType<typeof useRiskQuote>;

type RiskState = Awaited<ReturnType<typeof readRisk>>;

export function usePositionTrade(context: TradeContext, state: RiskState | undefined, choice: Choice | undefined,
  input: string, usdc: boolean, byShares: boolean, slippageBps: number, move: number) {
  const cfg = context.config;
  const pool = state?.value;
  const account = state?.account;
  const mint = choice?.mint ?? true;
  const token = choice?.token ?? "sUSD";
  const available = mint ? context.balances?.wrapped : token === "sUSD" ? account?.shares : account?.junior;
  const nominal = !mint && token === "sUSD" && !byShares;
  const typed = nominal ? parseUnits(input, USD) : null;
  const nominalError = nominal && input && (!typed || (account && typed > account.senior))
    ? !typed ? "Enter a positive amount with up to 7 decimal places." : "This exceeds your available balance." : undefined;
  const shares = pool && typed ? sharesFor(typed, { supply: pool.eff_senior_nav_usd, totalShares: pool.total_senior_shares },
    "redeem", account ? { eusd: account.senior, shares: account.shares } : undefined) : 0n;
  const normalized = nominal ? (shares && !nominalError ? inputUnits(shares, SHARES) : "") : input;
  const paused = pool && choice && tradePause(pool, token, mint, cfg);
  const direct = useRiskQuote(context, choice, usdc ? "" : normalized, pool, state?.ledger, available);
  const position = { token, balance: mint ? undefined : available, pool, ledger: state?.ledger };
  const draft = { input: usdc && choice && pool && !paused && !direct.changed ? normalized : "", slippageBps, target: token };
  const zap = useZapQuote({ context, mint, draft, position });
  const purchase = zap.activeIn?.quote;
  const amount = usdc ? purchase?.sharesOut : direct.amount;
  const output = usdc ? purchase?.targetOut : direct.output;
  const impact = pool && choice && mint && amount && output
    ? depositImpact(pool, context.vault, token, amount, output, move, cfg) : undefined;
  const other = token === "sUSD" ? "xBASKET" : "sUSD";
  const alternate = useRiskQuote(context, impact ? { token: other, mint: true } : undefined,
    impact && amount ? inputUnits(amount, SHARES) : "", pool, state?.ledger);
  const deposit = impact && pool && amount ? {
    selected: token, impact, other: alternate.output ? depositImpact(pool, context.vault, other, amount, alternate.output, move, cfg) : undefined,
    otherError: alternate.paused || alternate.error, retry: alternate.paused ? context.refresh : alternate.retry,
    paid: purchase?.totalUsdcIn,
    budget: "$" + positionAmount(usdc && zap.parsed ? zap.parsed : impact.deposit, USD),
  } : undefined;
  return { direct, position, draft, zap, paused, deposit, impact, nominalError, available, shares,
    seniorBalance: account?.senior };
}

type Trade = ReturnType<typeof usePositionTrade>;

export function PositionForm({ context, choice, trade, input, setInput, usdc, byShares, changeUnit, slippage, prepare, retry, loading }: {
  context: TradeContext; choice: Choice; trade: Trade; input: string; setInput: (input: string) => void;
  usdc: boolean; byShares: boolean; changeUnit: () => void; slippage: (bps: number) => void;
  prepare: () => void; retry: () => void; loading: boolean;
}) {
  const cfg = context.config;
  const { sUSD } = cfg.tokens;
  const { token, mint } = choice;
  const { zap, position, draft, direct, impact, available } = trade;
  const pool = position.pool!;
  const senior = !mint && token === "sUSD";
  const amountField = senior && <>
    <AmountField label="You redeem" unit={byShares ? "sUSD shares" : "sUSD"} amount={input} presets
      setAmount={setInput} balance={byShares ? available : trade.seniorBalance}
      error={trade.nominalError || (usdc ? zap.localError : direct.error)} />
    <div className="rs-units">
      <button type="button" className="link" onClick={changeUnit}>Redeem by {byShares ? sUSD : "shares"}</button>
      <details className="more"><summary>What are shares?</summary>
        <p className="help">Shares track your portion of {sUSD}. Your balance can change while the number of shares stays the same.</p>
        {!!trade.shares && !trade.nominalError && <Pair label="Shares to redeem">{fmt(trade.shares, SHARES)}</Pair>}
      </details>
    </div>
  </>;
  return usdc ? <ZapFields context={context} mint={mint} draft={draft} position={position} quote={zap}
    setDraft={next => {
      if (next.slippageBps !== draft.slippageBps) slippage(next.slippageBps);
      else setInput(next.input);
    }}
    faucet={() => context.review(starterRequests.usdc.action, starterRequests.usdc.label, undefined,
      { label: "Return to mint", go: () => {} })}
    amountField={senior ? amountField : undefined} disabled={loading}
    seniorEstimate={mint && token === "sUSD" ? impact?.currentValue ?? null : undefined} /> :
    <RiskOrder context={context} choice={choice} quote={direct} input={input} setInput={setInput} available={available}
      loading={loading} retry={retry} pool={pool} impact={impact} prepare={prepare} amountField={senior ? amountField : undefined} />;
}

function RiskOrder({ context, choice, quote, input, setInput, available, loading, retry, pool, impact, prepare, amountField }: {
  context: TradeContext; choice: Choice; quote: Quote; input: string; setInput: (s: string) => void;
  available?: bigint; loading: boolean; retry: () => void; pool: TrancheState;
  impact?: Impact; prepare: () => void; amountField?: ReactNode;
}) {
  const cfg = context.config;
  const { eUSD, weUSD, sUSD } = cfg.tokens;
  const t = (tok: string) => tokenLabel(cfg, tok);
  const { mint, token } = choice;
  const { amount, method, output, error, paused, suggestion } = quote;
  const unit = token === "sUSD" ? "sUSD shares" : "xBASKET";
  const receiving = mint ? unit : "weUSD";
  const shownReceiving = t(receiving);
  const shownToken = t(token);
  const value = amount ? mint ? assetsFor(amount, context.vault) :
    token === "sUSD" ? amount * pool.eff_senior_nav_usd / pool.total_senior_shares :
      amount * pool.junior_nav_usd / pool.total_junior_shares : undefined;
  const usable = !loading && !!output && !error && !paused && available !== undefined && !context.loadError;
  const estimatedValue = mint ? impact?.currentValue : output ? assetsFor(output, context.vault) : undefined;
  return <form className="risk-order" onSubmit={e => {
    e.preventDefault();
    if (!usable || !method || !amount || !output || context.busy) return;
    context.review({ method, amount, minimum: output, estimatedValue },
      (mint ? "Mint " : "Redeem ") + shownToken + " · " + quantity(amount, SHARES) + " " + (mint ? weUSD : t(unit)), () => setInput(""));
  }}>
    <fieldset disabled={context.busy}>
      {amountField ?? <AmountField presets label={mint ? "You deposit" : "You redeem"} unit={mint ? "weUSD" : unit}
        amount={input} setAmount={setInput} balance={available} error={error}
        conversion={value !== undefined && !error && <span className="conversion">≈ {dollarValue(value)}</span>} />}
      <div className="flow-down"><Icon name="vertical" size={22} /></div>
      <div className="receive-value" aria-live="polite">
        <div className="line">You receive
          {estimatedValue !== undefined && <span className="quote-value">≈ {dollarValue(estimatedValue)}</span>}
        </div>
        <strong><Coin symbol={receiving} size={29} />
          {mint && token === "sUSD" && impact ? "≈ " + positionAmount(impact.currentValue, USD) + " " + sUSD :
            <>{output ? "≈ " + quantity(output, SHARES) : amount && !error && !context.loadError ? "Checking…" : "—"} {shownReceiving}</>}
        </strong>
      </div>
      {output && <details className="more"><summary>Exact quote and minimum</summary>
        <Pair label="Minimum return">{fmt(output, SHARES)} {shownReceiving}</Pair>
        <p className="help">The transaction stops if you would receive less than this.</p>
      </details>}
      {mint && <p className="help">{token === "sUSD" ?
        `Each share represents part of the pool’s ${sUSD}. Your share count stays fixed as your ${sUSD} balance changes.` :
        `Your token count stays fixed. The price reflects the gains left after ${sUSD} and absorbs losses first.`}</p>}
      {!mint && <p className="help">Keep the {weUSD} or unwrap it to get {eUSD}. Redeeming {eUSD} for the basket is a separate step.</p>}
      <Submit context={context} enabled={usable}>
        {mint ? "Review " + shownToken + " mint" : "Review " + shownToken + " redemption"}
      </Submit>
      {quote.insufficient && mint && <button className="link more-link" type="button" onClick={prepare}>
        Get more {weUSD} <Icon name="arrow" />
      </button>}
      {quote.changed ? <button type="button" className="link more-link" disabled={loading} onClick={context.refresh}>
        Refresh prices
      </button> : suggestion ? <button type="button" className="link more-link" onClick={() => setInput(inputUnits(suggestion, SHARES))}>
        Try {quantity(suggestion, SHARES)} {mint ? weUSD : t(unit)} <Icon name="arrow" />
      </button> : quote.retryable && <button type="button" className="link more-link" disabled={loading}
        onClick={() => { quote.retry(); retry(); }}>Refresh quote</button>}
    </fieldset>
  </form>;
}

export function Paused({ reason, pool, refresh, loading, choice, value }: {
  reason: string; pool: TrancheState; refresh: () => void; loading: boolean; choice: Choice; value?: bigint;
}) {
  const cfg = useVault();
  const { sUSD } = cfg.tokens;
  const priceHold = pool.underlying_status !== 0;
  return <div className="paused-trade">
    {!choice.mint && value !== undefined && <Pair label="Current position value">{dollarValue(value)}</Pair>}
    <div className="pause-notice">
      <h3><Icon name="clock" />{choice.mint ? "Minting paused" : "Redemptions paused"}</h3>
      <p>{!choice.mint && !!value && "Your tokens are still in your wallet. "}{reason}</p>
      {priceHold ? <p>{pool.underlying_status === 1 ? "One or more prices are stale." :
        "The vault needs a fresh price check."} You can check without signing.</p> : <>
        <Pair label="Pool value">{dollarValue(pool.total_nav_usd)}</Pair>
        <Pair label={`${sUSD} claim`}>{dollarValue(pool.senior_nav_usd)}</Pair>
        <Pair label="Coverage">{pool.cr_bps === 0xffffffff ? "Unbounded" : fmt(BigInt(pool.cr_bps), 2) + "%"}</Pair>
      </>}
    </div>
    {!priceHold && <details className="more"><summary>How coverage works</summary>
      <p className="help">Coverage compares the pool’s value with the amount owed to {sUSD}. At the {cfg.coverage}% minimum, each $1 claimed by {sUSD} has ${(cfg.coverage / 100).toFixed(2)} of backing. The pool also accounts for unpaid gains before allowing a trade.</p>
    </details>}
    {priceHold ? <a className="secondary large check-sync" href="#simulator/shared">
      Check price sync <Icon name="arrow" />
    </a> : <Primary disabled={loading} onClick={refresh}>{loading ? "Refreshing…" : "Refresh pool"}<Icon name="sync" /></Primary>}
  </div>;
}

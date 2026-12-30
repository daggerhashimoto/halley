import { useEffect, useId, useState, type ReactNode } from "react";
import { symbols, zapper, zapTargets, type TradeContext, type ZapTarget } from "@/lib/model";
import type { ZapInQuote, ZapOutQuote } from "@/lib/zapper";
import { positionAmount } from "@/lib/risk";
import type { TrancheState } from "@/lib/read";
import { assetsFor, formatUnits as fmt, parseUnits, quantity, SHARES, sharesFor, USD } from "@/lib/units";
import { Coin, Icon, Primary } from "./ui";
import { Pair } from "./instruments";
import { AmountField, Submit } from "./trade";
import { useRisk } from "./use-risk";
import { VaultPositions } from "./vault-positions";

const SLIPPAGES = [50, 100, 200] as const;

export type ZapDraft = {
  target?: ZapTarget;
  input: string;
  slippageBps: number;
};

function poolVenue(sym: string) {
  const entry = zapper?.pools?.[sym as keyof typeof zapper.pools];
  if (!entry) return "Direct pool";
  return entry.venue === "Aquarius" ? "Aquarius" : "Sushi V3";
}

function targetUnitLabel(target: ZapTarget) {
  return target === "sUSD" ? "sUSD shares" : target;
}

function targetDecimals(target: ZapTarget) {
  return target === "eUSD" ? USD : SHARES;
}

type ZapProps = {
  context: TradeContext;
  mint: boolean;
  payWith?: ReactNode;
  faucet: () => void;
  draft: ZapDraft;
  setDraft: (next: ZapDraft) => void;
  position?: { token: ZapTarget; balance?: bigint; pool?: TrancheState; ledger?: number };
};

export function ZapForm(props: ZapProps) {
  const quote = useZapQuote(props);
  return <ZapFields {...props} quote={quote} />;
}

export function useZapQuote({ context, mint: isIn, draft, position }: Pick<ZapProps, "context" | "mint" | "draft" | "position">) {
  const { wallet, balances, vault } = context;
  const [retry, setRetry] = useState(0);
  const [quoteIn, setQuoteIn] = useState<{ key: string; quote?: ZapInQuote; error?: string }>();
  const [quoteOut, setQuoteOut] = useState<{ key: string; quote?: ZapOutQuote; error?: string }>();

  const risk = useRisk(context, !isIn && !!wallet && !position);
  const holdings = !isIn && wallet ? {
    eUSD: balances?.eusd, weUSD: balances?.wrapped,
    sUSD: risk.state?.account?.shares, xBASKET: risk.state?.account?.junior,
  } : undefined;
  // Prefer a position the wallet owns until the user chooses a token or enters an amount.
  const owned = zapTargets.find(token => (holdings?.[token] ?? 0n) > 0n);
  const target = position?.token ?? draft.target ?? owned ?? "eUSD";
  const needsRisk = target === "sUSD" || target === "xBASKET";
  const inputDecimals = isIn ? USD : targetDecimals(target);
  const parsed = parseUnits(draft.input, inputDecimals);
  const available = isIn ? balances?.usdc : position ? position.balance : holdings?.[target];
  const waitingForBalance = !!wallet && available === undefined;
  const emptyUsdc = isIn && !!wallet && balances?.usdc === 0n && !vault.mintPaused;
  const emptyWallet = !position && holdings && zapTargets.every(token => holdings[token] === 0n);

  // On Zap Out for eUSD, convert friendly 7-dec eUSD input into exact eUSD shares.
  const outAmountIn = !isIn && parsed && parsed > 0n
    ? (target === "eUSD" ? sharesFor(parsed, vault, "redeem", balances) : parsed)
    : 0n;

  const localError = !draft.input
    ? undefined
    : parsed === null
      ? "Enter a valid amount with up to " + inputDecimals + " decimal places."
      : parsed === 0n
        ? "Enter an amount above zero."
        : !emptyUsdc && available !== undefined && parsed > available
          ? "This exceeds your available balance."
          : isIn && vault.mintPaused
            ? "Minting is paused. You can still redeem for USDC."
            : isIn && needsRisk && vault.status !== "Live"
              ? "Minting a risk position requires a live vault valuation."
              : !isIn && target === "eUSD" && parsed > 0n && outAmountIn === 0n
                ? "Amount is too small to redeem eUSD shares."
                : undefined;

  const poolKey = [wallet?.address, position?.ledger, vault.totalShares, ...vault.basket.map(r => r.pool_balance)].join("/");
  const inKey = [target, parsed, draft.slippageBps, vault.rate, poolKey, retry].join("|");
  const outKey = [target, outAmountIn, draft.slippageBps, poolKey, retry].join("|");

  // Debounced live quote against on-chain BasketZapper views.
  useEffect(() => {
    if (!isIn || !parsed || parsed <= 0n || localError) return;
    let ignore = false;
    const timer = setTimeout(async () => {
      try {
        const { quoteZapInForUsdc } = await import("@/lib/zapper");
        const quote = await quoteZapInForUsdc(target, parsed, vault.rate, draft.slippageBps);
        if (!ignore) setQuoteIn({ key: inKey, quote });
      } catch (err) {
        if (!ignore) setQuoteIn({ key: inKey, error: err instanceof Error ? err.message : "Couldn’t load the mint quote." });
      }
    }, 300);
    return () => { ignore = true; clearTimeout(timer); };
  }, [isIn, parsed, localError, target, vault.rate, draft.slippageBps, inKey]);

  useEffect(() => {
    if (isIn || outAmountIn <= 0n || localError) return;
    let ignore = false;
    const timer = setTimeout(async () => {
      try {
        const { quoteZapOut } = await import("@/lib/zapper");
        const quote = await quoteZapOut(target, outAmountIn, draft.slippageBps);
        if (!ignore) setQuoteOut({ key: outKey, quote });
      } catch (err) {
        if (!ignore) setQuoteOut({ key: outKey, error: err instanceof Error ? err.message : "Couldn’t load the redemption quote." });
      }
    }, 300);
    return () => { ignore = true; clearTimeout(timer); };
  }, [isIn, outAmountIn, localError, target, draft.slippageBps, outKey]);

  const activeIn = !localError && isIn && quoteIn?.key === inKey ? quoteIn : undefined;
  const activeOut = !localError && !isIn && quoteOut?.key === outKey ? quoteOut : undefined;
  const quoteError = isIn ? activeIn?.error : activeOut?.error;
  const checking = !localError && ((isIn && !!parsed && parsed > 0n && !activeIn) || (!isIn && outAmountIn > 0n && !activeOut));

  return {
    target, parsed, available, inputDecimals, outAmountIn, activeIn, activeOut, holdings, emptyUsdc,
    emptyWallet, waitingForBalance, risk, localError, quoteError, checking, retry: () => setRetry(n => n + 1),
  };
}

export function ZapFields({ context, mint: isIn, draft, setDraft, payWith, faucet, position, quote,
  amountField, seniorEstimate, disabled }: ZapProps & {
  quote: ReturnType<typeof useZapQuote>; amountField?: ReactNode; seniorEstimate?: bigint | null; disabled?: boolean;
}) {
  const { wallet, balances, vault, review } = context;
  const slippageGroupId = useId();
  const { target, parsed, available, inputDecimals, outAmountIn, activeIn, activeOut, holdings, emptyUsdc,
    emptyWallet, waitingForBalance, risk, localError, quoteError, checking, retry } = quote;
  const receiveUnit = isIn ? seniorEstimate !== undefined ? "sUSD" : targetUnitLabel(target) : "USDC";
  // Format headline receive readout.
  const receiveDisplay = isIn && activeIn?.quote
    ? (target === "eUSD"
        ? quantity(assetsFor(activeIn.quote.sharesOut, vault), USD)
        : seniorEstimate === null ? "" : seniorEstimate !== undefined ? positionAmount(seniorEstimate, USD) :
          target === "xBASKET" ? positionAmount(activeIn.quote.targetOut, SHARES) : quantity(activeIn.quote.targetOut, SHARES))
    : !isIn && activeOut?.quote
      ? quantity(activeOut.quote.totalUsdcOut, USD)
      : "";

  const perLegUsdc = isIn ? activeIn?.quote?.usdcPerLeg : activeOut?.quote?.usdcPerLeg;
  const seniorShares = isIn ? activeIn?.quote?.targetOut : localError ? undefined : parsed;
  const seniorValue = position?.pool && target === "sUSD" && seniorShares
    ? seniorShares * position.pool.eff_senior_nav_usd / position.pool.total_senior_shares : undefined;

  function submitZap() {
    if (disabled || !wallet || !balances || emptyUsdc || waitingForBalance || context.busy || localError) return;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 240);
    if (isIn) {
      const q = activeIn?.quote;
      if (!q) return;
      const outLabel = target === "eUSD"
        ? quantity(assetsFor(q.sharesOut, vault), USD) + " eUSD"
        : quantity(q.targetOut, SHARES) + " " + targetUnitLabel(target);
      review(
        {
          method: "zap_in",
          target,
          sharesOut: q.sharesOut,
          maxUsdcIn: q.maxUsdcIn,
          maxUsdcPerLeg: q.maxUsdcPerLeg,
          minTargetOut: q.minTargetOut,
          deadline,
          quotedUsdcIn: q.totalUsdcIn,
          quotedUsdcPerLeg: q.usdcPerLeg,
          quotedTargetOut: q.targetOut,
          slippageBps: q.slippageBps,
        },
        "Mint " + outLabel + " with USDC",
        () => setDraft({ ...draft, input: "" }),
      );
    } else {
      const q = activeOut?.quote;
      if (!q || outAmountIn <= 0n) return;
      review(
        {
          method: "zap_out",
          source: target,
          amountIn: outAmountIn,
          minUsdcOut: q.minUsdcOut,
          minUsdcPerLeg: q.minUsdcPerLeg,
          deadline,
          quotedUsdcOut: q.totalUsdcOut,
          quotedUsdcPerLeg: q.usdcPerLeg,
          slippageBps: q.slippageBps,
        },
        "Redeem " + quantity(parsed!, inputDecimals) + " " + targetUnitLabel(target) + " for USDC",
        () => setDraft({ ...draft, input: "" }),
      );
    }
  }

  const picker = !position && <VaultPositions mint={isIn} target={target} holdings={holdings}
    balancesFailed={!!context.loadError} riskFailed={risk.failed}
    onChange={token => setDraft({ ...draft, target: token, input: isIn ? draft.input : "" })} />;
  return <form className="zap-form" data-direction={isIn ? "mint" : "redeem"} onSubmit={e => { e.preventDefault(); submitZap(); }}>
    <fieldset disabled={context.busy}>
      {!isIn && picker}
      {holdings && risk.failed && <p className="help" role="status">
        Couldn’t load your sUSD and xBASKET balances. <button type="button" className="link" onClick={risk.retry}>Retry</button>
      </p>}
      {amountField ?? <AmountField
        presets={!!position}
        label={isIn ? "Pay up to" : "You redeem"}
        unit={isIn ? "USDC" : targetUnitLabel(target)}
        unitControl={payWith}
        amount={draft.input}
        setAmount={input => setDraft({ ...draft, target, input })}
        balance={available}
        error={localError}
      />}

      {isIn && picker}
      <div className="zap-receive" aria-live="polite" aria-atomic="true">
        <span>You receive</span>
        <strong>
          {receiveDisplay ? <>≈ {receiveDisplay} {receiveUnit}</>
            : checking ? <span className="zap-quoting">Getting quote…</span>
            : <>— {receiveUnit}</>}
        </strong>
      </div>

      {!amountField && seniorEstimate === undefined && !!seniorShares && seniorValue !== undefined && <p className="help pf-share-value" aria-live="polite">
        {quantity(seniorShares, SHARES)} shares ≈ {quantity(seniorValue)} sUSD at today’s rate
      </p>}
      {isIn && target === "sUSD" && seniorEstimate != null && !!seniorShares &&
        <details className="more rs-share-help"><summary>How sUSD shares work</summary>
          <p className="help">You receive about {positionAmount(seniorShares, SHARES)} shares. They track your portion of sUSD. Your balance can change while your share count stays the same.</p>
        </details>}
      <details className="more zap-details">
        <summary>Route and slippage ({(draft.slippageBps / 100).toFixed(draft.slippageBps % 100 === 0 ? 0 : 1)}%)</summary>
        <div className="slippage-row" role="radiogroup" aria-label="Slippage tolerance" id={slippageGroupId}>
          <span>Max slippage</span>
          <div className="unit-switch">
            {SLIPPAGES.map(bps => (
              <label key={bps}>
                <input
                  type="radio"
                  name={slippageGroupId}
                  value={bps}
                  checked={draft.slippageBps === bps}
                  aria-label={(bps / 100) + "% slippage"}
                  onChange={() => setDraft({ ...draft, slippageBps: bps })}
                />
                <span>{bps / 100}%</span>
              </label>
            ))}
          </div>
        </div>
        {perLegUsdc && (
          <div className="zap-route">
            {symbols.map((sym, i) => (
              <Pair
                key={sym}
                label={
                  <span className="token-name">
                    <Coin symbol={sym} size={20} />
                    {sym} <small>· {poolVenue(sym)}</small>
                  </span>
                }
              >
                {quantity(perLegUsdc[i], USD)} USDC
              </Pair>
            ))}
          </div>
        )}
        {isIn && activeIn?.quote && (
          <>
            <Pair label="Estimated USDC spent">
              <span title={fmt(activeIn.quote.totalUsdcIn, USD) + " USDC"}>{quantity(activeIn.quote.totalUsdcIn, USD)} USDC</span>
            </Pair>
            <Pair label="Max USDC budget">
              <span title={fmt(activeIn.quote.maxUsdcIn, USD) + " USDC"}>{quantity(activeIn.quote.maxUsdcIn, USD)} USDC</span>
            </Pair>
          </>
        )}
        {!isIn && activeOut?.quote && (
          <Pair label="Minimum USDC received">
            <span title={fmt(activeOut.quote.minUsdcOut, USD) + " USDC"}>{quantity(activeOut.quote.minUsdcOut, USD)} USDC</span>
          </Pair>
        )}
        <p className="help">
          {isIn
            ? "Your USDC buys the basket tokens and mints " + target + " in one transaction. Any unused USDC returns to your wallet."
            : "The vault redeems your position and swaps the basket tokens for USDC in one transaction."}
        </p>
      </details>

      {quoteError && !localError && (
        <p className="field-error" role="alert">
          {quoteError} <button type="button" className="link" onClick={retry}>Retry</button>
        </p>
      )}

      {emptyUsdc ? (
        <>
          <p className="help">{position ? "Request USDC to mint " + target + "." :
            "Request USDC to get started, or choose Basket to deposit the four tokens you hold."}</p>
          <Primary disabled={!!context.loadError} onClick={faucet}><Icon name="faucet" />Request 1,000 USDC</Primary>
        </>
      ) : emptyWallet ? (
        <p className="help" role="status">You have no positions to redeem yet. Mint a token to get started.</p>
      ) : (
        <Submit context={context} enabled={!disabled && !waitingForBalance && !!(isIn ? activeIn?.quote : activeOut?.quote) && !localError && !quoteError}>
          {checking ? "Checking quote…" : isIn ? "Review mint" : "Review redemption"}
        </Submit>
      )}
    </fieldset>
  </form>;
}

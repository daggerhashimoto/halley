import { useEffect, useId, useState } from "react";
import { symbols, zapper, zapTargets, type TradeContext, type ZapTarget } from "@/lib/model";
import type { TrancheState } from "@/lib/read";
import type { ZapInQuote, ZapOutQuote } from "@/lib/zapper";
import { assetsFor, dollarValue, formatUnits as fmt, inputUnits, parseUnits, quantity, SHARES, sharesFor, USD } from "@/lib/units";
import { Coin, Icon, Primary } from "./ui";
import { Pair } from "./instruments";
import { AmountField, Submit } from "./trade";

const SLIPPAGES = [50, 100, 200] as const;
const FAUCET_USDC = 1_000n * 10_000_000n; // 1,000 Testnet USDC (7 decimals)

export type ZapDraft = {
  direction: "in" | "out";
  target: ZapTarget;
  input: string;
  slippageBps: number;
};

type RiskAccount = { senior: bigint; shares: bigint; junior: bigint };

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

export function ZapForm({ context, draft, setDraft }: {
  context: TradeContext;
  draft: ZapDraft;
  setDraft: (next: ZapDraft) => void;
}) {
  const { wallet, balances, vault, review } = context;
  const targetGroupId = useId();
  const slippageGroupId = useId();
  const [risk, setRisk] = useState<{ pool: TrancheState; account: RiskAccount | null }>();
  const [retry, setRetry] = useState(0);
  const [quoteIn, setQuoteIn] = useState<{ key: string; quote?: ZapInQuote; error?: string }>();
  const [quoteOut, setQuoteOut] = useState<{ key: string; quote?: ZapOutQuote; error?: string }>();

  const isIn = draft.direction === "in";
  const target = draft.target;
  const needsRisk = target === "sUSD" || target === "xBASKET";

  // Read TrancheVault balances/state whenever sUSD or xBASKET is selected.
  useEffect(() => {
    if (!needsRisk) return;
    let active = true;
    import("@/lib/read").then(({ readRisk }) => readRisk(wallet?.address)).then(res => {
      if (active) setRisk({ pool: res.value, account: res.account });
    }).catch(() => {
      if (active) setRisk(undefined);
    });
    return () => { active = false; };
  }, [needsRisk, wallet?.address, vault.ledger, retry]);

  const inputDecimals = isIn ? USD : targetDecimals(target);
  const parsed = parseUnits(draft.input, inputDecimals);
  const available = isIn
    ? balances?.usdc
    : target === "eUSD"
      ? balances?.eusd
      : target === "weUSD"
        ? balances?.wrapped
        : target === "sUSD"
          ? risk?.account?.shares
          : risk?.account?.junior;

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
        : available !== undefined && parsed > available
          ? "This exceeds your available balance."
          : isIn && vault.mintPaused
            ? "Minting is paused. You can still zap out to USDC."
            : isIn && needsRisk && vault.status !== "Live"
              ? "Risk split zaps require a live vault valuation."
              : !isIn && target === "eUSD" && parsed > 0n && outAmountIn === 0n
                ? "Amount is too small to redeem eUSD shares."
                : undefined;

  const poolKey = [vault.totalShares, ...vault.basket.map(r => r.pool_balance)].join("/");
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
        if (!ignore) setQuoteIn({ key: inKey, error: err instanceof Error ? err.message : "Couldn’t load zap quote." });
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
        if (!ignore) setQuoteOut({ key: outKey, error: err instanceof Error ? err.message : "Couldn’t load zap-out quote." });
      }
    }, 300);
    return () => { ignore = true; clearTimeout(timer); };
  }, [isIn, outAmountIn, localError, target, draft.slippageBps, outKey]);

  const activeIn = isIn && quoteIn?.key === inKey ? quoteIn : undefined;
  const activeOut = !isIn && quoteOut?.key === outKey ? quoteOut : undefined;
  const quoteError = isIn ? activeIn?.error : activeOut?.error;
  const checking = !localError && ((isIn && !!parsed && parsed > 0n && !activeIn) || (!isIn && outAmountIn > 0n && !activeOut));

  const emptyUsdc = isIn && !!wallet && balances?.usdc === 0n && !vault.mintPaused;
  const getTestUsdc = () => review(
    { method: "faucet_usdc", amount: FAUCET_USDC },
    "Request 1,000 USDC",
  );

  // Format headline receive readout.
  const receiveDisplay = isIn && activeIn?.quote
    ? (target === "eUSD"
        ? quantity(assetsFor(activeIn.quote.sharesOut, vault), USD)
        : quantity(activeIn.quote.targetOut, SHARES))
    : !isIn && activeOut?.quote
      ? quantity(activeOut.quote.totalUsdcOut, USD)
      : "";

  const receiveUsdValue = isIn && activeIn?.quote
    ? assetsFor(activeIn.quote.sharesOut, vault)
    : !isIn && activeOut?.quote
      ? activeOut.quote.totalUsdcOut
      : undefined;

  const perLegUsdc = isIn ? activeIn?.quote?.usdcPerLeg : activeOut?.quote?.usdcPerLeg;

  function submitZap() {
    if (!wallet || !balances || context.busy || localError) return;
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
        "Zap " + quantity(q.totalUsdcIn, USD) + " USDC → " + outLabel,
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
        "Zap " + quantity(parsed!, inputDecimals) + " " + targetUnitLabel(target) + " → USDC",
        () => setDraft({ ...draft, input: "" }),
      );
    }
  }

  return <form className="zap-form" onSubmit={e => { e.preventDefault(); submitZap(); }}>
    <fieldset disabled={context.busy}>
      <div className="zap-target-bar">
        <span className="zap-target-label" id={targetGroupId}>
          {isIn ? "Receive token" : "Sell token"}
        </span>
        <div className="unit-switch zap-targets" role="radiogroup" aria-labelledby={targetGroupId}>
          {zapTargets.map(item => (
            <label key={item}>
              <input
                type="radio"
                name={targetGroupId}
                value={item}
                checked={target === item}
                aria-label={item}
                onChange={() => setDraft({ ...draft, target: item, input: isIn ? draft.input : "" })}
              />
              <span>
                <Coin symbol={item} size={18} />
                {item}
              </span>
            </label>
          ))}
        </div>
      </div>

      <AmountField
        label={isIn ? "You pay" : "You sell"}
        unit={isIn ? "USDC" : targetUnitLabel(target)}
        amount={draft.input}
        setAmount={input => setDraft({ ...draft, input })}
        balance={available}
        error={emptyUsdc ? undefined : localError}
        conversion={!isIn && target === "eUSD" && outAmountIn > 0n && !localError && (
          <span className="conversion">≈ {quantity(outAmountIn, SHARES)} shares</span>
        )}
      />

      <div className="direction">
        <button
          type="button"
          className="icon-button"
          onClick={() => setDraft({ ...draft, direction: isIn ? "out" : "in", input: "" })}
        >
          <Icon name="switch" size={17} />
          {isIn ? "Sell to USDC" : "Buy with USDC"}
        </button>
      </div>

      <div className="receive-value zap-receive" aria-live="polite">
        <div className="line">
          <span>You receive</span>
          {receiveUsdValue !== undefined && <span className="quote-value">≈ {dollarValue(receiveUsdValue)}</span>}
        </div>
        <strong>
          <Coin symbol={isIn ? target : "USDC"} size={28} />
          {receiveDisplay ? <>≈ {receiveDisplay} {isIn ? targetUnitLabel(target) : "USDC"}</>
            : checking ? <span className="zap-quoting">Quoting pools…</span>
            : <>— {isIn ? targetUnitLabel(target) : "USDC"}</>}
        </strong>
      </div>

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
            ? "Swaps USDC across direct Sushi V3 and Aquarius pools for exact reserve quantities in one transaction. Unused USDC refunds automatically with zero reserve dust."
            : "Unwinds your position, redeems the proportional basket, and swaps every leg directly to USDC in one transaction."}
        </p>
      </details>

      {quoteError && (
        <p className="field-error" role="alert">
          {quoteError} <button type="button" className="link" onClick={() => setRetry(n => n + 1)}>Retry</button>
        </p>
      )}

      {emptyUsdc ? (
        <>
          <p className="help">You need USDC to zap into a position. Request it from the faucet to get started.</p>
          <Primary onClick={getTestUsdc}><Icon name="faucet" />Request 1,000 USDC</Primary>
        </>
      ) : (
        <Submit context={context} enabled={!!(isIn ? activeIn?.quote : activeOut?.quote) && !localError && !quoteError}>
          {checking ? "Checking pools…" : isIn ? "Review zap to " + target : "Review zap to USDC"}
        </Submit>
      )}
    </fieldset>
  </form>;
}

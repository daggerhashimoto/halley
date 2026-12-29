import { useEffect, useRef, useState } from "react";
import { assets, priceActions, symbols, type FollowUp, type Receipt } from "@/lib/model";
import { formatUnits, quantity, SHARES, shortId, USD } from "@/lib/units";
import { epochExplanation } from "@/lib/risk";
import { Star } from "@/velorum/marks";
import { Archive, ReceiptStars, Watermark, Starfield } from "@/velorum/components/ui/stock";
import { Coin, ExplorerLink, Icon, Panel, Primary } from "./ui";
import { Pair, PrecisionToggle } from "./instruments";
import type { Elastic } from "./use-elastic";

const phases = {
  Canceled: "Signature canceled",
  Preparing: "Checking transaction",
  Signing: "Waiting for signature",
  Submitting: "Submitting to Testnet",
  Pending: "Waiting for confirmation",
  Failed: "Transaction failed",
  Unresolved: "Check confirmation",
  Confirmed: "Confirmed",
};

function LocalTime({ date, detailed = false }: { date: Date; detailed?: boolean }) {
  const includeYear = detailed || date.getFullYear() !== new Date().getFullYear();
  return <time dateTime={date.toISOString()} title={date.toLocaleString()}>
    {date.toLocaleString(undefined, {
      month: "short", day: "numeric", year: includeYear ? "numeric" : undefined,
      hour: "numeric", minute: "2-digit", second: detailed ? "2-digit" : undefined,
    })}
  </time>;
}

function receiptStatus(item: Receipt) {
  if (item.phase === "Confirmed" && item.claimsCreated?.length) return "Confirmed with claims";
  if (item.phase === "Failed" && !item.hash) return "Not submitted";
  return phases[item.phase];
}

function Mark({ phase }: Pick<Receipt, "phase">) {
  if (phase === "Canceled") return <span className="result-icon"><Icon name="close" /></span>;
  const ok = phase === "Confirmed";
  const failed = phase === "Failed" || phase === "Unresolved";
  return <span className={"result-icon " + (ok ? "good" : failed ? "warning" : "")}>
    {ok ? <Icon name="check" /> : failed ? <Icon name="caution" /> : <span className="spinner" />}
  </span>;
}

function Seal({ item }: { item: Receipt }) {
  const { method, phase } = item;
  const basket = method === "mint_basket_pack" || ["redeem_shares", "redeem_amount", "redeem_all"].includes(method);
  const token = method === "zap_out" || method === "faucet_usdc" ? "USDC" :
    item.token ?? (method === "mint_senior" ? "sUSD" : method === "mint_junior" ? "xBASKET" :
    ["wrap_amount", "wrap_shares", "redeem_junior", "redeem_senior"].includes(method) ? "weUSD" : "eUSD");
  return <div className="seal" aria-hidden="true">
    {phase === "Confirmed" && <ReceiptStars />}
    <Watermark />
    <Starfield />
    <div className="circles"><Star size={11} /><Star size={8} /><Star size={10} /></div>
    {basket ? <span className="basket-seal"><Icon name="basket" size={40} /></span> : <Coin symbol={token} size={76} />}
    <span className={"stamped " + phase}><Mark phase={phase} /></span>
  </div>;
}

function Result({ item, exact }: { item: Receipt; exact: boolean }) {
  const fmt = exact ? formatUnits : quantity;
  const { method, returned, outcome } = item;
  if (outcome) return <>
    <Pair label="Outcome">{outcome}</Pair>
    {outcome === "Applied" && <p className="help">The vault accepted the prices and updated eUSD balances. The pool checks its backing separately.</p>}
    {outcome === "Tripped" && <p className="warning">The vault kept its previous prices. Risk split deposits and xBASKET withdrawals need a later sync with fresh prices.</p>}
    {outcome === "Partial" && <p className="warning">A stale feed kept its last accepted price. Risk split deposits still need fresh prices.</p>}
    {(outcome === "Buffered" || outcome === "Shortfall" || outcome === "Positive rebase") &&
      <p className={outcome === "Shortfall" ? "warning" : "help"}>{epochExplanation[outcome]}</p>}
  </>;
  if (priceActions.includes(method)) {
    return <p className="help">The shared price feed changed. Check the sync preview to see how this could affect balances.</p>;
  }
  if (method === "faucet_usdc") {
    return <p className="help">You received 1,000 USDC from the faucet. Open Zap to turn it into eUSD, weUSD, sUSD or xBASKET.</p>;
  }
  if ((method === "zap_in" || method === "zap_out") && item.zap) {
    const z = item.zap;
    const isIn = z.kind === "in";
    const unit = item.token === "sUSD" ? "sUSD shares" : item.token === "eUSD" ? "eUSD shares" : (item.token ?? "eUSD shares");
    return <>
      {isIn && z.targetOut && <Pair label="Received">{fmt(BigInt(z.targetOut), SHARES)} {unit}</Pair>}
      <Pair label={isIn ? "USDC spent" : "USDC received"}>{fmt(BigInt(z.usdc), USD)} USDC</Pair>
      {isIn && z.refunded && BigInt(z.refunded) > 0n && <Pair label="Unused USDC refunded">{fmt(BigInt(z.refunded), USD)} USDC</Pair>}
      {z.perLeg.length === symbols.length && <div className="result-basket">
        <h3>{isIn ? "Swapped via direct pools" : "Proceeds by leg"}</h3>
        {symbols.map((s, i) => <Pair key={s} label={<span className="token-name"><Coin symbol={s} size={22} />{s}</span>}>
          {fmt(BigInt(z.perLeg[i]), USD)} USDC
        </Pair>)}
      </div>}
    </>;
  }
  const starter = method === "mint_basket_pack";
  if (!returned) return starter ? <p className="help">Open Portfolio to see your basket tokens. Minting eUSD is a separate step.</p> : null;
  if (returned.length === symbols.length) {
    const mint = method === "mint_shares";
    return <>
      {mint && item.minted && <Pair label="Received">{fmt(BigInt(item.minted))} eUSD</Pair>}
      {mint && item.mintedShares && <Pair label="Shares minted">{fmt(BigInt(item.mintedShares), SHARES)}</Pair>}
      <div className="result-basket">
        <h3>{starter ? "Added to your wallet" : mint ? "Deposited" :
          item.claimsCreated?.length === 0 ? "Received in your wallet" : "Redeemed"}</h3>
        {symbols.map((s, i) => <Pair key={s} label={<span className="token-name"><Coin symbol={s} size={22} />{s}</span>}>
          {fmt(BigInt(returned[i]), assets[s].decimals)}
          {item.claimsCreated?.includes(s) && <small className="claim-created">Set aside to claim</small>}
        </Pair>)}
      </div>
      {starter && <p className="help">Your basket is ready to mint eUSD.</p>}
      {item.claimsCreated?.length ? <p className="warning">The vault set aside {item.claimsCreated.join(item.claimsCreated.length === 2 ? " and " : ", ")} because delivery failed. Any remaining claims appear in Portfolio.</p> :
        !starter && !mint && !item.claimsCreated && <p className="help">Check Portfolio for delivery details and any unclaimed tokens.</p>}
    </>;
  }
  const unit = method === "mint_senior" ? "sUSD shares" : method === "mint_junior" ? "xBASKET" :
    method === "unwrap" ? "eUSD shares" : method === "claim" ? item.token :
    ["redeem_senior", "redeem_junior", "wrap_amount", "wrap_shares"].includes(method) ? "weUSD" : undefined;
  const seniorMint = method === "mint_senior" && item.minted;
  const unwrapped = method === "unwrap" && item.unwrapped;
  const claimDecimals = method === "claim" && item.token && item.token in assets
    ? assets[item.token as keyof typeof assets].decimals : SHARES;
  return unit && <>
    {seniorMint && <Pair label="Received">{fmt(BigInt(seniorMint))} sUSD</Pair>}
    {unwrapped && <Pair label="Received">{fmt(BigInt(unwrapped))} eUSD</Pair>}
    <Pair label={method === "claim" ? "Claimed" : seniorMint ? "Shares minted" : unwrapped ? "Shares returned" : "Received"}>
      {fmt(BigInt(returned[0]), claimDecimals)} {unit}
    </Pair>
  </>;
}

type ReceiptProps = { app: Elastic; item: Receipt; close: () => void };

export function ReceiptPanel({ item, app, close, next, back }: ReceiptProps & { next?: FollowUp; back?: () => void }) {
  const [exact, setExact] = useState(false);
  const { phase, hash, error, ledger, recipient } = item;
  const canceled = phase === "Canceled";
  const pending = !["Failed", "Confirmed", "Unresolved", "Canceled"].includes(phase);
  const done = phase === "Confirmed";
  const tone = pending || canceled ? "" : done && !item.claimsCreated?.length ? "good" : "warning";
  const date = new Date(item.time);
  return <Panel title="Transaction receipt" close={close}>
    <section className="receipt">
      {!canceled && <Seal item={item} />}
      <div role="status" className="receipt-title">
        <strong className={tone}>{receiptStatus(item)}</strong>
        <p>{item.label}</p>
        {ledger && <small><LocalTime date={date} detailed /></small>}
      </div>
      {phase === "Signing" && app.wallet?.kind === "freighter" && <p className="help">
        Open Varial to review and sign.{item.method === "mint_basket_pack" &&
          " If the fee looks too high for your balance, cancel and check your XLM balance in Varial before retrying."}
      </p>}
      {error && <p className={canceled ? "help" : "field-error"} role={canceled ? "status" : "alert"}>{error}</p>}
      {phase === "Unresolved" && !error && <p className="help">We couldn’t verify the result yet. Check this transaction before trying again.</p>}
      {done && <Result item={item} exact={exact} />}
      {done && (item.returned?.length || item.zap) ? <PrecisionToggle exact={exact} setExact={setExact} /> : null}
      {recipient && <Pair label="Recipient"><span className="destination">{recipient}</span></Pair>}
      <Pair label="Stellar Testnet">{ledger ? "Ledger " + ledger.toLocaleString("en-US") : <LocalTime date={date} />}</Pair>
      {hash && <Pair label="Transaction"><ExplorerLink id={hash} type="tx"><span>{shortId(hash)} <span className="explorer-name">· Stellar Expert</span></span></ExplorerLink></Pair>}
      {phase === "Unresolved" && <Primary disabled={app.busy} onClick={() => app.recheck(item)}>
        {app.busy ? "Checking…" : "Check again"}
      </Primary>}
      {done && next && <Primary disabled={app.busy} onClick={next.go}>
        {app.busy ? "Refreshing balances…" : next.label} <Icon name="arrow" />
      </Primary>}
      <button className="secondary large" onClick={back || close}>
        {back ? "Back to activity" : pending ? "Minimize" : phase === "Unresolved" ? "Check later in Activity" :
          canceled || phase === "Failed" ? "Return to app" : "Done"}
      </button>
    </section>
  </Panel>;
}

export function ReceiptNotice({ item, show, close }: Pick<ReceiptProps, "item" | "close"> & { show: () => void }) {
  return <div className="toast" role="status">
    <button className="receipt-brief" onClick={show}>
      <Mark phase={item.phase} /><span>{receiptStatus(item)}<small>{item.label}</small></span><Icon name="right" />
    </button>
    {["Failed", "Confirmed", "Unresolved", "Canceled"].includes(item.phase) &&
      <button className="icon-button" aria-label="Dismiss transaction" onClick={close}><Icon name="close" size={18} /></button>}
  </div>;
}

export function Activity({ app, close, show, showWallet, returnTo }: {
  app: Elastic; showWallet: () => void; close: () => void; show: (item: Receipt) => void; returnTo?: Receipt;
}) {
  const lastViewed = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const row = lastViewed.current;
    if (!row) return;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
  }, [returnTo]);
  const waiting = app.receipt && !app.receipt.hash && app.busy;
  const history = waiting ? [app.receipt!, ...app.activity] : app.activity;
  return <Panel title="Activity" close={close}>
    {!history.length ? <div className="empty">
      <Archive />
      <h3>No activity yet</h3>
      <p>{app.wallet ? "Your Testnet receipts will appear here after you submit a transaction from this browser." :
        "Connect a wallet to see its Testnet receipts from this browser."}</p>
      {!app.wallet && <Primary onClick={() => showWallet()}>Connect wallet <Icon name="wallet" /></Primary>}
    </div> : <>
      <p className="help intro">This browser keeps your last 30 Testnet transactions for this wallet.</p>
      {history.map(item => {
        const date = new Date(item.time);
        return <button className="history-item" key={item.hash || item.time}
          ref={item.time === returnTo?.time ? lastViewed : undefined} aria-haspopup="dialog" onClick={() => show(item)}>
          <Mark phase={item.phase} />
          <span>{item.label}<small><span>{receiptStatus(item)}</span><LocalTime date={date} /></small></span>
          <Icon name="right" />
        </button>;
      })}
    </>}
  </Panel>;
}

import { useEffect, useRef, useState } from "react";
import { priceActions, type FollowUp, type Receipt } from "@/lib/model";
import { tokenLabel, type VaultId } from "@/lib/vaults";
import { VaultChoices } from "./vaults";
import { formatUnits, quantity, SHARES, shortId, USD } from "@/lib/units";
import { epochExplanationFor, riskMintToken } from "@/lib/risk";
import { RiskMintReceipt } from "./risk-confirmation";
import { Optical } from "./optical";
import { groupActivity, inputLabel, recordLabel } from "@/lib/activity";
import { Archive } from "@/velorum/components/ui/stock";
import { PositionSeal } from "./vault-positions";
import { useVault } from "./vault-context";
import { Coin, ExplorerLink, Icon, Panel, Primary } from "./ui";
import { Pair, PrecisionToggle, ReceiptAmount } from "./instruments";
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

// Direct vault calls can have a method but no recorded token until confirmation.
const reviewTokens: Partial<Record<Receipt["method"], Receipt["token"]>> = {
  mint_shares: "eUSD", redeem_amount: "eUSD", redeem_shares: "eUSD", redeem_all: "eUSD",
  wrap_amount: "eUSD", wrap_shares: "eUSD", unwrap: "weUSD",
  mint_senior: "sUSD", redeem_senior: "sUSD", mint_junior: "xBASKET", redeem_junior: "xBASKET",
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

function Result({ item, exact }: { item: Receipt; exact: boolean }) {
  const cfg = useVault();
  const { eUSD, weUSD, sUSD, xBASKET } = cfg.tokens;
  const t = (tok: string) => tokenLabel(cfg, tok);
  const fmt = exact ? formatUnits : quantity;
  const { method, returned, outcome } = item;
  if (outcome) return <>
    <Pair label="Outcome">{outcome}</Pair>
    {outcome === "Applied" && <p className="help">The vault accepted the prices and updated {eUSD} balances. The pool checks its backing separately.</p>}
    {outcome === "Tripped" && <p className="warning">The vault kept its previous prices. Tranches deposits and {xBASKET} withdrawals need a later sync with fresh prices.</p>}
    {outcome === "Partial" && <p className="warning">A stale feed kept its last accepted price. Tranches deposits still need fresh prices.</p>}
    {(outcome === "Buffered" || outcome === "Shortfall" || outcome === "Positive rebase") &&
      <p className={outcome === "Shortfall" ? "warning" : "help"}>{epochExplanationFor(cfg)[outcome]}</p>}
  </>;
  if (priceActions.includes(method)) {
    return <p className="help">The shared price feed changed. Check the sync preview to see how this could affect balances.</p>;
  }
  const input = inputLabel(item, exact, cfg);
  if (method === "faucet_usdc") {
    return <p className="help">You can use your USDC to mint {eUSD}, {weUSD}, {sUSD} or {xBASKET}.</p>;
  }
  if (item.zap) {
    const z = item.zap;
    const isIn = z.kind === "in";
    const shares = item.token === "sUSD" || item.token === "eUSD";
    const tokenShown = item.token ? t(item.token) : "";
    const unit = tokenShown + (shares ? " shares" : "");
    return <>
      {!isIn && input && <Pair label="You redeemed">{input}</Pair>}
      <Pair label={isIn ? "USDC spent" : "USDC received"}>{fmt(BigInt(z.usdc), USD)} USDC</Pair>
      {isIn && z.refunded && BigInt(z.refunded) > 0n &&
        <Pair label="Unused USDC returned">{fmt(BigInt(z.refunded), USD)} USDC</Pair>}
      {shares && item.nominal && <Pair label={isIn ? "At mint" : "At redemption"}>
        {fmt(BigInt(item.nominal))} {tokenShown}
      </Pair>}
      {isIn && z.targetOut && <Pair label={shares ? "Shares minted" : "You received"}>
        {fmt(BigInt(z.targetOut), SHARES)} {unit}
      </Pair>}
      {isIn && shares && <p className="help">This receipt records shares. The amount of {tokenShown} each share represents can change over time.</p>}
      {z.perLeg.length === cfg.symbols.length && <details className="receipt-fold">
        <summary>{isIn ? "How your USDC was spent" : "Where your USDC came from"}<Icon name="down" size={16} /></summary>
        {cfg.symbols.map((s, i) => <Pair key={s} label={<span className="token-name"><Coin symbol={s} size={22} />{s}</span>}>
          {fmt(BigInt(z.perLeg[i]), USD)} USDC
        </Pair>)}
      </details>}
    </>;
  }
  const starter = method === "mint_basket_pack";
  if (!returned) return starter ? <p className="help">Open Portfolio to see your basket tokens. Minting {eUSD} is a separate step.</p> : null;
  if (returned.length === cfg.symbols.length) {
    const mint = method === "mint_shares";
    function basket(setAside: boolean) {
      return cfg.symbols.map((s, i) => !!item.claimsCreated?.includes(s) === setAside &&
        <Pair key={s} label={<span className="token-name"><Coin symbol={s} size={22} />{s}</span>}>
          {fmt(BigInt(returned![i]), cfg.assets[s].decimals)}
        </Pair>);
    }
    const claimCount = item.claimsCreated?.length ?? 0;
    return <>
      {mint && item.minted && <Pair label="Received">{fmt(BigInt(item.minted))} {eUSD}</Pair>}
      {mint && item.mintedShares && <Pair label="Shares minted">{fmt(BigInt(item.mintedShares), SHARES)}</Pair>}
      <div className="result-basket">
        {claimCount < cfg.symbols.length && <>
          <h3>{starter ? "Added to your wallet" : mint ? "Deposited" : item.claimsCreated ? "Delivered to your wallet" : "Redeemed"}</h3>
          {basket(false)}
        </>}
        {claimCount > 0 && <>
          <h3 className="claim-created">Set aside at redemption</h3>
          {basket(true)}
        </>}
      </div>
      {starter && <p className="help">Your basket is ready to mint {eUSD}.</p>}
      {!starter && !mint && !item.claimsCreated &&
        <p className="help">Check Portfolio for delivery details and any unclaimed tokens.</p>}
    </>;
  }
  const unit = method === "mint_senior" ? sUSD + " shares" : method === "mint_junior" ? xBASKET :
    method === "unwrap" ? eUSD + " shares" : method === "claim" ? item.token :
    ["redeem_senior", "redeem_junior", "wrap_amount", "wrap_shares"].includes(method) ? weUSD : undefined;
  const seniorMint = method === "mint_senior" && item.minted;
  const unwrapped = method === "unwrap" && item.unwrapped;
  const claimDecimals = method === "claim" && item.token && item.token in cfg.assets
    ? cfg.assets[item.token].decimals : SHARES;
  return unit && <>
    {input && <Pair label={method === "unwrap" ? "You unwrapped" : method === "wrap_amount" || method === "wrap_shares" ?
      "You wrapped" : method === "redeem_senior" || method === "redeem_junior" ? "You redeemed" : "You used"}>{input}</Pair>}
    {seniorMint && <Pair label="Received">{fmt(BigInt(seniorMint))} {sUSD}</Pair>}
    {unwrapped && <Pair label="Received">{fmt(BigInt(unwrapped))} {eUSD}</Pair>}
    <Pair label={method === "claim" ? "Claimed" : seniorMint ? "Shares minted" : unwrapped ? "Shares returned" : "Received"}>
      {fmt(BigInt(returned[0]), claimDecimals)} {unit}
    </Pair>
  </>;
}

type ReceiptProps = { app: Elastic; item: Receipt; close: () => void };

function ReceiptHeading({ title }: { title: string }) {
  const parts = /^(Mint|Minted|Redeem|Redeemed|Wrap|Wrapped|Unwrap|Unwrapped|Claim|Claimed|Received) (<?\d[\d.,]*) (\w+(?: shares)?)( with (?:USDC|weUSD|hYIELD))?$/.exec(title);
  if (!parts) return <h3>{title}</h3>;
  const [, action, amount, unit, source] = parts;
  return <>
    <span className="receipt-action" aria-hidden="true">{action}{source}</span>
    <ReceiptAmount amount={amount} unit={unit} label={title} />
  </>;
}

export function ReceiptPanel({ item, app, close, next, back }: ReceiptProps & { next?: FollowUp; back?: () => void }) {
  const cfg = useVault();
  const [exact, setExact] = useState(false);
  const { phase, hash, error, ledger, recipient } = item;
  const canceled = phase === "Canceled";
  const pending = !["Failed", "Confirmed", "Unresolved", "Canceled"].includes(phase);
  const done = phase === "Confirmed";
  const claims = done && !!item.claimsCreated?.length;
  const available = claims && item.claimsCreated!.some(s => app.balances?.claims[cfg.symbols.indexOf(s)]);
  const date = new Date(item.time);
  const { token = reviewTokens[item.method], title } = recordLabel(item, cfg);
  const follow = done && next && <Primary disabled={app.busy} onClick={next.go}>
    {app.busy ? "Refreshing balances…" : next.label} <Icon name="arrow" />
  </Primary>;
  const minted = done && riskMintToken(item);
  const titleBar = <><Icon name="receipt" size={21} />{minted ? "Mint receipt" : "Transaction receipt"}</>;
  const panel = { title: titleBar, close, back: back ? { label: "Activity", go: back } : undefined };
  if (minted) return <Panel {...panel}>
    <RiskMintReceipt item={item} token={minted} follow={follow} time={<LocalTime date={date} detailed />}
      wallet={app.wallet ? shortId(app.wallet.address) : undefined} />
  </Panel>;
  return <Panel {...panel}>
    <section className="receipt" data-pending={pending}>
      <div className="receipt-title" role="status">
        {token ? <PositionSeal token={token} /> : <Optical scene="vault" />}
        <ReceiptHeading title={title} />
        <div className="receipt-status">
          <strong className={pending || canceled ? "" : done ? "good" : "warning"}>
            <Mark phase={phase} />
            {available ? "Confirmed · Claim available" : claims ? "Confirmed" : receiptStatus(item)}
          </strong>
          {(done || ledger || !hash) && <LocalTime date={date} />}
        </div>
      </div>
      {phase === "Signing" && app.wallet?.kind === "freighter" && <p className="help">
        Open Varial to review and sign.{item.method === "mint_basket_pack" &&
          " If the fee looks too high for your balance, cancel and check your XLM balance in Varial before retrying."}
      </p>}
      {error && <p className={canceled ? "help" : "field-error"} role={canceled ? "status" : "alert"}>{error}</p>}
      {phase === "Unresolved" && !error && <p className="help">We couldn’t verify the result yet. Check this transaction before trying again.</p>}
      {claims && <div className="receipt-claim">
        <p>Your redemption went through. The vault set aside the {new Intl.ListFormat("en").format(item.claimsCreated!)} it couldn’t deliver.</p>
        {app.balances && !available && !app.busy && <p>There are no outstanding claims for these tokens.</p>}
        {follow}
      </div>}
      {done && <Result item={item} exact={exact} />}
      {recipient && <Pair label="Recipient"><span className="destination">{recipient}</span></Pair>}
      {(hash || ledger) && <details className="receipt-fold" open={done ? undefined : true}>
        <summary>Transaction details <Icon name="down" size={16} /></summary>
        {item.method !== "faucet_usdc" && <Pair label="Vault">{cfg.name}</Pair>}
        <Pair label="Network"><span className="token-name"><Icon name="star" size={17} />Stellar Testnet</span></Pair>
        {ledger ? <Pair label="Ledger">{ledger.toLocaleString("en-US")}</Pair> :
          <Pair label="Time"><LocalTime date={date} detailed /></Pair>}
        {hash && <Pair label="Transaction"><ExplorerLink id={hash} type="tx"><span>{shortId(hash)} <span className="explorer-name">· Stellar Expert</span></span></ExplorerLink></Pair>}
        {done && (item.returned?.length || item.zap) ? <PrecisionToggle exact={exact} setExact={setExact} /> : null}
      </details>}
      {phase === "Unresolved" && <Primary disabled={app.busy} onClick={() => app.recheck(item)}>
        {app.busy ? "Checking…" : "Check again"}
      </Primary>}
      {!claims && follow}
      <button className="secondary large" onClick={close}>
        {pending ? <>Minimize <Icon name="minimize" size={16} /></> : phase === "Unresolved" ? "Check later in Activity" :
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

export function Activity({ app, close, show, showWallet, returnTo, select }: {
  app: Elastic; showWallet: () => void; close: () => void; show: (item: Receipt) => void; returnTo?: Receipt;
  select?: (id: VaultId) => void;
}) {
  const cfg = useVault();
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
    {select && app.wallet && <VaultChoices select={select} disabled={app.busy} />}
    {!history.length ? <div className="empty">
      <Archive />
      <h3>No activity in this browser</h3>
      <p>{app.wallet ? `Transactions you submit for ${cfg.name} will appear in Activity for this wallet.` :
        "Connect a wallet to see its transactions from this browser."}</p>
      {!app.wallet && <Primary onClick={() => showWallet()}>Connect wallet <Icon name="wallet" /></Primary>}
    </div> : <div className="activity-log">
      <p>This browser saves the last 30 {cfg.name} transactions for this wallet.</p>
      {groupActivity(history).map(([day, records]) => <section key={day}>
        <h3>{day}</h3>
        {records.map(item => {
          const date = new Date(item.time);
          const { title, subtitle, token } = recordLabel(item, cfg);
          const confirmed = item.phase === "Confirmed";
          return <button className="history-item" key={item.hash || item.time}
            ref={item.time === returnTo?.time ? lastViewed : undefined} aria-haspopup="dialog" onClick={() => show(item)}>
            {confirmed && token ? <Coin symbol={token} size={29} /> : <Mark phase={item.phase} />}
            <span className="record-label">{title}
              {(!confirmed || subtitle) && <small className={confirmed ? "" : "warning"}>
                {confirmed ? subtitle : receiptStatus(item)}
              </small>}
            </span>
            <time dateTime={date.toISOString()} title={date.toLocaleString()}>
              {date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}
            </time>
            <Icon name="right" size={16} />
          </button>;
        })}
      </section>)}
    </div>}
  </Panel>;
}

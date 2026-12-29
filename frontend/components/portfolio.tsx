import { useState, useEffect, useRef } from "react";
import { assets, legacy, symbols, type SymbolName, type TradeContext } from "@/lib/model";
import { basketValue, dollarValue, formatUnits as fmt, quantity, inputUnits, mintCapacity, mintEstimate, portfolioValue, SHARES, shortId, summarize, weight } from "@/lib/units";
import { tradePause, type Position } from "@/lib/risk";
import type { TrancheState } from "@/lib/read";
import { Breakdown, Pair } from "./instruments";
import { Coin, Icon, Panel, Ticket, Primary } from "./ui";
import { useRisk } from "./use-risk";
import { useRiskQuote } from "./risk-order";
import { MintPreview, WrapPreview, type TradeTarget } from "./trade";
import { BasketGuide, ExitPath, MapLink, positionLabels, WrapGuide, type Holding } from "./token-guide";

export type GoTrade = (mode: TradeTarget, amount?: bigint) => void;
type Task = "basket" | "mint" | "starter" | Holding;
type RiskLink = (token?: Position, redeemShares?: bigint) => void;
type Row = { symbol: Holding; amount: bigint; value: bigint };
type Account = { senior: bigint; shares: bigint; junior: bigint };

function Claim({ context, asset, amount }: { context: TradeContext; asset: SymbolName; amount: bigint }) {
  const [to, setTo] = useState("");
  const [custom, setCustom] = useState(false);
  const [error, setError] = useState("");
  const owner = context.wallet!.address;
  return <form className="claim" onSubmit={async event => {
    event.preventDefault();
    const recipient = custom ? to.trim() : owner;
    try {
      const { validRecipient } = await import("@/lib/transactions");
      if (!validRecipient(recipient, false)) return setError("Enter a Stellar account or contract address.");
      context.review({ method: "claim", asset, to: recipient }, "Claim " + quantity(amount, assets[asset].decimals) + " " + asset);
    } catch { setError("Couldn’t validate the destination. Try again."); }
  }}>
    <div className="line">
      <span className="token-name"><Coin symbol={asset} size={24} />{quantity(amount, assets[asset].decimals)} {asset}</span>
      <button className="secondary" disabled={context.busy}>Claim {asset}</button>
    </div>
    <div className="claim-destination">
      <span>{custom ? "Another wallet or contract" : "My wallet · " + shortId(owner)}</span>
      <button type="button" className="link" aria-expanded={custom} disabled={context.busy}
        onClick={() => { setCustom(!custom); setTo(""); setError(""); }}>
        {custom ? "Use my wallet" : "Change address"}<span className="sr-only"> for {asset}</span>
      </button>
    </div>
    {custom && <label className="address-field">Deliver {asset} to
      <input autoComplete="off" autoCapitalize="off" spellCheck={false} aria-invalid={!!error}
        aria-describedby={error ? "claim-error-" + asset : undefined} value={to} placeholder="Stellar address (G… or C…)"
        onChange={e => { setTo(e.target.value); setError(""); }} />
    </label>}
    {error && <p className="field-error" id={"claim-error-" + asset} role="alert">{error}</p>}
  </form>;
}

export function StarterBasket({ context }: { context: TradeContext }) {
  const { vault, wallet, busy, balances, review, connect } = context;
  const [packs, setPacks] = useState("1");
  const count = Number(packs);
  const valid = Number.isInteger(count) && count > 0 && count <= 1000;
  const amounts = valid ? vault.pack.map(n => n * BigInt(count)) : undefined;
  return <>
    <div className="line ticket-heading"><h2>Starter basket</h2><Icon name="faucet" size={26} /></div>
    <p className="help">Each pack contains the test tokens you need to mint eUSD.</p>
    <div className="stepper"><label htmlFor="pack-count">Basket packs</label>
      <span>
        <button className="icon-button" aria-label="Remove pack" disabled={count <= 1 || busy}
          onClick={() => setPacks(String(Math.min(count - 1, 1000)))}><Icon name="minus" size={16} /></button>
        <input type="text" inputMode="numeric" id="pack-count" maxLength={4} value={packs} disabled={busy}
          aria-invalid={!valid} aria-describedby={valid ? undefined : "pack-error"}
          onChange={e => { if (/^\d*$/.test(e.target.value)) setPacks(e.target.value); }} />
        <button className="icon-button" aria-label="Add pack" disabled={count >= 1000 || busy}
          onClick={() => setPacks(String(count + 1))}><Icon name="plus" size={16} /></button>
      </span>
    </div>
    {!valid && <p className="field-error" role="alert" id="pack-error">Choose 1 to 1,000 packs.</p>}
    <Breakdown amounts={amounts} vault={vault} label="Basket value" />
    <Pair label="Mint estimate">{amounts ? mintEstimate(mintCapacity(vault, amounts).amount) + " eUSD" : "—"}</Pair>
    {wallet ? <Primary disabled={busy || !valid || !balances || !!context.loadError}
      onClick={() => review({ method: "mint_basket_pack", multiplier: count },
        "Get " + count + (count === 1 ? " basket pack" : " basket packs"))}>
      Get starter basket <Icon name="arrow" />
    </Primary> : <Primary onClick={connect}>Connect wallet <Icon name="wallet" /></Primary>}
    <p className="ticket-note">Test tokens only · Last accepted prices</p>
  </>;
}

function BasketInventory({ context, select }: { context: TradeContext; select: (task: Task) => void }) {
  const { vault, balances } = context;
  if (!balances) return null;
  const capacity = mintCapacity(vault, balances.collateral);
  return <>
    <h2>Basket tokens</h2>
    <p className="help">Minting uses all {symbols.length} assets in the same proportions as the reserve.</p>
    <Breakdown amounts={balances.collateral} vault={vault} label="In your wallet" />
    <Pair label="Mint estimate">{mintEstimate(capacity.amount)} eUSD</Pair>
    {capacity.limiting >= 0 && <p className="help">Your {symbols[capacity.limiting]} balance limits how much you can mint.</p>}
    <Primary disabled={!capacity.amount || vault.mintPaused} onClick={() => select("mint")}>
      {vault.mintPaused ? "Minting paused" : "Mint eUSD"}<Icon name="arrow" />
    </Primary>
    <button className="link more-link" onClick={() => select("starter")}>Get more test tokens <Icon name="faucet" /></button>
  </>;
}

function PositionDetails({ row, account, pool, ledger, context, risk }: {
  row: Row; account: Account; pool: TrancheState; ledger: number; context: TradeContext; risk: RiskLink;
}) {
  const token = row.symbol;
  const shares = token === "sUSD" ? account.shares : account.junior;
  const quote = useRiskQuote(context, token === "sUSD" || token === "xBASKET" ? { token, mint: false } : undefined,
    inputUnits(shares, SHARES), pool, ledger, shares);
  if (token !== "sUSD" && token !== "xBASKET") return null;
  const { paused, output } = quote;
  const priceHold = pool.underlying_status !== 0;
  const depositPause = tradePause(pool, token, true);
  return <>
    <h2 className="token-title"><Coin symbol={token} size={48} />Your {token}</h2>
    <div className="holding-value">{dollarValue(row.value)}</div>
    <p className="help">{token === "sUSD"
      ? "Your shares stay fixed. Your sUSD balance can grow at settlement and takes losses only after xBASKET runs out."
      : "Your token count stays fixed. You get gains left after sUSD and absorb losses first. Your entire position is at risk."}</p>
    <div className="holding-amounts">
      <Pair label="Current balance">{quantity(row.amount, token === "sUSD" ? 7 : SHARES)} {token}</Pair>
      {token === "sUSD" ? <Pair label="sUSD shares">{quantity(account.shares, SHARES)}</Pair> :
        <Pair label="Your share of xBASKET">{weight(account.junior, pool.total_junior_shares).toFixed(4)}%</Pair>}
      {!paused && <div className="redemption-quote" aria-live="polite">
        <Pair label="Full redemption">{output ? "≈ " + quantity(output, SHARES) + " weUSD" : quote.error ? "—" : "Checking…"}</Pair>
      </div>}
    </div>
    {paused && <p className="warning pause-note">Redemptions paused. {paused}</p>}
    {quote.error && <p className="field-error" role="alert">Full balance quote unavailable. {quote.error}</p>}
    {priceHold && paused ?
      <a className="secondary large check-sync" href="#simulator/shared">Check price sync <Icon name="arrow" /></a> :
      <Primary disabled={context.busy} onClick={() => risk(token, shares)}>
        {paused ? "Check pool backing" : "Preview redemption"} <Icon name="arrow" />
      </Primary>}
    {!depositPause ? <button className="link more-link" onClick={() => risk(token)}>Add to {token} <Icon name="right" /></button> :
      !paused && <p className="help">{priceHold ? "You can redeem sUSD at the last accepted prices. New deposits are on hold." :
        depositPause}</p>}
    <details className="more"><summary>How to return to basket tokens</summary>
      <ExitPath token={token} amount={output} />
    </details>
  </>;
}

function WalletRow({ row, active, select }: { row: Row; active: boolean; select: (task: Task) => void }) {
  const { symbol, value, amount } = row;
  const decimals = symbol === "weUSD" || symbol === "xBASKET" ? SHARES : 7;
  return <button className="position-row" data-symbol={symbol} aria-pressed={active} onClick={() => select(symbol)}>
    <Coin symbol={symbol} size={46} />
    <span><strong>{symbol}</strong><small>{positionLabels[symbol]}</small></span>
    <span className="position-amount" title={fmt(amount, decimals) + " " + symbol}>
      {dollarValue(value)}
      {symbol === "weUSD" || symbol === "xBASKET" ? <small>{summarize(amount, decimals)} {symbol}</small> : null}
    </span>
    <Icon name="right" size={20} />
  </button>;
}

export function Portfolio({ context, trade, risk, activity }: {
  context: TradeContext; trade: GoTrade; risk: RiskLink; activity: () => void;
}) {
  const { balances, wallet, vault } = context;
  const [chosen, choose] = useState<Task>();
  const [minted, setMinted] = useState<bigint>();
  const [details, setDetails] = useState(false);
  const [mobileDetail, setMobileDetail] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const { state, retry, failed, loading } = useRisk(context);
  const pool = state?.value;
  const account = state?.account;
  const junior = pool && account ? account.junior * pool.junior_nav_usd / pool.total_junior_shares : undefined;
  const values = balances && account && junior !== undefined ?
    portfolioValue(balances, vault.basket, account.senior, junior) : undefined;
  const rows: Row[] = [];
  if (balances) {
    if (balances.shares) rows.push({ symbol: "eUSD", amount: balances.eusd, value: balances.eusd });
    if (balances.wrapped) rows.push({ symbol: "weUSD", amount: balances.wrapped, value: balances.underlying });
    if (account?.shares) rows.push({ symbol: "sUSD", amount: account.senior, value: account.senior });
    if (account?.junior && junior !== undefined) rows.push({ symbol: "xBASKET", amount: account.junior, value: junior });
  }
  const collateral = balances && basketValue(balances.collateral, vault.basket);
  const capacity = balances && mintCapacity(vault, balances.collateral);
  const hasPositions = rows.length > 0;
  const checking = !!wallet && (!balances || (!account && !failed)) && !context.loadError;
  const firstTask = hasPositions ? rows[rows.length - 1].symbol : capacity?.amount ? "mint" : "starter";
  const active = chosen === "mint" || chosen === "basket" || chosen === "starter" ||
    rows.some(row => row.symbol === chosen) ? chosen! : firstTask;
  const current = rows.find(row => row.symbol === active);
  const wrapped = active === "weUSD";
  const compare = () => risk();

  function select(task: Task, mintedShares?: bigint) {
    setMinted(mintedShares);
    choose(task);
    if (window.matchMedia("(max-width: 860px)").matches) {
      if (!mobileDetail) opener.current = document.activeElement as HTMLElement;
      setMobileDetail(true);
      window.scrollTo(0, 0);
    }
  }
  function returnToList() {
    setMobileDetail(false);
    setMinted(undefined);
    choose(undefined);
    requestAnimationFrame(() => opener.current?.focus());
  }
  useEffect(() => {
    if (!mobileDetail) return;
    back.current?.focus({ preventScroll: true });
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) returnToList();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [mobileDetail]);
  // On confirmation return to the updated holdings. A cancelled review keeps the draft.
  const guided: TradeContext = { ...context, review: (action, label, after) => {
    const next = action.method === "mint_basket_pack" ? { label: "Preview a mint", go: () => select("mint") } :
      action.method === "mint_shares" ? { label: "Preview wrapping", go: () => select("eUSD", action.amount) } : undefined;
    context.review(action, label, () => { after?.(); choose(undefined); setMobileDetail(false); }, next);
  } };
  const map = <MapLink balances={balances} positions={account} compare={compare} />;
  const basketButton = balances && <button className="position-row basket-row" onClick={() => select("basket")}
    aria-pressed={active === "basket"}>
    <span className="stack-mark"><Icon name="layers" size={26} /></span>
    <span><strong>Basket tokens</strong><small>{balances.collateral.filter(n => n > 0n).length} of {symbols.length} assets held</small></span>
    <span className="position-amount">{dollarValue(collateral!)}</span>
    <Icon name="right" size={20} />
  </button>;
  const starter = <StarterBasket context={guided} />;
  return <div className={"spread account-view workspace-view" + (hasPositions ? " invested" : "") +
    (mobileDetail ? " show-task" : "")}>
    <div className="holdings">
      <div className="line portfolio-heading">
        <h1>Your portfolio</h1><span className="compact-network">Testnet</span>
      </div>
      {wallet ? <>
        <div className="portfolio-top">
          <div className="position-value" aria-live="polite">{values ? dollarValue(values.total) :
            <small>{failed || context.loadError ? "Total unavailable" : "Reading your positions…"}</small>}</div>
          <div className="actions">
            {!!(balances?.eusd || balances?.wrapped) && <button onClick={() => trade("Send")}><Icon name="send" /> Send</button>}
            <button onClick={activity}><Icon name="history" />Activity</button>
          </div>
        </div>
        {failed && <p className="field-error" role="alert">Risk positions unavailable. <button className="link" disabled={loading} onClick={retry}>Retry</button></p>}
        {values && <div className="value-parts">
          {values.claims > 0n ? <>
            <span>In your wallet <b>{dollarValue(values.total - values.claims)}</b></span>
            <span>To claim <b>{dollarValue(values.claims)}</b></span>
          </> : !hasPositions && <p>{capacity?.amount ? "You hold every asset needed to mint eUSD." :
            collateral ? "You need each basket token in the reserve proportions to mint eUSD." :
              "Get a free starter basket to try Velorum on Testnet."}</p>}
        </div>}
      </> : <p className="intro-copy">Connect your wallet to see your balances and manage your positions.</p>}

      {hasPositions && <>
        <div className="line portfolio-heading ledger-heading">
          <h2>Your positions</h2><strong>{values ? dollarValue(values.positions) : "—"}</strong>
        </div>
        {rows.map(row => <WalletRow key={row.symbol} row={row} active={row.symbol === active} select={select} />)}
        {basketButton}
      </>}

      {balances?.claims.some(n => n > 0n) && <section className="claims">
        <h2>Unclaimed collateral</h2>
        <p className="help">The vault held these tokens for you when delivery failed. Review and claim each one separately.</p>
        {balances.claims.map((amount, i) => amount > 0n &&
          <Claim key={symbols[i]} context={context} asset={symbols[i]} amount={amount} />)}
      </section>}

      {hasPositions && <div className="portfolio-links">
        <button className="link" onClick={() => select(capacity?.amount ? "mint" : "starter")}>
          {capacity?.amount ? "Mint eUSD" : "Get test tokens"} <Icon name="arrow" />
        </button>
        <button className="link" onClick={compare}>Compare risks <Icon name="right" /></button>
        {map}
      </div>}
      {hasPositions && rows.length === 1 && (active === "eUSD" || wrapped) && <WrapGuide />}
      {balances && (hasPositions || failed) && <details className="more">
        <summary>Share balances &amp; rates</summary>
        <Pair label="eUSD shares">{fmt(balances.shares, SHARES)}</Pair>
        <Pair label="1 weUSD">{quantity(vault.rate)} eUSD</Pair>
        <Pair label="Underlying eUSD">{fmt(balances.underlying)}</Pair>
        {account && <Pair label="sUSD shares">{fmt(account.shares, SHARES)}</Pair>}
        {account && <Pair label="xBASKET">{fmt(account.junior, SHARES)}</Pair>}
        <p className="help">Underlying eUSD is the value of your weUSD. It is counted once. Totals use unrounded amounts, so displayed values may differ by a cent.</p>
      </details>}
      {!legacy && !context.busy && <a className="link legacy-link" href="/legacy#portfolio">
        Open legacy five-token portfolio <Icon name="right" size={15} />
      </a>}
    </div>
    {!hasPositions && !checking && (!wallet || balances) && <div className={"first-steps" + (wallet ? " connected" : "")}>
      <BasketGuide details={() => setDetails(true)} />
      {!wallet && <button className="phone-only primary large" onClick={() => select("starter")}>
        Explore starter basket <Icon name="arrow" />
      </button>}
      <div className="portfolio-links">{map}<button className="link" onClick={compare}>Compare risks <Icon name="right" /></button></div>
    </div>}
    <div className="portfolio-task" hidden={checking && !hasPositions}>
      <h1 className="sr-only task-title">Manage portfolio</h1>
      <button className="link back-link phone-only" ref={back} onClick={returnToList}>
        <Icon name="arrow" /> Back to portfolio
      </button>
      <Ticket title="Manage portfolio">
        {wallet && !balances && context.loadError ? <p role="alert">Refresh your balances to manage this wallet.</p> :
          active === "basket" ? <BasketInventory context={context} select={select} /> :
          active === "mint" ? <>
            <h2>Preview a mint</h2>
            <MintPreview context={guided} total={values?.total} faucet={() => select("starter")} />
            <p className="ticket-note">Estimate at the last accepted prices · Test tokens only</p>
            <button className="link more-link" onClick={() => select("starter")}>Get more test tokens <Icon name="faucet" /></button>
          </> : active === "starter" ? <>
            {starter}
            {!!collateral && <button className="link more-link" onClick={() => select("basket")}>View my basket <Icon name="right" /></button>}
          </> : (active === "eUSD" || active === "weUSD") && balances ? <>
            <h2>{wrapped ? "Unwrap weUSD" : "Wrap eUSD"}</h2>
            <WrapPreview key={active + (minted ?? "")} context={guided} unwrap={wrapped} minted={minted} />
            <button className="link more-link" onClick={wrapped ? compare : () => trade("Redeem", balances.shares)}>
              {wrapped ? "Compare risk positions" : "Redeem eUSD for basket tokens"} <Icon name="right" />
            </button>
            <details className="more"><summary>Balance and exchange rate</summary>
              <Pair label="Your balance">{wrapped ? quantity(balances.wrapped, SHARES) + " weUSD" : quantity(balances.eusd) + " eUSD"}</Pair>
              <Pair label="1 weUSD">{quantity(vault.rate)} eUSD</Pair>
              <Pair label={wrapped ? "Underlying eUSD" : "Share of reserve"}>{wrapped ? quantity(balances.underlying) :
                weight(balances.shares, vault.totalShares).toFixed(4) + "%"}</Pair>
              <button className="link" onClick={() => trade(wrapped ? "Unwrap" : "Wrap")}>Open in Vault <Icon name="external" /></button>
            </details>
          </> : current && account && state && <PositionDetails row={current} context={context} account={account}
            pool={state.value} ledger={state.ledger} risk={risk} />}
      </Ticket>
      {(active === "eUSD" || wrapped) && <div className="phone-only"><WrapGuide /></div>}
    </div>
    {details && <Panel title="Basket details" close={() => setDetails(false)}>
      {balances ? <BasketInventory context={context} select={task => { setDetails(false); select(task); }} /> :
        <>
          <p>One starter basket contains all {symbols.length} assets. Each mint deposits them in the reserve’s proportions.</p>
          <Breakdown amounts={vault.pack} vault={vault} label="Starter basket value" />
          <Primary onClick={() => { setDetails(false); context.connect(); }}>Connect wallet <Icon name="wallet" /></Primary>
        </>}
    </Panel>}
  </div>;
}

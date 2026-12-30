import { useEffect, useRef, useState } from "react";
import { settlementCoverage, seniorShare, epochs, riskSplit, type TradeContext } from "@/lib/model";
import type { TrancheState, previewEpoch } from "@/lib/read";
import { formatUnits as fmt, quantity, inputUnits, mintCapacity, money, portfolioValue, SHARES, summarize, utc } from "@/lib/units";
import { depositImpact, type Position } from "@/lib/risk";
import { Pair } from "./instruments";
import { Coin, Details, ExplorerLink, Icon, Panel, Ticket, Primary } from "./ui";
import { MintPreview, WrapPreview } from "./trade";
import { StarterBasket } from "./portfolio-funds";
import { EntryPath, MapLink, positionLabels } from "./token-guide";
import { useRisk } from "./use-risk";
import { DepositScenario, Paused, RiskOrder, useRiskQuote } from "./risk-order";
import { Gains, PositionExample } from "./risk-scenarios";
import { PositionChoices, PositionGuide } from "./risk-positions";

function Epoch({ pool, context, close }: { pool: TrancheState; context: TradeContext; close: () => void }) {
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewEpoch>> | null>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    setPreview(undefined);
    if (pool.underlying_status !== 0) return;
    import("@/lib/read").then(api => api.previewEpoch())
      .then(result => { if (current) setPreview(result); })
      .catch(() => { if (current) setPreview(null); });
    return () => { current = false; };
  }, [pool, retry]);
  return <Panel title="Pool details" close={close}>
    <p>At settlement, sUSD can earn {seniorShare}% of the growth on its own portion above the previous paid price. The pool must keep at least {settlementCoverage}% backing after that payment. xBASKET gets the rest and takes losses first.</p>
    <Details rows={[
      ["Pool value", money(pool.total_nav_usd)],
      ["Coverage", pool.cr_bps === 0xffffffff ? "Unbounded" : fmt(BigInt(pool.cr_bps), 2) + "%"],
      ["weUSD held", quantity(pool.weusd_balance, SHARES)],
      ["sUSD claim", money(pool.senior_nav_usd)],
      ["sUSD value", money(pool.eff_senior_nav_usd)],
      ["xBASKET value", money(pool.junior_nav_usd)],
      ["1 weUSD", quantity(pool.current_weusd_rate) + " eUSD"],
      ["High-water mark", quantity(pool.hwm_rate) + " eUSD"],
      ["Last settlement", utc(pool.last_epoch_ts)],
      ["sUSD vault", <ExplorerLink key="s" id={riskSplit.trancheVault} />],
      ["xBASKET", <ExplorerLink key="x" id={riskSplit.xBasket} />],
    ]} />
    {pool.underlying_status !== 0 ? <p className="warning">Epoch settlement requires a live eUSD valuation.</p> :
      preview === null ? <p role="alert">Epoch preview unavailable. <button className="link" onClick={() => setRetry(n => n + 1)}>Retry</button></p> :
      !preview ? <p role="status">Checking the next epoch…</p> :
      <Pair label="Next epoch">{epochs[preview.outcome]} · {money(preview.senior_nav_usd)} senior claim</Pair>}
    {context.wallet ? <Primary disabled={!preview || pool.underlying_status !== 0 || context.busy || !context.balances}
      onClick={() => {
        if (!preview) return;
        close();
        context.review({ method: "sync_epoch", preview: epochs[preview.outcome], claim: preview.senior_nav_usd }, "Sync epoch");
      }}>Sync epoch <Icon name="sync" /></Primary> :
      <Primary onClick={() => { close(); context.connect(); }}>Connect wallet</Primary>}
  </Panel>;
}

export type RiskTarget = { token?: Position; redeemShares?: bigint };

export function Risk({ context, initial, portfolio }: {
  context: TradeContext; initial: RiskTarget; portfolio: () => void;
}) {
  const { wallet, balances, busy } = context;
  const { state, failed, loading, retry } = useRisk(context);
  const [token, setToken] = useState(initial.token);
  const [mint, setMint] = useState(!initial.redeemShares);
  const [picker, setPicker] = useState<"Mint" | "Redeem">();
  const [details, setDetails] = useState(false);
  const [lesson, setLesson] = useState<"example" | "gains">();
  const [exampleMove, setExampleMove] = useState(0);
  const [depositMove, setDepositMove] = useState(0);
  const [gain, setGain] = useState(10);
  const [input, setInput] = useState(() => wallet && initial.redeemShares ? inputUnits(initial.redeemShares, SHARES) : "");
  const [showOrder, setShowOrder] = useState(!!initial.token);
  const [showImpact, setShowImpact] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const start = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLDivElement>(null);
  const task = useRef<HTMLDivElement>(null);
  const pool = state?.value;
  const account = state?.account;
  const available = mint ? balances?.wrapped : token === "sUSD" ? account?.shares : account?.junior;
  const choice = token && !picker ? { token, mint } : undefined;
  const pickingMint = picker ? picker === "Mint" : mint;
  const quote = useRiskQuote(context, choice, input, pool, state?.ledger, available);

  function select(next?: Position, nextMint = mint) {
    if (token !== next || nextMint !== mint) {
      setInput("");
      setShowImpact(false);
    }
    setToken(next);
    setMint(nextMint);
    setPicker(undefined);
    setPreparing(false);
    setShowOrder(true);
    requestAnimationFrame(() => task.current?.querySelector("h2")?.focus({ preventScroll: true }));
  }
  function changePosition() {
    setShowImpact(false);
    setPicker(mint ? "Mint" : "Redeem");
    requestAnimationFrame(() => task.current?.querySelector<HTMLButtonElement>(".modes [aria-pressed=true]")?.focus());
  }
  function cancelChange() {
    setPicker(undefined);
    requestAnimationFrame(() => task.current?.querySelector<HTMLButtonElement>(".change-position")?.focus());
  }
  function prepare() {
    setPreparing(true);
    window.scrollTo(0, 0);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(".prepare-view .back-link")?.focus({ preventScroll: true }));
  }
  function explore() {
    setDepositMove(0);
    setShowImpact(true);
    requestAnimationFrame(() => {
      const heading = main.current?.querySelector("h1");
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: "start" });
    });
  }
  function returnToOrder() {
    setShowImpact(false);
    task.current?.querySelector("h2")?.focus({ preventScroll: true });
    task.current?.scrollIntoView({ block: "start" });
  }
  function compare() {
    setLesson(undefined);
    setPicker(undefined);
    setShowOrder(false);
    setPreparing(false);
    setShowImpact(false);
    window.scrollTo(0, 0);
    requestAnimationFrame(() => {
      if (start.current?.offsetWidth) start.current.focus({ preventScroll: true });
      else main.current?.querySelector("h1")?.focus({ preventScroll: true });
    });
  }
  function explain(next: "gains" | "example") {
    if (next === "example") setExampleMove(0);
    setLesson(next);
    window.scrollTo(0, 0);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(".lesson-view .back-link")?.focus({ preventScroll: true }));
  }
  useEffect(() => {
    if (showOrder && !lesson && back.current?.offsetWidth) {
      back.current.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }, [showOrder, lesson, !!pool]);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
      if (showImpact) returnToOrder();
      else if (picker && token && !lesson) cancelChange();
      else if (lesson || preparing || (showOrder && back.current?.offsetWidth)) compare();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [lesson, showOrder, showImpact, preparing, token, picker]);

  const map = <MapLink balances={balances} positions={account} compare={compare} compact />;
  if (!pool || !state) return <div className="spread risk workspace-view">
    <div className="risk-main" ref={main}>
      <PositionGuide busy token={token} mint={mint} select={select} />
      <div className="risk-meta">
        {map}
        {failed ? <p role="alert">Couldn’t load the Testnet pool. <button className="link" disabled={loading} onClick={retry}>Retry</button></p>
          : <p className="status" role="status"><span className="spinner" aria-hidden="true" />Reading the Testnet pool…</p>}
      </div>
    </div>
    {!failed && <div className="risk-task" aria-hidden="true"><div className="ticket waiting-ticket skeleton" /></div>}
  </div>;

  const junior = account ? account.junior * pool.junior_nav_usd / pool.total_junior_shares : 0n;
  const total = balances && account ? portfolioValue(balances, context.vault.basket, account.senior, junior).total : undefined;
  const step = !mint || !balances || (balances.wrapped && !preparing) ? undefined : balances.eusd ? "wrap" :
    mintCapacity(context.vault, balances.collateral).amount ? "mint" : "starter";
  const epoch = details && <Epoch pool={pool} context={context} close={() => setDetails(false)} />;
  const more = <button className="link" onClick={() => setDetails(true)}>Pool details <Icon name="right" /></button>;

  if (lesson === "example") return <PositionExample pool={pool} move={exampleMove} change={setExampleMove}
    back={compare} gains={() => explain("gains")} />;
  if (lesson === "gains") return <>
    <Gains pool={pool} move={gain} change={setGain} back={compare} details={() => setDetails(true)} />{epoch}
  </>;
  if (preparing && token && step && !quote.paused) {
    const guided: TradeContext = { ...context, review: (action, label, after) => {
      context.review(action, label, () => {
        after?.();
        if (action.method === "wrap_amount") {
          setPreparing(false);
          setShowOrder(true);
          setShowImpact(false);
        }
        window.scrollTo(0, 0);
      });
    } };
    return <div className="spread risk workspace-view prepare-view">
      <div>
        <button className="link back-link" onClick={compare}><Icon name="arrow" />Back to positions</button>
        <EntryPath step={step} token={token} />
      </div>
      <Ticket title="Get weUSD">
        {step === "starter" ? <StarterBasket context={guided} /> : step === "mint" ? <>
          <h2>Preview a mint</h2>
          <MintPreview context={guided} total={total} faucet={portfolio} />
        </> : <>
          <h2>Wrap eUSD</h2>
          <WrapPreview context={guided} />
        </>}
        <p className="ticket-note">Next position · {token}</p>
      </Ticket>
    </div>;
  }

  const impact = mint && token && quote.output && quote.amount && !step
    ? depositImpact(pool, context.vault, token, quote.amount, quote.output, depositMove) : undefined;
  const investment = showImpact && impact && token && <DepositScenario pool={pool} impact={impact}
    token={token} move={depositMove} change={setDepositMove} back={compare} returnToOrder={returnToOrder} />;
  const options = { token: mint === pickingMint ? token : undefined, mint: pickingMint, busy,
    select: (next: Position) => select(next, pickingMint) };
  const held = !!account && !!(account.shares || account.junior);
  const value = token === "sUSD" ? account?.senior : junior;
  const noPosition = !mint && available === 0n;
  const readingWallet = !!wallet && (!balances || !account);
  return <div className={"spread workspace-view risk" + (showOrder ? " ordering" : "")}>
    <div className="risk-main" ref={main}>
      {investment || <PositionGuide {...options} explain={explain}>
        <button className="primary large phone-only" ref={start} onClick={() => setShowOrder(true)}>
          {token ? "Continue with " + token : "Choose a position"}<Icon name="arrow" />
        </button>
      </PositionGuide>}
      <div className="risk-meta">
        {map}
        {more}
      </div>
    </div>
    <div className="risk-task" ref={task}>
      <h1 className="sr-only task-title">Risk split</h1>
      <button className="link back-link phone-only" onClick={compare} ref={back}><Icon name="arrow" />Back to positions</button>
      <Ticket title="Risk split">
        {choice ? <div className="order-heading">
          <Coin symbol={choice.token} size={48} />
          <div>
            <h2 tabIndex={-1}>{mint ? "Mint " : "Redeem "}{choice.token}</h2>
            <p>{mint ? positionLabels[choice.token] : "Receive weUSD"}</p>
          </div>
          <button className="link change-position" aria-label="Change position" disabled={busy} onClick={changePosition}>Change</button>
        </div> : <>
          <div className="modes" role="group" aria-label="Position action">
            {(["Mint", "Redeem"] as const).map((label, i) => <button key={label} aria-pressed={pickingMint === !i}
              disabled={busy} onClick={() => setPicker(label)}>{label}</button>)}
          </div>
          <h2>{pickingMint ? "Choose a position" : "Redeem for weUSD"}</h2>
          <PositionChoices {...options} />
          {token && <button className="link more-link" onClick={cancelChange}>Keep current selection</button>}
        </>}
        <div className="trade-options">
          {readingWallet ? <p role="status">{context.loadError || "Reading balances…"}</p> :
          !choice ? <>
            <p>{pool.underlying_status !== 0 && pool.eff_senior_nav_usd > 0n ?
              "You can still redeem sUSD for weUSD at the last accepted prices." :
              pickingMint ? "Redeem either position for weUSD when withdrawals are open." :
              "Select the position you want to exchange for weUSD."}</p>
            {!wallet && <Primary onClick={context.connect}>Connect wallet <Icon name="wallet" /></Primary>}
            {balances && pickingMint && <Pair label="Available">{summarize(balances.wrapped, SHARES)} weUSD</Pair>}
          </> : noPosition ? <>
            <p>You don’t hold {token} in this wallet.</p>
            <Primary onClick={() => select(token, true)}>Explore {token}<Icon name="arrow" /></Primary>
          </> : quote.paused ? <Paused choice={choice} pool={pool} refresh={retry} loading={loading}
            reason={quote.paused} value={value} /> :
          step && balances ? <>
            <p>You need weUSD to enter. {step === "wrap" ? "Wrap eUSD without changing your basket exposure." :
              step === "mint" ? "Mint eUSD from your basket, then wrap it." : "Get a starter basket to mint eUSD."}</p>
            {step === "wrap" && <Pair label="Available">{summarize(balances.eusd)} eUSD</Pair>}
            <Primary disabled={busy} onClick={prepare}>
              {step === "wrap" ? "Wrap eUSD" : step === "mint" ? "Preview mint" : "Get started"}<Icon name="arrow" />
            </Primary>
          </> : <>
            <RiskOrder context={context} choice={choice} quote={quote} input={input}
              setInput={s => { setShowImpact(false); setInput(s); }} available={available}
              loading={loading} retry={retry} pool={pool} impact={impact} prepare={prepare} explore={explore} />
          </>}
        </div>
        {account && held && <details className="more"><summary>Your risk positions</summary>
          <Pair label="sUSD">{fmt(account.senior)}</Pair>
          <Pair label="sUSD shares">{fmt(account.shares, SHARES)}</Pair>
          <Pair label="xBASKET">{fmt(account.junior, SHARES)}</Pair>
          <button className="link detail-link" onClick={portfolio}>View portfolio <Icon name="right" /></button>
        </details>}
        <div className="phone-only ticket-extras">{map}{more}</div>
      </Ticket>
    </div>
    {epoch}
  </div>;
}

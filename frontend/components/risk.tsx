import { useEffect, useRef, useState } from "react";
import { type TradeContext } from "@/lib/model";
import { tokenLabel } from "@/lib/vaults";
import { inputUnits, mintCapacity, portfolioValue, SHARES, summarize } from "@/lib/units";
import type { Position } from "@/lib/risk";
import { Pair } from "./instruments";
import { Icon, Ticket, Primary } from "./ui";
import { MintPreview, WrapPreview } from "./trade";
import { StarterBasket } from "./portfolio-funds";
import { EntryPath, MapLink } from "./token-guide";
import { useRisk } from "./use-risk";
import { Paused, PositionForm, usePositionTrade } from "./risk-order";
import { Comparison, Walkthrough } from "./risk-scenarios";
import { PositionGuide, positions, RiskSeal, roles } from "./risk-positions";
import { Epoch } from "./risk-pool";
import { ApyButton } from "./apy";
import { Optical } from "./optical";

export type RiskTarget = { token?: Position; redeemShares?: bigint; action?: "mint" | "redeem" | "example" };
type Lesson = "example" | "walkthrough";

export function Risk({ context, initial, portfolio, back }: {
  context: TradeContext; initial: RiskTarget; portfolio: () => void; back: () => void;
}) {
  const { config: cfg, wallet, balances, busy } = context;
  const { eUSD, weUSD } = cfg.tokens;
  const hasZapper = !!cfg.zapper;
  const hasFaucet = !!cfg.contracts.basketFaucet;
  const t = (tok: string) => tokenLabel(cfg, tok);
  const { state, failed, loading, retry } = useRisk(context);
  const [token, setToken] = useState(initial.token);
  const [mint, setMint] = useState(!initial.redeemShares && initial.action !== "redeem");
  const [usdc, setUsdc] = useState(hasZapper && (!initial.token || !!initial.action));
  const [byShares, setByShares] = useState(!!initial.redeemShares);
  const [slippage, setSlippage] = useState(50);
  const [input, setInput] = useState(() => wallet && initial.redeemShares ? inputUnits(initial.redeemShares, SHARES) : "");
  const [lesson, setLesson] = useState<Lesson | undefined>(initial.action === "example" ? "example" : undefined);
  const [move, setMove] = useState(10);
  const [details, setDetails] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [picker, setPicker] = useState(false);
  const main = useRef<HTMLDivElement>(null);
  const task = useRef<HTMLDivElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const pool = state?.value;
  const account = state?.account;
  const choice = token ? { token, mint } : undefined;
  const trade = usePositionTrade(context, state, choice, input, usdc, byShares, slippage, move);
  const { deposit, paused, available } = trade;

  function focus(section: "order" | "positions") {
    requestAnimationFrame(() => {
      const heading = section === "order" ? task.current?.querySelector("h2") : main.current?.querySelector("h1");
      heading?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    });
  }
  useEffect(() => {
    if (initial.token) focus("order");
  }, [initial.token]);

  function select(next: Position, nextMint: boolean) {
    if (!token || mint !== nextMint || (!mint && next !== token)) {
      setInput("");
      setByShares(false);
      if (!token || mint !== nextMint) setUsdc(hasZapper);
      setMove(10);
    }
    setLesson(undefined);
    setPicker(false);
    setToken(next);
    setMint(nextMint);
    focus("order");
  }
  function overview(next?: Lesson) {
    if (!next && (initial.token || initial.action)) return back();
    setToken(undefined);
    setInput("");
    setPreparing(false);
    setPicker(false);
    setMove(10);
    setLesson(next);
    focus("positions");
  }
  function prepare() {
    if (!hasFaucet && step === "starter") {
      setUsdc(true);
      return;
    }
    setPreparing(true);
    window.scrollTo(0, 0);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(".prepare-view .back-link")?.focus({ preventScroll: true }));
  }
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || document.querySelector("dialog[open]") || event.defaultPrevented) return;
      if (picker) { setPicker(false); change.current?.focus(); }
      else if (preparing) { setPreparing(false); focus("order"); }
      else if (lesson || token) overview();
      else back();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [picker, preparing, lesson, token, back]);

  const junior = account && pool ? account.junior * pool.junior_nav_usd / pool.total_junior_shares : 0n;
  const total = balances && account ? portfolioValue(balances, context.vault.basket, account.senior, junior).total : undefined;
  const step = !mint || usdc || !balances || (balances.wrapped && !preparing) ? undefined : balances.eusd ? "wrap" :
    mintCapacity(context.vault, balances.collateral).amount ? "mint" : "starter";

  if (preparing && token && step && !trade.paused) {
    const guided: TradeContext = { ...context, review: (action, label, after) => {
      context.review(action, label, () => {
        after?.();
        if (action.method === "wrap_amount" || action.method === "wrap_shares") {
          setPreparing(false);
          focus("order");
        }
        window.scrollTo(0, 0);
      });
    } };
    return <div className="spread risk workspace-view prepare-view">
      <div>
        <button className="link back-link" onClick={() => { setPreparing(false); focus("order"); }}><Icon name="arrow" />Back to mint</button>
        <EntryPath step={step} token={token} />
      </div>
      <Ticket title={`Get ${weUSD}`}>
        {step === "starter" ? <StarterBasket context={guided} /> : step === "mint" ? <>
          <h2>Preview a mint</h2>
          <MintPreview context={guided} total={total} faucet={portfolio} />
        </> : <>
          <h2>Wrap {eUSD}</h2>
          <WrapPreview context={guided} />
        </>}
        <p className="ticket-note">Next position · {t(token)}</p>
      </Ticket>
    </div>;
  }

  const readingWallet = !!wallet && (!balances || !account);
  const unavailable = !pool || !state;
  const choices = { select, busy: busy || unavailable || readingWallet };
  const map = <MapLink balances={balances} positions={account} compare={() => overview()} compact />;
  const more = <button className="link" onClick={() => setDetails(true)}>Pool details <Icon name="right" size={16} /></button>;
  const status = unavailable ? failed ?
    <p role="alert">Couldn’t load the pool. <button className="link" disabled={loading} onClick={retry}>Retry</button></p> :
    <p className="status" role="status"><span className="spinner" aria-hidden="true" />Reading the pool…</p> :
    readingWallet && <p role="status">{context.loadError || "Reading balances…"}</p>;
  const lessonView = pool && lesson === "walkthrough" ? <Walkthrough pool={pool} details={() => setDetails(true)} compare={() => overview("example")} /> :
    pool && (lesson === "example" || deposit) ? <Comparison pool={pool} move={move} change={setMove} deposit={deposit} {...choices} /> : null;

  return <div className={"spread workspace-view risk" + (choice ? " ordering" : "")}>
    <div className={"risk-main" + (deposit ? " rs-personal" : "")} ref={main}>
      {lesson && <button className="link back-link" onClick={() => overview()}><Icon name="arrow" />Back to positions</button>}
      {lessonView || (!lesson && <PositionGuide {...choices} account={account} juniorValue={junior} selected={mint ? token : undefined} portfolio={portfolio} />)}
      {!choice && status}
      {!choice && pool && lesson !== "walkthrough" && <div className="rs-learn">
        {lesson !== "example" && <button className="link" onClick={() => overview("example")}>
          <Icon name="exchange" size={17} /> Compare $10 in each</button>}
        <button className="link" onClick={() => overview("walkthrough")}>How the pool works <Icon name="right" size={16} /></button>
      </div>}
      {lesson !== "walkthrough" && <div className="risk-meta">{map}{pool && more}</div>}
    </div>
    {!choice && <Optical scene="split" />}
    {choice && token && <div className="risk-task" ref={task} data-symbol={token}>
      {!deposit && <h1 className="sr-only task-title">Risk split</h1>}
      <button className="link back-link" onClick={() => overview()}><Icon name="arrow" />Back to positions</button>
      <Ticket title="Risk split">
        <div className="rs-order-head">
          <RiskSeal token={token} size={50} />
          <div>
            <h2 tabIndex={-1}>{mint ? "Mint " : "Redeem "}{t(token)}</h2>
            {mint && !paused && <ApyButton token={token} />}
          </div>
          <button className="link change-position" aria-expanded={picker} ref={change}
            disabled={busy} onClick={() => setPicker(!picker)}>Change <Icon name="down" size={16} /></button>
        </div>
        {picker && <div className="rs-picker" role="group" aria-label="Choose a position">
          {positions.map(pos => <button key={pos} data-symbol={pos} aria-pressed={token === pos} disabled={busy} onClick={() => select(pos, mint)}>
            <RiskSeal token={pos} size={36} /><span>{t(pos)}<small>{roles[pos]}</small></span>
            {token === pos && <Icon name="check" />}
          </button>)}
        </div>}
        <div className="trade-options">
          {!pool || readingWallet ? status : !mint && available === 0n ? <>
            <p>You don’t hold {t(token)} in this wallet.</p>
            <Primary onClick={() => select(token, true)}>Explore {t(token)}<Icon name="arrow" /></Primary>
          </> : paused ? <Paused choice={choice} pool={pool} refresh={retry} loading={loading}
            reason={paused} value={token === "sUSD" ? account?.senior : junior} /> :
          trade.direct.changed ? <>
            <p role="status">{trade.direct.error}</p>
            <Primary disabled={context.refreshing} onClick={context.refresh}>Refresh prices <Icon name="sync" /></Primary>
          </> : <>
            {step && balances ? <>
              <p>You need {weUSD} to enter. {step === "wrap" ? `Wrap ${eUSD} without changing your basket exposure.` :
                step === "mint" ? `Mint ${eUSD} from your basket, then wrap it.` : hasFaucet ? `Get a starter basket to mint ${eUSD}.` : `Mint ${t(token)} directly with USDC.`}</p>
              {step === "wrap" && <Pair label="Available">{summarize(balances.eusd)} {eUSD}</Pair>}
              <Primary disabled={busy} onClick={prepare}>
                {step === "wrap" ? `Wrap ${eUSD}` : step === "mint" ? "Preview mint" : hasFaucet ? "Get started" : "Mint with USDC"}<Icon name="arrow" />
              </Primary>
            </> : <PositionForm context={context} choice={choice} trade={trade} input={input} setInput={setInput}
              usdc={usdc} byShares={byShares} changeUnit={() => { setByShares(!byShares); setInput(""); }}
              slippage={setSlippage} prepare={prepare} retry={retry} loading={loading} />}
            {hasZapper && <button className="link rs-route" disabled={busy} onClick={() => {
              setUsdc(!usdc);
              if (mint) setInput("");
            }}>{mint ? "Mint with " : "Redeem for "}{usdc ? weUSD : "USDC"} <Icon name="right" size={16} /></button>}
          </>}
        </div>
        <div className="ticket-extras">{map}{pool && more}</div>
      </Ticket>
    </div>}
    {details && pool && <Epoch pool={pool} context={context} close={() => setDetails(false)} />}
  </div>;
}

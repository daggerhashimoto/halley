import { useEffect, useRef, useState } from "react";
import { zapper, type SymbolName, type TradeContext, type ZapTarget } from "@/lib/model";
import { consistent, holdings, isSmall, positionValue, type Holding } from "@/lib/portfolio";
import { basketValue, inputUnits, quantity, SHARES } from "@/lib/units";
import { tradePause, type Position } from "@/lib/risk";
import type { TrancheState } from "@/lib/read";
import { Icon, Panel, Ticket } from "./ui";
import { useRisk } from "./use-risk";
import { useRiskQuote } from "./risk-order";
import { MintPreview, starterRequests, WrapPreview, type TradeTarget } from "./trade";
import { ZapForm, type ZapDraft } from "./zap";
import { BasketInventory, StarterBasket, WalletFunds } from "./portfolio-funds";
import { ExploreVault, MintChoices, Welcome } from "./portfolio-welcome";
import { PositionList, PositionSummary, type PositionAction } from "./portfolio-position";
import { PortfolioPerformance } from "./portfolio-performance";
import { ExitPath, TokenMap } from "./token-guide";
import { ApyButton } from "./apy";

type Navigation = {
  trade: (mode: TradeTarget, amount?: bigint) => void;
  risk: (token?: Position, redeemShares?: bigint) => void;
};
type Editor = { kind: PositionAction; token: ZapTarget; minted?: bigint } | { kind: "starter" | "basketMint" };
type Sheet = "explore" | "basket" | "choose" | "total" | "map";

function ReturnToBasket({ context, token, shares, pool, ledger }: {
  context: TradeContext; token: Position; shares: bigint; pool: TrancheState; ledger?: number;
}) {
  const [open, setOpen] = useState(false);
  const quote = useRiskQuote(context, open ? { token, mint: false } : undefined,
    inputUnits(shares, SHARES), pool, ledger, shares);
  return <details className="pf-exit pf-equation" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>How to return to basket tokens <Icon name="down" size={16} /></summary>
    <ExitPath token={token} amount={quote.output} />
    {quote.error && <p className="field-error" role="alert">{quote.error}
      {quote.retryable && <> <button className="link" onClick={quote.retry}>Retry</button></>}
    </p>}
  </details>;
}

function PortfolioOrder({ editor, context, row, pool, ledger, risk, trade, request }: Navigation & {
  editor: Extract<Editor, { token: ZapTarget }>; context: TradeContext; row?: Holding;
  pool?: TrancheState; ledger?: number; request: () => void;
}) {
  const { token, kind, minted } = editor;
  const [draft, setDraft] = useState<ZapDraft>({ target: token, input: "", slippageBps: 100 });
  const mint = kind === "Mint";
  const tranche = token === "sUSD" || token === "xBASKET";
  const paused = tranche && pool ? tradePause(pool, token, mint) : undefined;
  const unwrap = kind === "Unwrap";
  if (!mint && !row) return <>
    <h2 tabIndex={-1}>{kind} {token}</h2>
    <p className="help" role="status">{tranche && !pool ? "We couldn’t load this position. Refresh to try again." :
      "Your wallet no longer holds " + token + "."}</p>
  </>;
  if (kind === "Wrap" || unwrap) return <>
    <h2 tabIndex={-1}>{kind} {token}</h2>
    <p className="help">{unwrap ? "Turn weUSD back into eUSD. Your eUSD balance will follow the basket." :
      "Keep a fixed number of weUSD while the price follows the basket."}</p>
    <p className="help">1 weUSD ≈ {quantity(context.vault.rate)} eUSD</p>
    <WrapPreview context={context} portfolio unwrap={unwrap} minted={minted} />
  </>;
  return <>
    <h2 tabIndex={-1}>{kind} {token}</h2>
    {mint && !paused && <ApyButton token={token} />}
    <p className="help">{mint ? "Pay with USDC. Any unused USDC returns to your wallet." :
      token === "sUSD" && row ? <>Your {quantity(row.units, SHARES)} shares represent {quantity(row.amount)} sUSD today.</> :
        "Choose how much " + token + " to redeem for USDC."}</p>
    {paused ? <p className="warning pause-note" role="status">{paused}</p> :
      zapper && <ZapForm context={context} mint={mint} draft={draft} setDraft={setDraft}
        position={{ token, balance: token === "sUSD" ? row?.units : row?.amount, pool }} faucet={request} />}
    {token === "eUSD" && <button className="link pf-alt" onClick={() => trade(kind, mint ? undefined : row?.units)}>
      {mint ? "Mint with basket tokens" : "Redeem for basket tokens"} <Icon name="right" size={16} />
    </button>}
    {tranche && <button className="link pf-alt" onClick={() => risk(token, mint ? undefined : row?.units)}>
      {paused ? "Check pool backing" : mint ? "Mint with weUSD" : "Redeem for weUSD"} <Icon name="right" size={16} />
    </button>}
    {tranche && !mint && !paused && pool && row && <ReturnToBasket
      context={context} token={token} shares={row.units} pool={pool} ledger={ledger} />}
  </>;
}

export function Portfolio({ context, trade, risk, activity, claim }: Navigation & {
  context: TradeContext; activity: () => void; claim: (asset: SymbolName) => void;
}) {
  const { wallet, balances, vault, busy, loadError } = context;
  const [target, choose] = useState<ZapTarget>("eUSD");
  const [picked, pick] = useState<ZapTarget>();
  const [editor, edit] = useState<Editor>();
  const [sheet, show] = useState<Sheet>();
  const [detail, setDetail] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const returning = useRef(false);
  const { snapshot, failed, retry, loading } = useRisk(context, !!wallet);
  const state = snapshot?.state;
  const paired = snapshot?.balances && balances ? snapshot : undefined;
  const rows = balances ? holdings(paired?.vault ?? vault, paired?.balances ?? balances, paired?.state) : [];
  const mismatch = paired?.balances && !consistent(paired.vault, paired.balances, paired.state);
  const total = paired && !mismatch ? rows.reduce((sum, row) => sum + row.value, 0n) : undefined;
  const worth = total !== undefined ? positionValue(rows, total) : "—";
  const current = rows.find(row => row.token === picked) ?? rows.find(row => !isSmall(row)) ?? rows[0];
  const selected = editor && "token" in editor ? editor.token : current?.token;
  const editingRow = rows.find(row => row.token === selected);
  const standalone = !current && !!editor;
  const pending = !!wallet && (!balances || (!paired && !failed));
  const close = () => show(undefined);

  function focus(selector: string) {
    requestAnimationFrame(() => {
      const node = root.current?.querySelector<HTMLElement>(selector);
      if (!node || document.querySelector("dialog[open]")) return;
      node.focus({ preventScroll: true });
      node.scrollIntoView({ block: "nearest" });
    });
  }

  function home() {
    returning.current = true;
    setDetail(false);
    edit(undefined);
  }

  function back() {
    if (!editor || !current || !detail) return home();
    edit(undefined);
    focus(".pf-summary h2");
  }

  useEffect(() => {
    if (!detail && !editor) {
      if (returning.current) {
        returning.current = false;
        const node = opener.current?.isConnected ? opener.current : root.current?.querySelector<HTMLElement>("h1");
        node?.focus({ preventScroll: true });
        node?.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    returning.current = false;
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("dialog[open], [role=tooltip]")) back();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  });

  function select(token: ZapTarget) {
    edit(undefined);
    pick(token);
    setDetail(true);
    if (window.matchMedia("(max-width: 860px)").matches) {
      window.scrollTo(0, 0);
      focus(".pf-summary h2");
    }
  }

  function begin(next: Editor, fromPosition = false) {
    close();
    setDetail(fromPosition);
    edit(next);
    if (!current || window.matchMedia("(max-width: 860px)").matches) window.scrollTo(0, 0);
    focus(".pf-editor h2");
  }

  // Never hand a quote from the previous overview to an updated wallet.
  const guided: TradeContext = { ...context, busy: busy || (!!paired && paired.balances !== balances),
    review: (action, label, after) => {
      if (paired && paired.balances !== balances) return;
      const next = action.method === "mint_basket_pack" ? {
        label: "Preview a mint", go: () => begin({ kind: "basketMint" }),
      } : action.method === "mint_shares" ? {
        label: "Wrap eUSD", go: () => begin({ kind: "Wrap", token: "eUSD", minted: action.amount }),
      } : action.method === "unwrap" ? undefined : { label: "View portfolio", go: home };
      context.review(action, label, () => {
        after?.();
        edit(undefined);
        setDetail(false);
        if (action.method === "zap_in") pick(action.target);
        else if (action.method === "unwrap" || action.method === "mint_shares") pick("eUSD");
        else if (action.method === "wrap_amount" || action.method === "wrap_shares") pick("weUSD");
      }, next);
    },
  };

  function request() {
    const { action, label } = starterRequests.usdc;
    context.review(action, label, undefined, { label: "View portfolio", go: home });
  }
  const funds = <WalletFunds context={context} claim={claim} basket={() => show("basket")}
    mint={current || failed ? () => balances?.usdc ? show("choose") : request() : undefined} />;
  // Keep the selected number of packs while a new connection reads the wallet.
  const waiting = (pending && editor?.kind !== "starter") || (failed && !current && !editor);
  const error = failed && <p className="field-error" role="alert">
    Couldn’t load sUSD and xBASKET. <button className="link" disabled={loading} onClick={retry}>Retry</button>
  </p>;
  return <div ref={root} className="pf-root" onClickCapture={event => {
    // WebKit does not focus a clicked button. Remember the actual trigger so
    // going back also restores keyboard focus and scroll position there.
    const button = (event.target as Element).closest<HTMLButtonElement>(".pf-entry, .pf-funds, .pf-welcome-actions button");
    if (button) opener.current = button;
  }}>
    {waiting ? <section className="pf-wait">
      <h1>Your portfolio</h1>
      {loadError ? <p>Refresh to view this wallet’s balances.</p> : failed ? <>{error}{funds}</> :
        <p role="status">Reading your positions…</p>}
    </section> : !current && !editor ?
      <Welcome context={context} target={target} choose={choose} explore={() => show("explore")}
        start={() => balances?.usdc ? begin({ kind: "Mint", token: target }) : zapper ? request() : begin({ kind: "starter" })}>
        {funds}
      </Welcome> :
      <div className="pf-workspace" data-detail={!!(detail || editor)} data-standalone={standalone}>
        {current && <div className="pf-overview">
          <div className="pf-money">
            <div className="line"><h1 tabIndex={-1}>Your portfolio</h1><span className="compact-network">Testnet</span></div>
            <button className="link pf-activity" aria-haspopup="dialog" onClick={activity}><Icon name="history" />Activity</button>
            <div className="pf-total" aria-live="polite" data-long={worth.length > 12}>{worth}</div>
            <button className="pf-what" aria-haspopup="dialog" onClick={() => show("total")}>Value of your positions <Icon name="info" size={16} /></button>
          </div>
          {error}
          {mismatch && <p className="field-error" role="alert">Prices changed while your balances loaded.
            {" "}<button className="link" onClick={context.refresh} disabled={context.refreshing}>Refresh balances</button>
          </p>}
          {paired?.balances && total !== undefined && <PortfolioPerformance
            vault={paired.vault} balances={paired.balances} risk={paired.state} total={total} />}
          {funds}
          <PositionList rows={rows} active={selected} select={select}
            clearSelection={() => { pick(undefined); edit(undefined); setDetail(false); }} />
        </div>}
        <div className="pf-inspector" data-nested={!!editor && detail && !!current}>
          <h1 className="sr-only pf-detail-heading">Manage portfolio</h1>
          <div className="pf-back">
            <button className="link" onClick={home}><Icon name="arrow" /> Back to portfolio</button>
            <span>All-Weather</span>
          </div>
          <Ticket title="Manage portfolio" className={editor ? "pf-editor" : "pf-detail"}>
            {editor ? <div key={editor.kind + ("token" in editor ? editor.token : "")}>
              {!standalone && <button className="link pf-previous" onClick={back}>
                <Icon name="arrow" size={17} /> {detail && current ? "Back to " + current.token : "Back to portfolio"}
              </button>}
              {editor.kind === "starter" ? <StarterBasket context={guided} /> :
                editor.kind === "basketMint" ? <>
                  <h2 tabIndex={-1}>Mint eUSD</h2>
                  <MintPreview context={guided} total={total === undefined || !balances ? undefined :
                    total + basketValue(balances.collateral, vault.basket) + basketValue(balances.claims, vault.basket)}
                    faucet={() => begin({ kind: "starter" })} />
                </> : "token" in editor && <PortfolioOrder editor={editor} context={guided} row={editingRow}
                  pool={state?.value} ledger={state?.ledger} trade={trade} risk={risk} request={request} />}
            </div> : current && <PositionSummary key={current.token} row={current} total={total}
              pool={state?.value} compare={() => risk()} checkPool={() => risk(current.token === "sUSD" ? "sUSD" : "xBASKET", current.units)}
              act={kind => kind === "Mint" && !balances?.usdc ? request() : begin({ kind, token: current.token }, true)} />}
          </Ticket>
        </div>
      </div>}
    {sheet === "explore" && <ExploreVault close={close} starter={() => begin({ kind: "starter" })} map={() => show("map")} />}
    {sheet === "map" && <TokenMap balances={balances} positions={state?.account} compare={() => risk()} close={close} />}
    {sheet === "choose" && <MintChoices cash={balances?.usdc ?? 0n} close={close} choose={token => begin({ kind: "Mint", token })} />}
    {sheet === "basket" && <Panel title="Basket tokens" close={close}>
      <BasketInventory context={context} select={kind => begin({ kind })} />
    </Panel>}
    {sheet === "total" && <Panel title="Value of your positions" close={close}>
      <p className="intro">This is the combined value of your All-Weather positions at the vault’s last accepted prices.</p>
      <p>USDC, basket tokens in your wallet and unclaimed redemptions are separate. The eUSD behind weUSD counts only once.</p>
      <p className="help">Totals use full balances before rounding. The amount you receive when redeeming can differ from this value.</p>
      <button className="link more-link" onClick={() => show("map")}>How the tokens connect <Icon name="right" size={16} /></button>
    </Panel>}
  </div>;
}

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { type SymbolName, type TradeContext, type ZapTarget } from "@/lib/model";
import { tokenLabel, type VaultId } from "@/lib/vaults";
import { combinedPortfolio, isSmall, positionValue, type Holding, type PortfolioAccounts } from "@/lib/portfolio";
import { basketValue, inputUnits, quantity, SHARES } from "@/lib/units";
import { tradePause, type Position } from "@/lib/risk";
import type { TrancheState } from "@/lib/read";
import { Icon, Panel, Ticket } from "./ui";
import { VaultProvider } from "./vault-context";
import { useRiskQuote } from "./risk-order";
import { MintPreview, starterRequests, WrapPreview, type TradeTarget } from "./trade";
import { ZapForm, type ZapDraft } from "./zap";
import { BasketInventory, StarterBasket, WalletFunds } from "./portfolio-funds";
import { ExploreVault, MintChoices, PortfolioArt, Welcome } from "./portfolio-welcome";
import { VaultChoices } from "./vaults";
import { PositionList, PositionSummary, type PositionAction } from "./portfolio-position";
import { PerformancePeriod, PortfolioPerformance, type PerformanceRange } from "./portfolio-performance";
import { ExitPath, TokenMap } from "./token-guide";
import { ApyButton } from "./apy";

type Navigation = {
  trade: (mode: TradeTarget, amount?: bigint) => void;
  risk: (token?: Position, redeemShares?: bigint) => void;
};
type Editor = { kind: PositionAction; token: ZapTarget; minted?: bigint } | { kind: "starter" | "basketMint" };
type Sheet = "basket" | "choose" | "total" | "map";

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
  const cfg = context.config;
  const { eUSD, weUSD, sUSD } = cfg.tokens;
  const { token, kind, minted } = editor;
  const shown = tokenLabel(cfg, token);
  const [draft, setDraft] = useState<ZapDraft>({ target: token, input: "", slippageBps: 100 });
  const mint = kind === "Mint";
  const tranche = token === "sUSD" || token === "xBASKET";
  const paused = tranche && pool ? tradePause(pool, token, mint, cfg) : undefined;
  const unwrap = kind === "Unwrap";
  if (!mint && !row) return <>
    <h2 tabIndex={-1}>{kind} {shown}</h2>
    <p className="help" role="status">{tranche && !pool ? "We couldn’t load this position. Refresh to try again." :
      "Your wallet no longer holds " + shown + "."}</p>
  </>;
  if (kind === "Wrap" || unwrap) return <>
    <h2 tabIndex={-1}>{kind} {shown}</h2>
    <p className="help">{unwrap ? `Turn ${weUSD} back into ${eUSD}. Your ${eUSD} balance will follow the basket.` :
      `Keep a fixed number of ${weUSD} while the price follows the basket.`}</p>
    <p className="help">1 {weUSD} ≈ {quantity(context.vault.rate)} {eUSD}</p>
    <WrapPreview context={context} portfolio unwrap={unwrap} minted={minted} />
  </>;
  return <>
    <h2 tabIndex={-1}>{kind} {shown}</h2>
    {mint && !paused && <ApyButton token={token} />}
    <p className="help">{mint ? "Pay with USDC. Any unused USDC returns to your wallet." :
      token === "sUSD" && row ? <>Your {quantity(row.units, SHARES)} shares represent {quantity(row.amount)} {sUSD} today.</> :
        "Choose how much " + shown + " to redeem for USDC."}</p>
    {paused ? <p className="warning pause-note" role="status">{paused}</p> :
      cfg.zapper && <ZapForm context={context} mint={mint} draft={draft} setDraft={setDraft}
        position={{ token, balance: token === "sUSD" ? row?.units : row?.amount, pool }} faucet={request} />}
    {token === "eUSD" && <button className="link pf-alt" onClick={() => trade(kind, mint ? undefined : row?.units)}>
      {mint ? "Mint with basket tokens" : "Redeem for basket tokens"} <Icon name="right" size={16} />
    </button>}
    {tranche && <button className="link pf-alt" onClick={() => risk(token, mint ? undefined : row?.units)}>
      {paused ? "Check pool backing" : mint ? `Mint with ${weUSD}` : `Redeem for ${weUSD}`} <Icon name="right" size={16} />
    </button>}
    {tranche && !mint && !paused && pool && row && <ReturnToBasket
      context={context} token={token} shares={row.units} pool={pool} ledger={ledger} />}
  </>;
}

export function Portfolio({ context, trade, risk, activity, claim, accounts, selectVault, explore, exploring, closeExplore, modalOpen }: Navigation & {
  context: TradeContext; activity: () => void; claim: (asset: SymbolName) => void;
  accounts?: PortfolioAccounts; selectVault: (id: VaultId) => void;
  explore: (id: VaultId) => void; exploring: boolean; closeExplore: () => void; modalOpen: boolean;
}) {
  const { config: cfg, wallet, balances, vault, busy, loadError } = context;
  const { eUSD } = cfg.tokens;
  const hasZapper = !!cfg.zapper;
  const [target, choose] = useState<ZapTarget>("eUSD");
  const [picked, pick] = useState<ZapTarget>();
  const [editor, edit] = useState<Editor>();
  const [sheet, show] = useState<Sheet>();
  const [detail, setDetail] = useState(false);
  const [days, choosePeriod] = useState<PerformanceRange>(7);
  const [selectionVault, setSelectionVault] = useState(cfg.id);
  const root = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const returning = useRef(false);
  const portfolio = wallet && accounts ? combinedPortfolio(accounts, wallet.address) : undefined;
  const groups = portfolio?.groups ?? [];
  const active = groups.find(group => group.config.id === cfg.id);
  const state = active?.risk;
  const rows = active?.rows ?? [];
  const total = portfolio?.total;
  const worth = portfolio && total !== undefined ? positionValue(portfolio.positions, total) : "—";
  const current = rows.find(row => row.token === picked) ?? rows.find(row => !isSmall(row)) ?? rows[0];
  const selected = editor && "token" in editor ? editor.token : current?.token;
  const editingRow = rows.find(row => row.token === selected);
  const overview = !!portfolio && (!!portfolio.positions.length || total === undefined);
  const standalone = !overview && !!editor;
  const close = () => show(undefined);

  // On phones a detail view replaces the overview. If a refresh loses the
  // position, return to the balances and the retry action.
  if (detail && !current && !editor) setDetail(false);

  // Start on a held position even when the last vault visited was empty.
  const firstHeld = groups.find(group => group.rows.length)?.config.id;
  useEffect(() => {
    if (!busy && !current && firstHeld && !editor && !sheet && !modalOpen) selectVault(firstHeld);
  }, [firstHeld, current, busy, editor, sheet, modalOpen, selectVault]);

  function resetSelection(id: VaultId) {
    setSelectionVault(id);
    edit(undefined);
    pick(undefined);
    setDetail(false);
    choose("eUSD");
  }

  // History navigation or a failed read can change the active vault from
  // outside this page. Never carry an open draft over to another contract.
  if (selectionVault !== cfg.id) {
    resetSelection(cfg.id);
    close();
  }

  function switchTo(id: VaultId) {
    if (cfg.id === id || busy) return;
    resetSelection(id);
    selectVault(id);
  }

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

  function select(id: VaultId, token: ZapTarget) {
    if (busy) return;
    switchTo(id);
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
    if (!overview || window.matchMedia("(max-width: 860px)").matches) window.scrollTo(0, 0);
    focus(".pf-editor h2");
  }

  const guided: TradeContext = { ...context,
    review: (action, label, after) => {
      const next = action.method === "mint_basket_pack" ? {
        label: "Preview a mint", go: () => begin({ kind: "basketMint" }),
      } : action.method === "mint_shares" ? {
        label: "Wrap " + eUSD, go: () => begin({ kind: "Wrap", token: "eUSD", minted: action.amount }),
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
  const funds = <WalletFunds context={context} groups={groups}
    claim={(id, symbol) => { switchTo(id); claim(symbol); }}
    basket={id => { switchTo(id); show("basket"); }}
    mint={overview ? () => balances?.usdc ? show("choose") : request() : undefined} />;
  const mintVaults = <VaultChoices select={switchTo} disabled={busy}
    available={groups.filter(group => group.balances).map(group => group.config.id)} />;
  // Keep the selected number of packs while a new connection reads the wallet.
  const waiting = !!wallet && !portfolio && editor?.kind !== "starter";
  return <div ref={root} className="pf-root" onClickCapture={event => {
    // WebKit does not focus a clicked button. Remember the actual trigger so
    // going back also restores keyboard focus and scroll position there.
    const button = (event.target as Element).closest<HTMLButtonElement>(".pf-entry, .pf-funds, .pf-welcome-actions button");
    if (button) opener.current = button;
  }}>
    {waiting ? <section className="pf-wait">
      <h1>Your portfolio</h1>
      {loadError ? <p>Refresh to view this wallet’s balances.</p> :
        <p role="status">Reading your positions…</p>}
    </section> : !overview && !editor ?
      <Welcome context={context} target={target} choose={choose} explore={explore} selectVault={switchTo}
        start={() => balances?.usdc ? begin({ kind: "Mint", token: target }) : hasZapper ? request() : begin({ kind: "starter" })}>
        {funds}
      </Welcome> :
      <div className="pf-workspace" data-detail={!!(detail || editor)} data-standalone={standalone}>
        {overview && <div className="pf-overview" style={{ "--characters": Math.max(worth.length,
          ...groups.map(group => group.total === undefined ? 0 : positionValue(group.rows, group.total).length)) } as CSSProperties}>
          <div className="pf-money pf-combined optical-cover">
            <PortfolioArt />
            <div className="line"><h1 tabIndex={-1}>Your portfolio</h1><span className="compact-network">Testnet</span></div>
            <div className="pf-total" aria-live="polite">{worth}</div>
            <div className="pf-money-actions">
              <button className="pf-what" aria-haspopup="dialog" onClick={() => show("total")}>Value of your positions <Icon name="info" size={16} /></button>
              <button className="link pf-activity" aria-haspopup="dialog" onClick={activity}><Icon name="history" />Activity</button>
            </div>
          </div>
          {total === undefined && <p className="field-error" role="alert">
            {groups.some(group => group.mismatch) ? "Prices changed while your balances loaded." : "Some positions are unavailable."}
            {" "}Refresh to see your full total.
            {" "}<button className="link" onClick={context.refresh} disabled={context.refreshing || busy}>Refresh balances</button>
          </p>}
          <div className="line pf-performance-head">
            <h2>By vault</h2>
            {firstHeld && <PerformancePeriod days={days} choose={choosePeriod} />}
          </div>
          <div className="pf-allocation-list">
            {groups.map(group => <VaultProvider key={group.config.id} value={group.config}>
              <div data-vault={group.config.id}>
                <span>{group.config.name}</span>
                <strong>{group.total !== undefined ? positionValue(group.rows, group.total) : "—"}</strong>
                {group.total === undefined ? <p className="pf-check">{group.mismatch ? "Waiting for matching prices." :
                  !group.balances ? "Vault balances unavailable." :
                    "Couldn’t load " + group.config.tokens.sUSD + " and " + group.config.tokens.xBASKET + "."}</p> :
                  group.rows.length === 0 ? <div className="pf-no-position">
                    <p>No positions yet</p>
                    <button className="link" disabled={busy} onClick={() => {
                      switchTo(group.config.id);
                      show("choose");
                    }}>Mint <Icon name="arrow" size={16} /></button>
                  </div> :
                  group.vault && group.balances && group.risk && <PortfolioPerformance
                    vault={group.vault} balances={group.balances} risk={group.risk} total={group.total}
                    days={days} choose={choosePeriod} />}
              </div>
            </VaultProvider>)}
          </div>
          {funds}
          {groups.filter(group => group.rows.length).map(group => <VaultProvider key={group.config.id} value={group.config}>
            <PositionList rows={group.rows} firstPosition={portfolio?.positions.length === 1}
              active={cfg.id === group.config.id ? selected : undefined}
              disabled={busy} select={token => select(group.config.id, token)}
              clearSelection={() => { pick(undefined); edit(undefined); setDetail(false); }} />
          </VaultProvider>)}
        </div>}
        {(editor || current) && <div className="pf-inspector" data-nested={!!editor && detail && !!current}>
          <h1 className="sr-only pf-detail-heading">Manage portfolio</h1>
          <div className="pf-back">
            <button className="link" onClick={home}><Icon name="arrow" /> Back to portfolio</button>
            <span>{cfg.name}</span>
          </div>
          <Ticket title="Manage portfolio" className={editor ? "pf-editor" : "pf-detail"}>
            {editor ? <div key={cfg.id + editor.kind + ("token" in editor ? editor.token : "")}>
              {!standalone && <button className="link pf-previous" onClick={back}>
                <Icon name="arrow" size={17} /> {detail && current ? "Back to " + tokenLabel(cfg, current.token) : "Back to portfolio"}
              </button>}
              {editor.kind === "starter" ? <StarterBasket context={guided} /> :
                editor.kind === "basketMint" ? <>
                  <h2 tabIndex={-1}>Mint {eUSD}</h2>
                  <MintPreview context={guided} total={active?.total === undefined || !balances ? undefined :
                    active.total + basketValue(balances.collateral, vault.basket) + basketValue(balances.claims, vault.basket)}
                    faucet={() => begin({ kind: "starter" })} />
                </> : "token" in editor && <PortfolioOrder editor={editor} context={guided} row={editingRow}
                  pool={state?.value} ledger={state?.ledger} trade={trade} risk={risk} request={request} />}
            </div> : current && <PositionSummary key={cfg.id + current.token} row={current} total={total}
              pool={state?.value} compare={() => risk()} checkPool={() => risk(current.token === "sUSD" ? "sUSD" : "xBASKET", current.units)}
              act={kind => kind === "Mint" && !balances?.usdc ? request() : begin({ kind, token: current.token }, true)} />}
          </Ticket>
        </div>}
      </div>}
    {exploring && <ExploreVault close={closeExplore} starter={() => { closeExplore(); begin({ kind: "starter" }); }}
      map={() => { closeExplore(); show("map"); }} />}
    {sheet === "map" && <TokenMap balances={balances} positions={state?.account} compare={() => risk()} close={close} />}
    {sheet === "choose" && <MintChoices cash={balances?.usdc ?? 0n} close={close} choose={token => begin({ kind: "Mint", token })}>
      {mintVaults}
    </MintChoices>}
    {sheet === "basket" && <Panel title="Basket tokens" close={close}>
      {mintVaults}
      <BasketInventory key={cfg.id} context={context} select={kind => begin({ kind })} />
    </Panel>}
    {sheet === "total" && <Panel title="Value of your positions" close={close}>
      <p className="intro">This is the combined value of your positions across all vaults at their last accepted prices.</p>
      <p>USDC, basket tokens in your wallet and unclaimed redemptions are separate. Wrapped balances count only once.</p>
      <p className="help">Totals use full balances before rounding. The amount you receive when redeeming can differ from this value.</p>
      <button className="link more-link" onClick={() => show("map")}>How the tokens connect <Icon name="right" size={16} /></button>
    </Panel>}
  </div>;
}

"use client";

import { useEffect, useState } from "react";
import { legacy, priceActions, symbols, type SymbolName, type Protocol, type Receipt, type TradeContext } from "@/lib/model";
import { shortId } from "@/lib/units";
import { WalletPanel } from "./wallet";
import { Activity, ReceiptNotice, ReceiptPanel } from "./receipts";
import { Review, currentOrder, type Order } from "./orders";
import { Trade, type TradeTarget } from "./trade";
import { ReserveNotice, AssetDetails, VaultDetails, About } from "./reserve";
import { Portfolio } from "./portfolio";
import { Simulator } from "./simulator";
import { Icon, Ticket } from "./ui";
import { useElastic } from "./use-elastic";

import { MotionConfig } from "motion/react";
import { ReadingTestnet } from "./opening";
import { Header, Footer, screens } from "@/velorum/shell";
import { Summary, AssetList } from "@/velorum/reserve";
import { Risk, type RiskTarget } from "./risk";

type View = keyof typeof screens;
const views = Object.keys(screens) as View[];
type Modal = SymbolName | "wallet" | "starter" | "activity" | "vault" | "about" | "review" | "receipt" | null;

export function Dashboard({ initial }: { initial: Protocol | null }) {
  const app = useElastic(initial);
  const { vault, wallet, balances, connection, submit, busy, receipt, loadError } = app;
  const [view, setView] = useState<View>("Overview");
  const [mode, setMode] = useState<TradeTarget>("Mint");
  const [modal, setModal] = useState<Modal>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [order, setOrder] = useState<Order>();
  const [continuation, setContinuation] = useState<Order["next"]>();
  const [previous, setPrevious] = useState<Receipt>();
  const [asset, setAsset] = useState(-1);
  const [shared, setShared] = useState(false);
  const [tranche, setTranche] = useState<RiskTarget>({});
  const [prefill, setPrefill] = useState<{ mode: TradeTarget; amount: bigint }>();
  // Guided amounts and callbacks belong to the wallet that opened them.
  useEffect(() => {
    if (!app.session) return;
    setPrefill(undefined);
    setTranche({});
    setOrder(undefined);
    setPrevious(undefined);
    setContinuation(undefined);
  }, [app.session]);

  const details = () => setModal("vault");
  const connect = () => { app.clearConnectError(); setModal("wallet"); };
  const close = () => {
    if (modal === "receipt" && !previous && receipt && ["Confirmed", "Failed", "Unresolved", "Canceled"].includes(receipt.phase)) {
      app.dismiss();
      setContinuation(undefined);
    }
    setModal(null);
  };
  const claims = balances?.claims.some(n => n > 0n);
  const lastShock = app.activity.find(record => record.phase === "Confirmed" &&
    (record.method === "sync_rebase" || priceActions.includes(record.method)));

  const pageTitle = shared && view === "Simulator" ? "Shared Testnet simulator" : screens[view];
  useEffect(() => {
    document.title = pageTitle + (legacy ? " · Legacy vault" : "") + " · Velorum · Stellar Testnet";
  }, [pageTitle]);

  useEffect(() => {
    function onHash(event?: HashChangeEvent) {
      const target = window.location.hash;
      const sharedSimulator = target === "#simulator/shared";
      setShared(sharedSimulator);
      setView(sharedSimulator ? "Simulator" : views.find(item => "#" + item.toLowerCase() === target) || "Overview");
      setSelected(null);
      setContinuation(undefined);
      setModal(null);
      if (event && !document.activeElement?.closest("header, .simulator .modes")) {
        document.getElementById("main")?.focus({ preventScroll: true });
      }
      window.scrollTo(0, 0);
    }
    onHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  function go(next: View, sharedSimulator = false) {
    setSelected(null);
    close();
    if (next === view) window.scrollTo(0, 0);
    if (next !== "Overview") setPrefill(undefined);
    window.location.hash = sharedSimulator ? "simulator/shared" : next.toLowerCase();
  }

  function trade(next: TradeTarget, amount?: bigint) {
    setMode(next);
    setPrefill(amount ? { mode: next, amount } : undefined);
    go("Overview");
  }

  function simulate(index = -1) {
    setAsset(index);
    go("Simulator");
  }

  function risk(token?: RiskTarget["token"], redeemShares?: bigint) {
    setTranche({ token, redeemShares });
    go("Risk");
  }

  // Resume only the basket request opened from the Vault. A normal connection,
  // navigating away or closing the dialog never starts a review.
  useEffect(() => {
    if (modal !== "starter" || !wallet || !vault || !balances || loadError || busy) return;
    setOrder({ action: { method: "mint_basket_pack", multiplier: 1 }, label: "Get starter basket", wallet, vault, balances });
    setModal("review");
  }, [modal, wallet, vault, balances, loadError, busy]);

  const review: TradeContext["review"] = (action, label, after, next) => {
    if (!wallet) {
      app.clearConnectError();
      setModal(action.method === "mint_basket_pack" ? "starter" : "wallet");
      return;
    }
    if (busy || !vault || !balances || loadError) return;
    setOrder({ action, label, after, wallet, vault, balances, next });
    setModal("review");
  };
  const context: TradeContext | null = vault && {
    vault, wallet, balances, busy, loadError, review, connect, refresh: app.refresh, refreshing: app.refreshing,
  };

  async function confirm() {
    if (!context || !order || busy || !currentOrder(order, context)) return;
    setPrevious(undefined);
    setContinuation(order.next);
    setModal("receipt");
    if (await submit(order.action, order.label)) order.after?.();
    setOrder(undefined);
  }

  const item = previous ? (app.activity.find(r => r.hash && r.hash === previous.hash) ??
    (receipt?.time === previous.time ? receipt : previous)) : receipt;
  // Tranche redemptions and unwraps each return one exact amount.
  // Pre-fill only that output, leaving any previous holdings alone.
  const returned = receipt?.returned?.length === 1 ? BigInt(receipt.returned[0]) : undefined;
  const guided = view === "Risk" && receipt && ["mint_basket_pack", "mint_shares", "wrap_amount"].includes(receipt.method);
  const zapRisk = receipt?.method === "zap_in" && (receipt.token === "sUSD" || receipt.token === "xBASKET") ? receipt.token : undefined;
  const next = continuation ? { label: continuation.label, go: () => { close(); continuation.go(); } } :
    receipt?.claimsCreated?.length ? { label: "View claims", go: () => go("Portfolio") } :
    receipt?.method === "sync_rebase" ?
      receipt.outcome === "Applied" ? { label: "Go to Risk split", go: () => risk() } :
        { label: "Check price sync", go: () => go("Simulator", true) } :
    guided ? { label: "Continue in Risk split", go: close } :
    receipt?.method === "faucet_usdc" ? { label: "Go to zap", go: () => trade("Zap") } :
    zapRisk ? { label: "Go to Risk split", go: () => risk(zapRisk) } :
    receipt?.method === "mint_basket_pack" ? { label: "Go to mint", go: () => trade("Mint") } :
    receipt?.method === "mint_shares" ? { label: "Wrap eUSD", go: () => trade("Wrap",
      receipt.mintedShares ? BigInt(receipt.mintedShares) : undefined) } :
    receipt?.method === "wrap_amount" || receipt?.method === "wrap_shares" ? { label: "Explore risk split", go: () => risk() } :
    receipt?.method === "redeem_senior" || receipt?.method === "redeem_junior" ?
      { label: "Unwrap weUSD", go: () => trade("Unwrap", returned) } :
    receipt?.method === "unwrap" ? { label: "Redeem eUSD", go: () => trade("Redeem", returned) } :
    receipt && priceActions.includes(receipt.method) ?
      { label: "View sync preview", go: () => go("Simulator", true) } :
      view !== "Portfolio" ? { label: "View portfolio", go: () => go("Portfolio") } : undefined;

  function open(target: NonNullable<Modal> | "balances") {
    if (target === "balances") return wallet ? go("Portfolio") : connect();
    if (target === "wallet") return connect();
    if (target === "activity") setPrevious(undefined);
    setModal(target);
  }
  const selection = { selected, setSelected };
  return <MotionConfig reducedMotion="user">
    <Header view={view} go={(target: View) => {
      if (target === "Simulator") return simulate();
      if (target === "Risk") return risk();
      go(target);
    }} open={open} hasActivity={!!app.activity.length} pending={busy}
      walletLabel={wallet ? shortId(wallet.address) : connection ? "Connecting…" : "Connect wallet"} />
    <main key={app.session} className="shell" id="main" tabIndex={-1} aria-label={pageTitle}
      onFocus={({ target }) => {
        // A browser can leave a partially visible control at the edge when tabbing.
        if (!target.matches("button:focus-visible, a:focus-visible, summary:focus-visible, input:focus-visible")) return;
        const bounds = target.getBoundingClientRect();
        if (bounds.top < 6 || bounds.bottom > window.innerHeight - 6) {
          target.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      }}>
      {legacy && <div className="notice">
        <Icon name="basket" /><span>Legacy vault · Your five-token balances and history stay here.</span>
        {!busy && <a className="link" href="/#portfolio">All-Weather vault <Icon name="right" size={15} /></a>}
      </div>}
      {vault && loadError && <div className="notice warning" role="alert">
        <Icon name="caution" /><span>{loadError}</span>
        <button className="link" disabled={app.refreshing} onClick={app.refresh}>Retry</button>
      </div>}
      {vault && context ? <>
        {!(view === "Simulator" && shared && vault.status !== "Live" && !vault.mintPaused) &&
          <ReserveNotice vault={vault} details={details} risk={view === "Risk"} />}
        {claims && view !== "Portfolio" && <div className="notice warning">
          <Icon name="basket" /><span>You have unclaimed collateral from a redemption.</span>
          <a className="link" href="#portfolio">View claims <Icon name="right" size={15} /></a>
        </div>}
        {view === "Overview" && <div className="spread">
          <Summary vault={vault} connected={!!wallet} balances={balances} open={open} />
          <Ticket title="Transact">
            <Trade key={prefill && prefill.mode + prefill.amount} context={context} mode={mode} setMode={setMode}
              initialAmount={wallet && mode === prefill?.mode ? prefill.amount : undefined} {...selection} />
          </Ticket>
          <AssetList vault={vault} open={open} {...selection} />
        </div>}
        {view === "Portfolio" && <Portfolio context={context} trade={trade} risk={risk} activity={() => open("activity")} />}
        {view === "Simulator" && <Simulator context={context} last={lastShock} details={details}
          initialAsset={asset} shared={shared} changeMode={next => go("Simulator", next)} />}
        {view === "Risk" && <Risk key={String(tranche.token) + tranche.redeemShares} context={context}
          initial={tranche} portfolio={() => go("Portfolio")} />}
      </> : loadError ? <section className="load-failure" role="alert">
        <h1>Testnet data unavailable</h1>
        <p>We couldn’t read the vault. Check your connection and try again.</p>
        <button className="primary" disabled={app.refreshing} onClick={app.refresh}>
          <Icon name="sync" className={app.refreshing ? "spinning" : ""} />
          {app.refreshing ? "Reading Stellar Testnet…" : "Retry"}
        </button>
      </section> : <ReadingTestnet />}
    </main>
    <Footer refreshing={app.refreshing} stale={!!loadError} ledger={vault?.ledger} refresh={app.refresh} disabled={app.refreshing || busy} />
    {vault && modal && symbols.map(symbol => modal === symbol &&
      <AssetDetails key={symbol} symbol={symbol} vault={vault} close={close} simulate={simulate} />)}
    {(modal === "wallet" || modal === "starter") && <WalletPanel app={app} starter={modal === "starter"}
      portfolio={() => go("Portfolio")} close={() => setModal(m => m === modal ? null : m)} />}
    {modal === "activity" && <Activity app={app} close={close} showWallet={connect} returnTo={previous} show={record => {
      setPrevious(record); setModal("receipt");
    }} />}
    {modal === "vault" && vault && <VaultDetails vault={vault} close={close} />}
    {modal === "about" && vault && <About vault={vault} close={close} simulate={simulate} />}
    {modal === "review" && context && order && <Review order={order} context={context} confirm={confirm} close={close} />}
    {modal === "receipt" && item && <ReceiptPanel item={item} app={app} close={close}
      next={previous ? undefined : next} back={previous ? () => setModal("activity") : undefined} />}
    {receipt && !modal && <ReceiptNotice item={receipt}
      show={() => { setPrevious(undefined); setModal("receipt"); }} close={app.dismiss} />}
  </MotionConfig>;
}

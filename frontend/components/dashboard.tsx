"use client";

import { useEffect, useState } from "react";
import type { Protocol, TradeContext } from "@/lib/model";
import { shortId } from "@/lib/units";
import { Activity, ReceiptBody, WalletPanel } from "./wallet";
import { Trade, type TradeMode } from "./trade";
import { ReserveHeader, ReserveBasket, VaultDetails } from "./reserve";
import { Portfolio } from "./portfolio";
import { Simulator } from "./simulator";
import { Icon, Mark } from "./ui";
import { useElastic } from "./use-elastic";

const views = ["Overview", "Portfolio", "Simulator"] as const;
type View = (typeof views)[number];
type Modal = "wallet" | "activity" | "vault" | null;

export function Dashboard({ initial }: { initial: Protocol | null }) {
  const app = useElastic(initial);
  const { vault, wallet, balances, connection, submit, busy, receipt, loadError } = app;
  const [view, setView] = useState<View>("Overview");
  const [mode, setMode] = useState<TradeMode>("Mint");
  const [modal, setModal] = useState<Modal>(null);
  const details = () => setModal("vault");
  const connect = () => { app.clearConnectError(); setModal("wallet"); };
  const close = () => setModal(null);
  const claims = balances?.claims.some(n => n > 0n);
  const lastShock = app.activity.find(record => record.phase === "Confirmed" &&
    ["fx_carry_tick", "equity_rally", "equity_crash", "demo_reset", "sync_rebase"].includes(record.method));

  useEffect(() => {
    function onHash() {
      setView(views.find(item => "#" + item.toLowerCase() === window.location.hash) || "Overview");
      setModal(null);
      window.scrollTo(0, 0);
    }
    onHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  function trade(next: TradeMode) {
    setMode(next);
    window.location.hash = "overview";
  }

  const context: TradeContext | null = vault && { vault, wallet, balances, busy, loadError, submit, connect };
  return <>
    <header className="app-header">
      <div className="shell topbar">
        <a href="#overview" className="wordmark" aria-label="Elastic home"><Mark />Elastic</a>
        <nav aria-label="Main navigation">
          {views.map(item => <a href={"#" + item.toLowerCase()} key={item}
            aria-current={view === item ? "page" : undefined}>{item}
            {item === "Portfolio" && claims && <i className="dot warning" aria-label="Outstanding claims" />}
          </a>)}
        </nav>
        <div className="toolbar">
          <span className="network"><Icon name="star" size={19} /><span><span>Stellar </span>Testnet</span></span>
          <button className="icon-button history-button" onClick={() => setModal("activity")}
            aria-label="Transaction activity" title="Transaction activity"><Icon name="history" size={21} /></button>
          <button className="primary wallet" onClick={connect}>
            <Icon name="wallet" size={18} />
            {wallet ? shortId(wallet.address) : connection ? "Connecting…" : "Connect wallet"}
            {wallet && <Icon name="down" size={14} />}
          </button>
        </div>
      </div>
    </header>
    <main className="shell">
      {loadError && <div className="notice warning" role="alert">
        <Icon name="caution" /><span>{loadError}</span>
        <button className="link" disabled={app.refreshing} onClick={app.refresh}>Retry</button>
      </div>}
      {vault && context ? <>
        <ReserveHeader vault={vault} details={details} />
        {claims && view !== "Portfolio" && <div className="notice warning">
          <Icon name="basket" /><span>You have unclaimed collateral from a redemption.</span>
          <a className="link" href="#portfolio">View claims <Icon name="right" size={15} /></a>
        </div>}
        {view === "Overview" && <div className="workspace overview">
          <ReserveBasket vault={vault} details={details} />
          <Trade context={context} mode={mode} setMode={setMode} />
        </div>}
        {view === "Portfolio" && <Portfolio context={context} trade={trade} />}
        {view === "Simulator" && <Simulator context={context} last={lastShock} details={details} />}
      </> : <div className="loading" role="status">
        <div className="reserve-header"><h1>Total reserve value</h1>
          <p>{loadError ? "Testnet data unavailable" : "Reading Stellar Testnet…"}</p>
        </div>
        {!loadError && <div className="workspace"><div className="card skeleton" /><div className="card skeleton" /></div>}
      </div>}
      <footer>
        <div className="ledger">
          <span className={"dot " + (loadError || !vault ? "warning" : "good")} />
          {vault ? "Ledger " + vault.ledger.toLocaleString("en-US") : "Stellar Testnet"}
          <button className="icon-button" onClick={app.refresh} disabled={app.refreshing || busy}
            aria-label="Refresh on-chain state" title="Refresh on-chain state">
            <Icon name="sync" size={15} className={app.refreshing ? "spinning" : ""} />
          </button>
        </div>
        <span>Stellar Testnet <span className="separator">·</span> Test tokens only</span>
      </footer>
    </main>
    {modal === "wallet" && <WalletPanel app={app} close={close} />}
    {modal === "activity" && <Activity app={app} close={close} />}
    {modal === "vault" && vault && <VaultDetails vault={vault} close={close} />}
    {receipt && <div className="toast" role="status" aria-live="polite">
      <ReceiptBody item={receipt} app={app} />
      <button className="icon-button" aria-label="Dismiss transaction" onClick={app.dismiss}><Icon name="close" size={18} /></button>
    </div>}
  </>;
}

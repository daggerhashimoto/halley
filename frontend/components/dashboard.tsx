"use client";

import { useEffect, useEffectEvent, useState } from "react";
import dynamic from "next/dynamic";
import { priceActions, type SymbolName, type Protocol, type Receipt, type TradeContext } from "@/lib/model";
import { getVault, vaults, type VaultId } from "@/lib/vaults";
import type { VaultTvls } from "@/lib/read";
import { shortId } from "@/lib/units";
import { riskMintToken } from "@/lib/risk";
import { WalletPanel } from "./wallet";
import { Activity, ReceiptNotice, ReceiptPanel } from "./receipts";
import { Review, currentOrder, type Order } from "./orders";
import { Trade, defaultRoutes, starterRequests, type TradeTarget } from "./trade";
import { ReserveNotice, AssetDetails, VaultDetails, About } from "./reserve";
import { Portfolio } from "./portfolio";
import { ClaimPanel, OutstandingClaims } from "./portfolio-funds";
import { Simulator } from "./simulator";
import { Icon, Panel, Ticket } from "./ui";
import { useElastic } from "./use-elastic";
import { VaultProvider } from "./vault-context";

import { MotionConfig } from "motion/react";
import { ReadingTestnet } from "./opening";
import { Header, Footer, screens } from "@/velorum/shell";
import { Summary, AssetList } from "@/velorum/reserve";
import { Risk, type RiskTarget } from "./risk";
import { RiskDirectory } from "./risk-directory";
import { VaultDirectory, VaultList, useVaultTvls } from "./vaults";

const Proofs = dynamic(() => import("./proofs"), {
  loading: () => <p className="proof-wait" role="status">Loading proofs…</p>,
});

type View = keyof typeof screens;
const views = Object.keys(screens) as View[];

// History can restore a public choice. Keep wallet-specific amounts and
// any unfinished order out of browser history.
function savedRiskChoice(id: VaultId): RiskTarget {
  const choice = window.history.state?.riskChoice;
  if (choice?.id !== id) return {};
  if (choice.action === "example") return { action: "example" };
  if ((choice.action === "mint" || choice.action === "redeem") &&
    (choice.token === "sUSD" || choice.token === "xBASKET")) {
    return { action: choice.action, token: choice.token };
  }
  return {};
}
type Modal = SymbolName | "wallet" | keyof typeof starterRequests | "activity" | "vault" | "about" | "review" | "receipt" | "claim" | "explore" | null;

export function Dashboard({ initial, initialVaultId, initialTvls }: {
  initial: Protocol | null; initialVaultId: VaultId | null; initialTvls?: VaultTvls;
}) {
  const [view, setView] = useState<View | "Vaults">(initialVaultId ? "Overview" : "Vaults");
  const browsing = view === "Vaults";
  const [tranche, setTranche] = useState<RiskTarget>();
  const comparing = view === "Risk" && !tranche;
  const [vaultId, setVaultId] = useState(getVault(initialVaultId).id);
  const vaultConfig = getVault(vaultId);
  const directory = useVaultTvls(browsing, initialTvls);
  const app = useElastic(initial, vaultConfig, comparing ? "RiskDirectory" : view);
  const { vault, wallet, balances, connection, submit, busy, receipt, loadError } = app;
  const [mode, setMode] = useState<TradeTarget>(defaultRoutes.Mint);
  const [modal, setModal] = useState<Modal>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [order, setOrder] = useState<Order>();
  const [continuation, setContinuation] = useState<Order["next"]>();
  const [previous, setPrevious] = useState<Receipt>();
  const [claimAsset, setClaimAsset] = useState<SymbolName>();
  const [asset, setAsset] = useState(-1);
  const [shared, setShared] = useState(false);
  const [library, setLibrary] = useState(false);
  const [prefill, setPrefill] = useState<{ mode: TradeTarget; amount: bigint }>();

  // Guided amounts and callbacks belong to the wallet that opened them.
  useEffect(() => {
    if (!app.session) return;
    setPrefill(undefined);
    setTranche(current => current && {});
    setOrder(undefined);
    setPrevious(undefined);
    setContinuation(undefined);
  }, [app.session]);

  function activateVault(nextId: VaultId) {
    if (busy || nextId === vaultId) return;
    const nextCfg = getVault(nextId);
    setVaultId(nextId);
    setSelected(null);
    setOrder(undefined);
    setPrevious(undefined);
    setContinuation(undefined);
    setPrefill(undefined);
    setTranche(current => current && {});
    setAsset(-1);
    setModal(null);
    if (!nextCfg.contracts.basketFaucet && (mode === "Mint" || mode === "Redeem")) {
      setMode(mode === "Mint" ? "MintUSDC" : "RedeemUSDC");
    }
  }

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

  const pageTitle = browsing ? "Vaults" : view === "Overview" ? "Vault" :
    shared && view === "Simulator" ? "Shared Testnet simulator" :
    library && view === "Proofs" ? "Theorem library" : screens[view];
  const globalView = browsing || comparing || view === "Portfolio";
  useEffect(() => {
    document.title = globalView ? pageTitle + " · Halley" : pageTitle + " · " + vaultConfig.name + " · Halley";
  }, [globalView, pageTitle, vaultConfig.name]);

  function readLocation(navigated = true, position?: RiskTarget) {
    const url = new URL(window.location.href);
    const target = url.hash;
    const id = url.searchParams.get("vault");
    const config = getVault(id);
    const sharedSimulator = target === "#simulator/shared";
    const proofLibrary = target === "#proofs/library";
    const riskPool = target === "#tranches/pool" || target === "#risk/pool";
    const tranchesRoute = target === "#tranches" || target === "#risk";
    const next = sharedSimulator ? "Simulator" : proofLibrary ? "Proofs" : (riskPool || tranchesRoute) ? "Risk" :
      views.find(item => "#" + item.toLowerCase() === target) ?? (id === config.id ? "Overview" : "Vaults");
    if (next !== "Vaults" && vaultId !== config.id) {
      if (busy) {
        // History navigation must not switch an in-flight order to a different vault.
        url.searchParams.set("vault", vaultId);
        window.history.replaceState(null, "", url);
      } else activateVault(config.id);
    }
    setTranche(riskPool ? position ?? savedRiskChoice(config.id) : undefined);
    setShared(sharedSimulator);
    setLibrary(proofLibrary);
    setView(next);
    setSelected(null);
    setContinuation(undefined);
    setModal(null);
    if (navigated && !document.activeElement?.closest("header, .simulator .modes")) {
      document.getElementById("main")?.focus({ preventScroll: true });
    }
    window.scrollTo(0, 0);
  }
  const onNavigation = useEffectEvent(() => readLocation());
  useEffect(() => {
    readLocation(false);
    window.addEventListener("hashchange", onNavigation);
    window.addEventListener("popstate", onNavigation);
    return () => {
      window.removeEventListener("hashchange", onNavigation);
      window.removeEventListener("popstate", onNavigation);
    };
  }, []);

  function go(next: View | "Vaults", sharedSimulator = false, id = vaultId, position?: RiskTarget) {
    const url = new URL(window.location.href);
    if (next === "Vaults") url.searchParams.delete("vault");
    else url.searchParams.set("vault", id);
    url.hash = next === "Vaults" || next === "Overview" ? "" : sharedSimulator ? "simulator/shared" :
      position ? "tranches/pool" : next === "Risk" ? "tranches" : next.toLowerCase();
    close();
    if (next !== "Overview") setPrefill(undefined);
    if (window.location.href !== url.href) {
      const state = position?.action ? { riskChoice: { id, action: position.action, token: position.token } } : null;
      window.history.pushState(state, "", url);
    }
    readLocation(true, position);
  }

  function selectVault(id: VaultId) {
    if (busy && id !== vaultId) return;
    if (browsing) return go("Overview", false, id);
    const url = new URL(window.location.href);
    url.searchParams.set("vault", id);
    window.history.replaceState(null, "", url);
    activateVault(id);
  }

  // A failed read for one vault must not hide the other positions.
  useEffect(() => {
    if (view !== "Portfolio" || !app.accounts || busy || modal || app.accounts[vaultId]?.balances && app.accounts[vaultId]?.vault) return;
    const available = vaults.find(({ id }) => app.accounts?.[id]?.vault && app.accounts[id]?.balances);
    if (available) selectVault(available.id);
  }, [app.accounts, view, vaultId, busy, modal]);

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
    go("Risk", false, vaultId, token ? { token, redeemShares } : undefined);
  }

  // Only a faucet request that is still open can resume after connecting.
  const starter = modal === "basket" || modal === "usdc" ? modal : undefined;
  useEffect(() => {
    if (!starter || !wallet || !vault || !balances || loadError || busy) return;
    setOrder({ ...starterRequests[starter], wallet, vault, balances });
    setModal("review");
  }, [starter, wallet, vault, balances, loadError, busy]);

  const review: TradeContext["review"] = (action, label, after, next) => {
    if (!wallet) {
      app.clearConnectError();
      setModal(action.method === "mint_basket_pack" ? "basket" : action.method === "faucet_usdc" ? "usdc" : "wallet");
      return;
    }
    if (busy || !vault || !balances || loadError) return;
    setOrder({ action, label, after, wallet, vault, balances, next });
    setModal("review");
  };
  const context: TradeContext | null = vault && {
    config: vaultConfig,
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
  const outstanding = item?.claimsCreated?.filter(asset => balances?.claims[vaultConfig.symbols.indexOf(asset)]);
  function claim(asset?: SymbolName) {
    setClaimAsset(asset);
    setModal("claim");
  }
  const returned = receipt?.returned?.length === 1 ? BigInt(receipt.returned[0]) : undefined;
  const guided = view === "Risk" && receipt && ["mint_basket_pack", "mint_shares", "wrap_amount", "wrap_shares"].includes(receipt.method);
  const { eUSD, weUSD } = vaultConfig.tokens;
  const next = continuation ? { label: continuation.label, go: () => { close(); continuation.go(); } } :
    receipt?.claimsCreated?.length ? { label: "View claims", go: () => go("Portfolio") } :
    receipt?.method === "sync_rebase" ?
      receipt.outcome === "Applied" ? { label: "Go to Tranches", go: () => risk() } :
        { label: "Check price sync", go: () => go("Simulator", true) } :
    guided ? { label: "Continue in Tranches", go: close } :
    receipt?.method === "faucet_usdc" ? { label: "Mint with USDC", go: () => trade("MintUSDC") } :
    receipt && riskMintToken(receipt) ? { label: "View my position", go: () => risk() } :
    receipt?.method === "mint_basket_pack" ? { label: "Go to mint", go: () => trade("Mint") } :
    receipt?.method === "mint_shares" ? { label: "Wrap " + eUSD, go: () => trade("Wrap",
      receipt.mintedShares ? BigInt(receipt.mintedShares) : undefined) } :
    receipt?.method === "wrap_amount" || receipt?.method === "wrap_shares" ? { label: "Explore tranches", go: () => risk() } :
    receipt?.method === "redeem_senior" || receipt?.method === "redeem_junior" ?
      { label: "Unwrap " + weUSD, go: () => trade("Unwrap", returned) } :
    receipt?.method === "unwrap" ? { label: "Redeem " + eUSD, go: () => trade("Redeem", returned) } :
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
  const poolGuide = view === "Risk" && (!vault || (!tranche?.token && !tranche?.action));
  const switcher = !globalView && <VaultList active={vaultConfig} disabled={busy} select={selectVault} details={details}
    back={view === "Overview" ? () => go("Vaults") : poolGuide ? () => risk() : undefined}
    backLabel={poolGuide ? "All positions" : undefined} />;
  return <VaultProvider value={vaultConfig}>
    <MotionConfig reducedMotion="user">
      <Header view={browsing ? "Overview" : view} go={(target: View) => {
        if (target === "Overview") return go("Vaults");
        if (target === "Simulator") return simulate();
        if (target === "Risk") return risk();
        go(target);
      }} open={open} hasActivity={!!app.activity.length} pending={busy}
        walletLabel={wallet ? shortId(wallet.address) : connection ? "Connecting…" : "Connect wallet"} />
      <main key={app.session} className="shell" id="main" tabIndex={-1} aria-label={pageTitle}
        onFocus={({ target }) => {
          if (!target.matches("button:focus-visible, a:focus-visible, summary:focus-visible, input:focus-visible")) return;
          const bounds = target.getBoundingClientRect();
          if (bounds.top < 6 || bounds.bottom > window.innerHeight - 6) {
            target.scrollIntoView({ block: "nearest", inline: "nearest" });
          }
        }}>
        {vault && loadError && view !== "Proofs" && !globalView && <div className="notice warning" role="alert">
          <Icon name="caution" /><span>{loadError}</span>
          <button className="link" disabled={app.refreshing} onClick={app.refresh}>Retry</button>
        </div>}
        {browsing ? <VaultDirectory totals={directory.totals} select={selectVault} lockedTo={busy ? vaultId : undefined} /> :
          comparing ? <RiskDirectory pools={app.riskPools} busy={busy} refreshing={app.refreshing} retry={app.refresh}
            open={(id, position) => go("Risk", false, id, position)} portfolio={() => go("Portfolio")}
            sync={id => go("Simulator", true, id)} /> :
          view === "Proofs" ? <Proofs library={library} /> : vault && context ? <>
          {switcher}
          {view !== "Portfolio" && !(view === "Simulator" && shared && vault.status !== "Live" && !vault.mintPaused) &&
            <ReserveNotice vault={vault} details={details} risk={view === "Risk"} />}
          {claims && view !== "Portfolio" && <div className="notice warning">
            <Icon name="basket" /><span>You have unclaimed collateral from a redemption.</span>
            <a className="link" href="#portfolio">View claims <Icon name="right" size={15} /></a>
          </div>}
          {view === "Overview" && <div className="spread">
            <Summary vault={vault} config={vaultConfig} connected={!!wallet} balances={balances} open={open} />
            <Ticket title="Transact">
              <Trade key={vaultId + "-" + (prefill ? prefill.mode + prefill.amount : "")} context={context} mode={mode} setMode={setMode}
                initialAmount={wallet && mode === prefill?.mode ? prefill.amount : undefined} {...selection} />
            </Ticket>
            <AssetList vault={vault} config={vaultConfig} open={open} {...selection} />
          </div>}
          {view === "Portfolio" && <Portfolio context={context} accounts={app.accounts} selectVault={selectVault}
            modalOpen={!!modal} exploring={modal === "explore"} explore={id => { selectVault(id); setModal("explore"); }} closeExplore={close}
            trade={trade} risk={risk} claim={claim} activity={() => open("activity")} />}
          {view === "Simulator" && <Simulator key={vaultId} context={context} last={lastShock} details={details}
            initialAsset={asset} shared={shared} changeMode={next => go("Simulator", next)} />}
          {view === "Risk" && tranche && <Risk key={vaultId} context={context}
            initial={tranche} back={() => risk()} portfolio={() => go("Portfolio")} />}
        </> : loadError ? <section className="load-failure" role="alert">
          {switcher}
          <h1>Testnet data unavailable</h1>
          <p>{view === "Portfolio" ? "We couldn’t load your portfolio." : "We couldn’t read the " + vaultConfig.name + " vault."} Check your connection and try again.</p>
          <button className="primary" disabled={app.refreshing} onClick={app.refresh}>
            <Icon name="sync" className={app.refreshing ? "spinning" : ""} />
            {app.refreshing ? "Reading Stellar Testnet…" : "Retry"}
          </button>
        </section> : <>
          {switcher}
          {view === "Portfolio" ? <section className="pf-wait">
            <h1>Your portfolio</h1><p role="status">Reading Stellar Testnet…</p>
          </section> : <ReadingTestnet />}
        </>}
      </main>
      {browsing ?
        <Footer refreshing={directory.refreshing} stale={false} ledger={undefined} refresh={directory.refresh} disabled={directory.refreshing} /> :
        <Footer refreshing={app.refreshing} stale={!!loadError} ledger={globalView ? undefined : vault?.ledger} refresh={app.refresh} disabled={app.refreshing || busy} />}
      {vault && modal && vaultConfig.symbols.map(symbol => modal === symbol &&
        <AssetDetails key={symbol} symbol={symbol} vault={vault} close={close} simulate={simulate} />)}
      {(modal === "wallet" || starter) && <WalletPanel app={app} starter={starter}
        portfolio={() => go("Portfolio")} close={() => setModal(m => m === modal ? null : m)} />}
      {modal === "activity" && <Activity app={app} close={close} showWallet={connect} returnTo={previous}
        select={globalView ? id => {
          if (browsing) activateVault(id);
          else selectVault(id);
          setModal("activity");
        } : undefined} show={record => {
        setPrevious(record); setModal("receipt");
      }} />}
      {modal === "vault" && vault && <VaultDetails vault={vault} close={close} />}
      {modal === "about" && vault && <About vault={vault} close={close} simulate={simulate} />}
      {modal === "review" && context && order && <Review order={order} context={context} confirm={confirm} close={close} />}
      {modal === "claim" && context && claimAsset && <ClaimPanel key={"claim-" + app.session} context={context} asset={claimAsset} close={close} />}
      {modal === "claim" && context && !claimAsset && <Panel title="Review claims" close={close}
        back={item ? { label: "Receipt", go: () => setModal("receipt") } : undefined}>
        {outstanding?.length ? <>
          <p className="intro">Choose a token to claim. Each transfer needs its own approval.</p>
          <OutstandingClaims context={context} claim={claim} only={outstanding} />
        </> : <p>{balances ? "There are no outstanding claims for these tokens." : "Refresh your balances to check these claims."}</p>}
      </Panel>}
      {modal === "receipt" && item && <ReceiptPanel item={item} app={app} close={close}
        next={outstanding?.length ? { label: outstanding.length === 1 ? "Review claim" : "Review claims",
          go: () => claim(outstanding.length === 1 ? outstanding[0] : undefined) } :
          previous || (item.claimsCreated?.length && balances) ? undefined : next}
        back={previous ? () => setModal("activity") : undefined} />}
      {receipt && !modal && <ReceiptNotice item={receipt}
        show={() => { setPrevious(undefined); setModal("receipt"); }} close={app.dismiss} />}
    </MotionConfig>
  </VaultProvider>;
}

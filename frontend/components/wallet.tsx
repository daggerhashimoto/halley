import { useEffect, useState } from "react";
import { quantity as fmt, SHARES } from "@/lib/units";
import { useVault } from "./vault-context";
import { Details, ExplorerLink, Icon, Panel, Primary } from "./ui";
import type { Elastic } from "./use-elastic";

type WalletProps = { app: Elastic; close: () => void; portfolio: () => void; starter?: "basket" | "usdc" };

export function WalletPanel({ app, close, portfolio, starter }: WalletProps) {
  const cfg = useVault();
  const { eUSD, weUSD } = cfg.tokens;
  const { connection, connectNotice, connect, wallet, balances } = app;
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2400);
    return () => clearTimeout(timer);
  }, [copied]);
  if (starter && wallet) return <Panel title={starter === "usdc" ? "USDC request" : "Starter basket"} close={close}>
    {app.loadError ? <>
      <p role="alert" className="field-error">{app.loadError}</p>
      <button className="secondary large" disabled={app.refreshing} onClick={app.refresh}>Retry</button>
    </> : <p role="status" className="connecting"><span className="spinner" />Checking your balances…</p>}
  </Panel>;
  if (wallet) return <Panel title={wallet.kind === "demo" ? "Browser wallet" : "Varial wallet"} close={close}>
    <p className="address-text">{wallet.address}</p>
    <div className="address-actions">
      <button className="link" aria-live="polite" onClick={async () => {
        try { await navigator.clipboard.writeText(wallet.address); setCopied(true); setCopyError(false); }
        catch { setCopied(false); setCopyError(true); }
      }}><Icon name={copied ? "check" : "copy"} size={16} />{copied ? "Copied" : "Copy address"}</button>
      <ExplorerLink id={wallet.address} type="account">Stellar Expert</ExplorerLink>
    </div>
    {copyError && <p className="help" role="status">Select the address above to copy it manually.</p>}
    {balances && <Details rows={[
      [`${eUSD} balance`, fmt(balances.eusd)],
      [`${eUSD} shares`, fmt(balances.shares, SHARES)],
      [`${weUSD} balance`, fmt(balances.wrapped, SHARES)],
      [`Value of ${weUSD} in ${eUSD}`, fmt(balances.underlying)],
    ]} />}
    <button className="link more-link" onClick={portfolio}>View all holdings in Portfolio <Icon name="right" /></button>
    {wallet.kind === "demo" && <p className="help">Your key stays in this browser after you disconnect. Clearing site data deletes it. Use this wallet only on Stellar Testnet. Never send real funds.</p>}
    <button className="secondary large" disabled={app.busy} onClick={async () => { await app.disconnect(); close(); }}>
      <Icon name="logout" />Disconnect
    </button>
  </Panel>;

  const status = <>
    {connection && <p role="status" className="connecting"><span className="spinner" />{connection}</p>}
    {connectNotice && <p className={connectNotice.canceled ? "help" : "field-error"}
      role={connectNotice.canceled ? "status" : "alert"}>{connectNotice.text}</p>}
  </>;
  if (app.unfunded) return <Panel title="Activate on Testnet" close={close}>
    <p>Your wallet needs XLM for network fees. Friendbot can fund this address on Stellar Testnet.</p>
    <p className="address-text">{app.unfunded}</p>
    <p className="help">This shares your public address with Friendbot. Open Varial after funding to refresh its balance before you sign.</p>
    {status}
    <Primary disabled={!!connection} onClick={async () => {
      if (await connect("freighter", app.unfunded) && !starter) close();
    }}>Get XLM and connect <Icon name="right" /></Primary>
    <button className="secondary large" disabled={!!connection} onClick={app.clearConnectError}>Choose another wallet</button>
  </Panel>;

  return <Panel title="Connect wallet" close={close}>
    <p className="help intro">{starter === "usdc" ? "Connect to review your request for 1,000 USDC on Stellar Testnet." :
      starter === "basket" ? "Connect to review your starter basket. You’ll see each token and amount before you sign." :
      "Choose a wallet to use on Stellar Testnet."}</p>
    <div className="wallet-options">
      <button disabled={!!connection} onClick={async () => { if (await connect("demo") && !starter) close(); }}>
        <span className="option-icon"><Icon name="wallet" size={23} /></span>
        <span>Browser wallet<small>Start here without an extension. Includes XLM for fees.</small></span>
        <Icon name="right" />
      </button>
      <button disabled={!!connection} onClick={async () => { if (await connect("freighter") && !starter) close(); }}>
        <span className="option-icon freighter"><Icon name="star" size={23} /></span>
        <span>Varial (Freighter)<small>Connect with your wallet extension.</small></span>
        <Icon name="right" />
      </button>
    </div>
    {status}
    <p className="help">The browser wallet stores its key on this device. Anyone with access to this browser can use it. Never send real funds.</p>
  </Panel>;
}

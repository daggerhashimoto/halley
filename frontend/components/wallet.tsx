import { useEffect, useState } from "react";
import { formatUnits as fmt, SHARES } from "@/lib/units";
import { Details, ExplorerLink, Icon, Panel, Primary } from "./ui";
import type { Elastic } from "./use-elastic";

type WalletProps = { app: Elastic; close: () => void; portfolio: () => void; starter: boolean };

export function WalletPanel({ app, close, portfolio, starter }: WalletProps) {
  const { connection, connectNotice, connect, wallet, balances } = app;
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2400);
    return () => clearTimeout(timer);
  }, [copied]);
  if (starter && wallet) return <Panel title="Starter basket" close={close}>
    {app.loadError ? <>
      <p role="alert" className="field-error">{app.loadError}</p>
      <button className="secondary large" disabled={app.refreshing} onClick={app.refresh}>Retry</button>
    </> : <p role="status" className="connecting"><span className="spinner" />Checking your balances…</p>}
  </Panel>;
  if (wallet) return <Panel title={wallet.kind === "demo" ? "Testnet demo wallet" : "Varial wallet"} close={close}>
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
      ["eUSD balance", fmt(balances.eusd)],
      ["eUSD shares", fmt(balances.shares, SHARES)],
      ["weUSD balance", fmt(balances.wrapped, SHARES)],
      ["Value of weUSD in eUSD", fmt(balances.underlying)],
    ]} />}
    <button className="link more-link" onClick={portfolio}>View all holdings in Portfolio <Icon name="right" /></button>
    {wallet.kind === "demo" && <p className="help">This Testnet key stays in this browser after disconnecting. Clearing site data deletes it. Only use it for test tokens.</p>}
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
    <p>Your wallet needs test XLM to get started. Friendbot can send it for free to this address.</p>
    <p className="address-text">{app.unfunded}</p>
    <p className="help">This shares your public address with Friendbot. Open Varial after funding to refresh its balance before you sign.</p>
    {status}
    <Primary disabled={!!connection} onClick={async () => {
      if (await connect("freighter", app.unfunded) && !starter) close();
    }}>Get test XLM and connect <Icon name="right" /></Primary>
    <button className="secondary large" disabled={!!connection} onClick={app.clearConnectError}>Choose another wallet</button>
  </Panel>;

  return <Panel title="Connect wallet" close={close}>
    <p className="help intro">{starter ? "Connect to review your free starter basket. You’ll confirm the five test tokens before signing." :
      "New to Velorum? Start with a demo wallet, then get a free basket of five test tokens to mint eUSD."}</p>
    <div className="wallet-options">
      <button disabled={!!connection} onClick={async () => { if (await connect("demo") && !starter) close(); }}>
        <span className="option-icon"><Icon name="wallet" size={23} /></span>
        <span>Testnet demo wallet<small>Includes test XLM for fees. No extension needed.</small></span>
        <Icon name="right" />
      </button>
      <button disabled={!!connection} onClick={async () => { if (await connect("freighter") && !starter) close(); }}>
        <span className="option-icon freighter"><Icon name="star" size={23} /></span>
        <span>Varial (Freighter)<small>Use your browser extension on Stellar Testnet.</small></span>
        <Icon name="right" />
      </button>
    </div>
    {status}
    <p className="help">The demo key is stored in this browser and signs here. Anyone with access to this browser can use it. Never send real funds.</p>
  </Panel>;
}

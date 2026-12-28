import { useState } from "react";
import type { Receipt } from "@/lib/model";
import { formatUnits as fmt, SHARES } from "@/lib/units";
import { Details, ExplorerLink, Icon, Panel } from "./ui";
import type { Elastic } from "./use-elastic";

type WalletProps = { app: Elastic; close: () => void };

export function WalletPanel({ app, close }: WalletProps) {
  const { connection, connectError, connect, wallet, balances } = app;
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  if (wallet) return <Panel title={wallet.kind === "demo" ? "Testnet demo wallet" : "Freighter"} close={close}>
    <p className="address-text">{wallet.address}</p>
    <div className="address-actions">
      <button className="link" onClick={async () => {
        try { await navigator.clipboard.writeText(wallet.address); setCopied(true); }
        catch { setCopyError(true); }
      }}><Icon name={copied ? "check" : "copy"} size={16} />{copied ? "Copied" : "Copy address"}</button>
      <ExplorerLink id={wallet.address} type="account">Stellar Expert</ExplorerLink>
    </div>
    {copyError && <p className="help">Select the address above to copy it manually.</p>}
    {balances && <Details rows={[
      ["eUSD balance", fmt(balances.eusd)],
      ["Internal shares", fmt(balances.shares, SHARES)],
      ["weUSD balance", fmt(balances.wrapped, SHARES)],
      ["Underlying eUSD", fmt(balances.underlying)],
    ]} />}
    {wallet.kind === "demo" && <p className="help">This Testnet key stays in this browser after disconnecting. Clearing site data deletes it. Only use it for test tokens.</p>}
    <button className="secondary large" disabled={app.busy} onClick={async () => { await app.disconnect(); close(); }}>
      <Icon name="logout" />Disconnect
    </button>
  </Panel>;

  return <Panel title="Connect wallet" close={close}>
    <p className="help intro">Use Stellar Testnet to try Elastic with test tokens.</p>
    <div className="wallet-options">
      <button disabled={!!connection} onClick={async () => { if (await connect("demo")) close(); }}>
        <span className="option-icon"><Icon name="wallet" size={23} /></span>
        <span>Testnet demo wallet<small>Funded by Friendbot. No extension needed.</small></span>
        <Icon name="right" />
      </button>
      <button disabled={!!connection} onClick={async () => { if (await connect("freighter")) close(); }}>
        <span className="option-icon freighter"><Icon name="star" size={23} /></span>
        <span>Freighter<small>Connect your browser extension on Testnet.</small></span>
        <Icon name="right" />
      </button>
    </div>
    {connection && <p role="status" className="connecting"><span className="spinner" />{connection}</p>}
    {connectError && <p className="field-error" role="alert">{connectError}</p>}
    <p className="help">The demo key is stored in this browser and signs here. Anyone with access to this browser can use it. Never send real funds.</p>
  </Panel>;
}

const phases = {
  Preparing: "Checking transaction",
  Signing: "Waiting for signature",
  Submitting: "Submitting to Testnet",
  Pending: "Waiting for confirmation",
  Failed: "Transaction failed",
  Unresolved: "Check confirmation",
  Confirmed: "Confirmed",
};

export function ReceiptBody({ item, app }: { item: Receipt; app: Elastic }) {
  const { phase, error, hash, outcome } = item;
  const ok = phase === "Confirmed";
  const failed = phase === "Failed" || phase === "Unresolved";
  return <div className="receipt-body">
    <span className={"result-icon " + (ok ? "good" : failed ? "warning" : "")}>
      {ok ? <Icon name="check" /> : failed ? <Icon name="caution" /> : <span className="spinner" />}
    </span>
    <div>
      <strong>{item.label}</strong>
      <p>{phases[phase]}{outcome && " · " + outcome}</p>
      {error && <p className="negative">{error}</p>}
      {ok && outcome === "Tripped" && <p>Prices are frozen pending confirmation.</p>}
      {ok && outcome === "Partial" && <p>A stale feed kept its last accepted price.</p>}
      <div className="receipt-links">
        {hash && <ExplorerLink id={hash} type="tx">Stellar Expert</ExplorerLink>}
        {phase === "Unresolved" && <button className="link" disabled={app.busy} onClick={() => app.recheck(item)}>Check again</button>}
      </div>
    </div>
  </div>;
}

export function Activity({ app, close }: WalletProps) {
  return <Panel title="Activity" close={close}>
    <p className="help intro">Testnet transactions submitted from this browser with the connected account.</p>
    {app.activity.length === 0 ? <p className="empty-activity">Your next transaction will appear here with its Stellar Expert link.</p> :
      app.activity.map(item => <div className="history-item" key={item.hash}>
        <time dateTime={new Date(item.time).toISOString()}>{new Date(item.time).toLocaleString()}</time>
        <ReceiptBody item={item} app={app} />
      </div>)}
  </Panel>;
}

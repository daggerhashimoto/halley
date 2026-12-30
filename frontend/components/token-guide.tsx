import { useState } from "react";
import { type Balances } from "@/lib/model";
import { tokenLabel } from "@/lib/vaults";
import type { Position } from "@/lib/risk";
import { SHARES, quantity } from "@/lib/units";
import { useVault } from "./vault-context";
import { Coin, Icon, Panel, Primary } from "./ui";

export type Holding = "eUSD" | "weUSD" | Position;

export const positionLabels: Record<Holding, string> = {
  eUSD: "Your balance changes",
  weUSD: "Fixed token count",
  sUSD: "First claim on the pool",
  xBASKET: "Bigger price swings",
};

function MapNode({ symbol, held }: { symbol: Holding; held?: boolean }) {
  const cfg = useVault();
  return <div className="map-node">
    <Coin symbol={symbol} size={124} />
    <div><strong>{tokenLabel(cfg, symbol)}</strong><span>{symbol === "weUSD" ? "Price changes" : positionLabels[symbol]}</span>
      {held && <small><Icon name="check" size={15} /> In your wallet</small>}
    </div>
  </div>;
}

export function MapLink({ balances, positions, compare, compact = false }: {
  balances: Balances | null; positions?: { shares: bigint; junior: bigint } | null; compare: () => void; compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button className="link map-link" onClick={() => setOpen(true)}>
      <Icon name="layers" size={17} /> {compact ? "Token map" : "How the tokens connect"}
    </button>
    {open && <TokenMap balances={balances} positions={positions} compare={compare} close={() => setOpen(false)} />}
  </>;
}

export function TokenMap({ balances, positions, compare, close }: {
  balances: Balances | null; positions?: { shares: bigint; junior: bigint } | null;
  compare: () => void; close: () => void;
}) {
  const cfg = useVault();
  return <Panel title="How the tokens connect" close={close}>
    <div className="token-map">
      <p>You can stop at any step.</p>
      <div className="route-map">
        <div className="map-node">
          <div className="map-basket">{cfg.symbols.map(sym => <Coin key={sym} symbol={sym} size={47} />)}</div>
          <div><strong>Basket tokens</strong><span>{cfg.symbols.length} assets</span>
            {balances?.collateral.every(n => n > 0n) && <small><Icon name="check" size={15} /> In your wallet</small>}
          </div>
        </div>
        <div className="map-arrow">Mint<Icon name="arrow" /></div>
        <MapNode symbol="eUSD" held={!!balances?.shares} />
        <div className="map-arrow">Wrap<Icon name="arrow" /></div>
        <MapNode symbol="weUSD" held={!!balances?.wrapped} />
        <svg className="map-fork" viewBox="0 0 130 200" fill="none" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 100C70 100 60 5 127 5m-7 -4 7 4-7 4 M0 100C70 100 60 195 127 195m-7 -4 7 4-7 4"
            stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="map-options">
          <span className="map-caption">Optional risk split</span>
          <MapNode symbol="sUSD" held={!!positions?.shares} />
          <em>or</em>
          <MapNode symbol="xBASKET" held={!!positions?.junior} />
        </div>
      </div>
      <div className="map-decision">
        <p><strong>Risk split is optional.</strong> Use {cfg.tokens.weUSD} to enter one position at a time.</p>
        <Primary onClick={() => { close(); compare(); }}>Compare risks <Icon name="arrow" /></Primary>
      </div>
    </div>
  </Panel>;
}

export function ExitPath({ token, amount }: { token: Position; amount?: bigint }) {
  const cfg = useVault();
  const { eUSD, weUSD } = cfg.tokens;
  const shown = tokenLabel(cfg, token);
  return <>
    <p>Here’s the route for your full {shown} balance. You can stop after any step.</p>
    <ol className="token-steps">
      <li><i>1</i><div><strong>Redeem {shown}</strong>
        <span aria-live="polite">Receive {amount ? "≈ " + quantity(amount, SHARES) + " " : ""}{weUSD}</span>
      </div></li>
      <li><i>2</i><div><strong>Unwrap {weUSD}</strong><span>Receive {eUSD}</span></div></li>
      <li><i>3</i><div><strong>Redeem {eUSD}</strong><span>Receive your share of each token</span></div></li>
    </ol>
    <p className="approval-note">Each step needs a separate wallet approval.</p>
  </>;
}

export function EntryPath({ step, token }: { step: "starter" | "mint" | "wrap"; token: Position }) {
  const cfg = useVault();
  const { eUSD, weUSD } = cfg.tokens;
  const shown = tokenLabel(cfg, token);
  const stages = [
    { key: "starter", icon: <Icon name="basket" size={26} />, title: "Basket tokens", caption: step === "starter" ? "Get all the tokens in one starter basket." : "All tokens in your wallet" },
    { key: "mint", icon: <Coin symbol="eUSD" size={54} />, title: `Mint ${eUSD}`, caption: "Deposit some of each token." },
    { key: "wrap", icon: <Coin symbol="weUSD" size={54} />, title: `Wrap into ${weUSD}`, caption: "Same basket, fixed token count." },
    { key: "risk", icon: <Coin symbol={token} size={48} />, title: "Mint " + shown, caption: positionLabels[token] },
  ];
  const current = stages.findIndex(s => s.key === step);
  return <section className="entry-path">
    <h1>How to get started</h1>
    <p>You need {weUSD} to enter Risk split.</p>
    <ol className="token-steps">
      {stages.map(({ key, icon, title, caption }, i) => (step !== "wrap" || i > 0) &&
        <li key={key} aria-current={i === current ? "step" : undefined}>
          <i>{i < current ? <Icon name="check" size={25} /> : icon}</i>
          <div><strong>{title}</strong><span>{i < current && key === "mint" ? `You already have ${eUSD}.` : caption}</span></div>
        </li>)}
    </ol>
    <p>You approve each step separately. You can stop at any time.</p>
  </section>;
}

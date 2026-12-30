import type { ReactNode } from "react";
import { assets, reference, symbols, zapper, zapTargets, type TradeContext, type ZapTarget } from "@/lib/model";
import { displayCash } from "@/lib/portfolio";
import { Star } from "@/velorum/marks";
import { Coin, Icon, Panel, Primary, Ticket } from "./ui";
import { positionPurpose, VaultPositions } from "./vault-positions";
import { starterRequests } from "./trade";
import { ApyButton, ApyLabel } from "./apy";

export function Welcome({ context, target, choose, start, explore, children }: {
  context: TradeContext; target: ZapTarget; choose: (token: ZapTarget) => void;
  start: () => void; explore: () => void; children?: ReactNode;
}) {
  const { wallet, balances, busy, loadError, connect } = context;
  const cash = balances?.usdc;
  const funded = !!cash && !!zapper;
  return <section className="pf-welcome" data-funded={funded} data-connected={!!wallet}>
    <div className="pf-message">
      <div className="line"><h1 tabIndex={-1}>Your portfolio</h1><span className="compact-network">Testnet</span></div>
      <div className="pf-hairline" aria-hidden="true"><i /><Star size={16} /><i /></div>
      {funded ? <>
        <div className="pf-cash">
          <strong>{displayCash(cash)}</strong>
          <span><Coin symbol="USDC" size={29} />USDC</span>
        </div>
        <div className="pf-cash-label">Available in your wallet</div>
        <p>Choose your first position in the All‑Weather vault. You’ll set the amount in Mint.</p>
      </> : <>
        {wallet && <h2>No positions yet</h2>}
        <p>{!wallet ? "Connect your wallet to see your balances and manage your positions." :
          zapper ? "Get started with USDC to mint your first token in the All‑Weather vault." :
            "Get all four basket tokens to mint your first eUSD."}</p>
      </>}
      {!funded && <ApyButton token="eUSD" basket />}
      {children}
    </div>
    {funded ? <Ticket title="First position" className="pf-picker">
      <VaultPositions mint target={target} balancesFailed={false} riskFailed={false} onChange={choose} />
    </Ticket> : <div className="pf-art" aria-hidden="true"><div /></div>}
    <div className="pf-welcome-actions">
      <Primary onClick={wallet ? start : connect} disabled={busy || (!!wallet && !!loadError)}
        aria-haspopup={!funded ? "dialog" : undefined}>
        {!wallet ? "Connect wallet" : funded ? "Mint " + target : zapper ? starterRequests.usdc.label : "Get starter basket"}
        <Icon name="arrow" size={21} />
      </Primary>
      <button className="link" aria-haspopup="dialog" onClick={explore}>Explore the vault <Icon name="external" /></button>
    </div>
  </section>;
}

export function ExploreVault({ close, starter, map }: { close: () => void; starter: () => void; map: () => void }) {
  return <Panel title="All-Weather basket" close={close}>
    <p className="intro">The basket tracks corporate loans, US Treasury bills, Mexican government bills and gold.</p>
    <div className="pf-choices">
      {symbols.map((symbol, i) => <div key={symbol}>
        <Coin symbol={symbol} size={31} />
        <span><b>{symbol}</b><small>{assets[symbol].name}</small></span>
        <strong>{reference.assets[i].targetBps / 100}%</strong>
      </div>)}
    </div>
    <p className="help">These are the starting weights. The mix changes as prices move.</p>
    <div className="pf-more-options">
      <button className="link" onClick={map}>How the tokens connect <Icon name="right" size={16} /></button>
      <button className="link" onClick={starter}>Get basket tokens <Icon name="faucet" /></button>
    </div>
    <Primary onClick={close}>Back to portfolio</Primary>
  </Panel>;
}

export function MintChoices({ cash, choose, close }: {
  cash: bigint; choose: (token: ZapTarget) => void; close: () => void;
}) {
  return <Panel title="Mint with USDC" close={close}>
    <p className="intro">{displayCash(cash)} USDC available</p>
    <div className="pf-choices">
      {zapTargets.map(token => <button key={token} onClick={() => choose(token)}>
        <Coin symbol={token} size={31} />
        <span><b>{token}</b><small>{positionPurpose(token)}</small><ApyLabel token={token} /></span>
        <Icon name="right" />
      </button>)}
    </div>
  </Panel>;
}

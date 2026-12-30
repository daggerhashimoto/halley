import type { CSSProperties, ReactNode } from "react";
import { zapTargets, type TradeContext, type ZapTarget } from "@/lib/model";
import { tokenLabel, vaults, type VaultId } from "@/lib/vaults";
import { displayCash } from "@/lib/portfolio";
import { useVault, VaultProvider } from "./vault-context";
import { Coin, Icon, Panel, Primary, Ticket } from "./ui";
import { positionPurpose, VaultPositions } from "./vault-positions";
import { starterRequests } from "./trade";
import { ApyButton, ApyLabel } from "./apy";
import { Optical } from "./optical";
import { VaultChoices } from "./vaults";

export function PortfolioArt() {
  return vaults.map(config => <VaultProvider value={config} key={config.id}>
    <Optical scene="vault" />
  </VaultProvider>);
}

export function Welcome({ context, target, choose, start, explore, children, selectVault }: {
  context: TradeContext; target: ZapTarget; choose: (token: ZapTarget) => void;
  start: () => void; explore: (id: VaultId) => void; children?: ReactNode; selectVault: (id: VaultId) => void;
}) {
  const { config: cfg, wallet, balances, busy, loadError, connect } = context;
  const hasZapper = !!cfg.zapper;
  const cash = balances?.usdc;
  const funded = !!cash && hasZapper;
  const amount = cash ? displayCash(cash) : "";
  const heading = <div className="line"><h1 tabIndex={-1}>Your portfolio</h1><span className="compact-network">Testnet</span></div>;
  return <section className={funded ? "pf-welcome" : "pf-welcome pf-combined optical-cover"} data-funded={funded} data-connected={!!wallet}>
    {!funded && <PortfolioArt />}
    <div className="pf-message">
      {funded ? <>
        <div className="pf-cash-cover pf-combined optical-cover">
          <PortfolioArt />
          {heading}
          <div className="pf-cash">
            <strong style={{ "--characters": amount.length } as CSSProperties}>{amount}</strong>
            <span><Coin symbol="USDC" size={29} />USDC</span>
          </div>
          <div className="pf-cash-label">Available in your wallet</div>
        </div>
        <p>Choose your first position in the {cfg.name} vault. You’ll set the amount in Mint.</p>
      </> : <>
        {heading}
        {wallet && <h2>No positions yet</h2>}
        <p>{!wallet ? "Connect your wallet to see your positions across both vaults." :
          hasZapper ? "Get Testnet USDC to open your first position in either vault." :
            `Get all ${cfg.symbols.length} basket tokens to mint your first ${cfg.tokens.eUSD}.`}</p>
      </>}
      {!funded && <div className="pf-explore">
        {vaults.map(config => <VaultProvider key={config.id} value={config}>
          <div>
            <button type="button" aria-haspopup="dialog" aria-label={"Explore " + config.name}
              disabled={busy} onClick={() => explore(config.id)}>{config.name} <Icon name="external" size={15} /></button>
            <ApyButton token="eUSD" />
          </div>
        </VaultProvider>)}
      </div>}
      {children}
    </div>
    {funded && <Ticket title="First position" className="pf-picker">
      <VaultChoices select={selectVault} disabled={busy} />
      <VaultPositions mint target={target} balancesFailed={false} riskFailed={false} onChange={choose} />
    </Ticket>}
    <div className="pf-welcome-actions">
      <Primary onClick={wallet ? start : connect} disabled={busy || (!!wallet && !!loadError)}
        aria-haspopup={!funded ? "dialog" : undefined}>
        {!wallet ? "Connect wallet" : funded ? "Mint " + tokenLabel(cfg, target) : hasZapper ? starterRequests.usdc.label : "Get starter basket"}
        <Icon name="arrow" size={21} />
      </Primary>
      {funded && <button className="link" aria-haspopup="dialog" onClick={() => explore(cfg.id)}>Explore the vault <Icon name="external" /></button>}
    </div>
  </section>;
}

export function ExploreVault({ close, starter, map }: { close: () => void; starter: () => void; map: () => void }) {
  const cfg = useVault();
  return <Panel title={cfg.name + " basket"} close={close}>
    <p className="intro">{cfg.shortDescription}</p>
    <div className="pf-choices">
      {cfg.symbols.map((symbol, i) => <div key={symbol}>
        <Coin symbol={symbol} size={31} />
        <span><b>{symbol}</b><small>{cfg.assets[symbol].name}</small></span>
        <strong>{cfg.reference.assets[i].targetBps / 100}%</strong>
      </div>)}
    </div>
    <p className="help">These are the starting weights. The mix changes as prices move.</p>
    <div className="pf-more-options">
      <button className="link" onClick={map}>How the tokens connect <Icon name="right" size={16} /></button>
      {cfg.contracts.basketFaucet && <button className="link" onClick={starter}>Get basket tokens <Icon name="faucet" /></button>}
    </div>
    <Primary onClick={close}>Back to portfolio</Primary>
  </Panel>;
}

export function MintChoices({ cash, choose, close, children }: {
  cash: bigint; choose: (token: ZapTarget) => void; close: () => void; children?: ReactNode;
}) {
  const cfg = useVault();
  return <Panel title="Mint with USDC" close={close}>
    <p className="intro">{displayCash(cash)} USDC available</p>
    {children}
    <div className="pf-choices">
      {zapTargets.map(token => <button key={token} onClick={() => choose(token)}>
        <Coin symbol={token} size={31} />
        <span><b>{tokenLabel(cfg, token)}</b><small>{positionPurpose(token)}</small><ApyLabel token={token} /></span>
        <Icon name="right" />
      </button>)}
    </div>
  </Panel>;
}

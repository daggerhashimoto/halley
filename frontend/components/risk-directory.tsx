import { tokenLabel, vaults, type VaultId } from "@/lib/vaults";
import { tradePause, type Position } from "@/lib/risk";
import { hasEstimatesFor } from "@/lib/apy";
import type { RiskPools } from "./use-elastic";
import type { RiskTarget } from "./risk";
import { PositionButton, PositionHolding, positions, RiskSeal } from "./risk-positions";
import { VaultProvider, useVault } from "./vault-context";
import { VaultArtwork } from "./vaults";
import { ApyButton } from "./apy";
import { Icon } from "./ui";

type Props = {
  pools?: RiskPools;
  busy: boolean;
  refreshing: boolean;
  retry: () => void;
  open: (id: VaultId, target: RiskTarget) => void;
  sync: (id: VaultId) => void;
  portfolio: () => void;
};

function RiskCard({ pools, busy, refreshing, retry, open, sync, held }: Props & { held: Position[] }) {
  const cfg = useVault();
  const state = pools?.[cfg.id];
  const account = state?.account;
  const pool = state?.value;
  const juniorValue = account && pool ? account.junior * pool.junior_nav_usd / pool.total_junior_shares : 0n;
  const select = (token: Position, mint: boolean) => open(cfg.id, { token, action: mint ? "mint" : "redeem" });
  return <article className="vault-card risk-card" data-vault={cfg.id} aria-label={cfg.name}>
    <div className="vault-entry risk-cover"><VaultArtwork compact /></div>
    {positions.map(token => {
      const shown = tokenLabel(cfg, token);
      const owned = account && !!(token === "sUSD" ? account.shares : account.junior);
      const paused = pool && !pool.underlying_status && tradePause(pool, token, true, cfg);
      return <section key={token} className="risk-row" data-symbol={token} aria-label={shown}>
        <div className="risk-name">
          <RiskSeal token={token} size={68} />
          <h3>{shown}</h3>
          <p>{token === "sUSD" ? "More protection" : "Higher upside"}</p>
        </div>
        {hasEstimatesFor(cfg) ? <ApyButton token={token} /> : <span className="risk-no-apy">APY unavailable</span>}
        <PositionButton token={token} compact owned={!!owned} busy={busy || !pool} select={select} />
        {account && held.includes(token) && <div className="risk-balance">
          <PositionHolding compact account={account} token={token} juniorValue={juniorValue} />
          {owned && <button className="link" disabled={busy} aria-label={"Redeem " + shown} onClick={() => select(token, false)}>
            Redeem <Icon name="right" size={16} />
          </button>}
        </div>}
        {paused && <p className="risk-paused">Minting paused</p>}
      </section>;
    })}
    <div className="risk-availability">
      {state === undefined ? <p role="status">Reading the pool…</p> : !pool ? <p role="alert">
        Couldn’t load the pool. <button className="link" disabled={busy || refreshing} onClick={retry}>Retry</button>
      </p> : pool.underlying_status !== 0 && <button className="link risk-notice" disabled={busy} onClick={() => sync(cfg.id)}>
        <Icon name="clock" /> Prices on hold. Check sync <Icon name="right" size={16} />
      </button>}
    </div>
    <div className="risk-links">
      <button className="link" disabled={busy || !pool} onClick={() => open(cfg.id, { action: "example" })}>
        <Icon name="exchange" size={17} /> Compare $10<span className="sr-only"> in {cfg.name}</span>
      </button>
      <button className="link" disabled={busy} onClick={() => open(cfg.id, {})}>
        Pool guide<span className="sr-only"> for {cfg.name}</span><Icon name="right" size={16} />
      </button>
    </div>
  </article>;
}

export function RiskDirectory(props: Props) {
  // Only show the balance line for a tier the wallet holds. An unread pool
  // has no account and must never be presented as a zero balance.
  const held = positions.filter(token => vaults.some(({ id }) => {
    const account = props.pools?.[id]?.account;
    return token === "sUSD" ? account?.shares : account?.junior;
  }));
  return <section className="vault-directory risk-directory" aria-labelledby="risk-title">
    <h1 id="risk-title">Risk split</h1>
    <p className="risk-intro">In each vault, the position with higher upside absorbs losses first.</p>
    <div className="vault-grid">
      {vaults.map(config => <VaultProvider key={config.id} value={config}><RiskCard {...props} held={held} /></VaultProvider>)}
    </div>
    <div className="risk-foot">
      <p className="vault-note"><Icon name="info" size={16} />APY is estimated. Testnet tokens pay no real yield.</p>
      {held.length > 0 && <button className="link" onClick={props.portfolio}>View full portfolio <Icon name="arrow" size={17} /></button>}
    </div>
  </section>;
}

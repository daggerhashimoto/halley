import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { estimatedApy, hasEstimatesFor } from "@/lib/apy";
import type { VaultTvls } from "@/lib/read";
import { money } from "@/lib/units";
import { vaults, type VaultConfig, type VaultId } from "@/lib/vaults";
import { Icon, Token } from "@/velorum/marks";
import { Optical } from "./optical";
import { useVault, VaultProvider } from "./vault-context";

const summaries: Record<VaultId, string> = {
  "all-weather": "Corporate loans, government bills and gold.",
  "omnichain-yield": "Cross-chain loans and perpetual futures funding.",
};

export function useVaultTvls(visible: boolean, initial?: VaultTvls) {
  const [totals, setTotals] = useState(initial);
  const [refreshing, setRefreshing] = useState(false);
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const current = ++generation.current;
    setRefreshing(true);
    try {
      const { readVaultTvls } = await import("@/lib/read");
      const updated = await readVaultTvls();
      if (current === generation.current) setTotals(updated);
    } catch {
      if (current === generation.current) setTotals({});
    } finally {
      if (current === generation.current) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    // Skip the first fetch when the server just supplied both public totals.
    if (!initial || generation.current > 0) void refresh();
    const tick = () => { if (!document.hidden) void refresh(); };
    const timer = window.setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      ++generation.current;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [visible, initial, refresh]);
  return { totals, refreshing, refresh };
}

export function VaultChoices({ select, disabled, available }: {
  select: (id: VaultId) => void; disabled: boolean; available?: VaultId[];
}) {
  const cfg = useVault();
  return <div className="pf-mint-vaults modes" role="group" aria-label="Choose a vault">
    {vaults.map(v => <button key={v.id} type="button" aria-pressed={v.id === cfg.id}
      disabled={disabled || (available && !available.includes(v.id))} onClick={() => select(v.id)}>{v.name}</button>)}
  </div>;
}

export function VaultArtwork({ compact = false }: { compact?: boolean }) {
  const cfg = useVault();
  return <>
    <Optical scene="vault" />
    <div className="vault-identity">
      <h2>{cfg.name}</h2>
      {!compact && <p>{summaries[cfg.id]}</p>}
      <div className="vault-collateral" role="img" aria-label={"Basket assets: " + cfg.symbols.join(", ")}>
        {cfg.symbols.map(symbol => <Token symbol={symbol} size={40} key={symbol} />)}
      </div>
    </div>
  </>;
}

export function VaultDirectory({ totals, select, lockedTo }: {
  totals?: VaultTvls;
  select: (id: VaultId) => void;
  lockedTo?: VaultId;
}) {
  const entries = vaults.map(cfg => {
    const value = totals?.[cfg.id];
    return { cfg, tvl: typeof value === "bigint" ? money(value) : null };
  });
  const longest = Math.max(...entries.map(({ tvl }) => tvl?.length ?? 0));
  return <section className="vault-directory" aria-labelledby="vaults-title">
    <h1 id="vaults-title">Vaults</h1>
    <div className="vault-grid" style={{ "--characters": longest } as CSSProperties}>
      {entries.map(({ cfg, tvl }) => {
        const disabled = !!lockedTo && lockedTo !== cfg.id;
        return <VaultProvider value={cfg} key={cfg.id}>
          <article className="vault-card" data-vault={cfg.id}>
            <a className="vault-entry" href={disabled ? undefined : "?vault=" + cfg.id}
              aria-disabled={disabled || undefined}
              onClick={event => {
                if (disabled || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
                event.preventDefault();
                select(cfg.id);
              }}>
              <VaultArtwork />
              <div className="vault-figures">
                <dl>
                  <div>
                    <dt>Est. APY</dt>
                    <dd>{hasEstimatesFor(cfg) ? estimatedApy("eUSD", cfg) : "—"}</dd>
                  </div>
                  <div>
                    <dt><abbr title="Total value locked">TVL</abbr></dt>
                    <dd data-long={longest > 9 || undefined} data-missing={!tvl || undefined}>
                      {tvl ?? (totals ? "Unavailable" : "Loading…")}
                    </dd>
                  </div>
                </dl>
                <span className="primary">View vault <Icon name="arrow" size={19} /></span>
              </div>
            </a>
          </article>
        </VaultProvider>;
      })}
    </div>
    <p className="vault-note">
      <Icon name="info" size={16} />
      {lockedTo ? "Wait for your transaction to finish before switching vaults." :
        "APY is estimated. Testnet tokens pay no real yield."}
    </p>
  </section>;
}

export function VaultList({
  active,
  disabled,
  select,
  details,
  back,
  backLabel = "All vaults",
}: {
  active: VaultConfig;
  disabled?: boolean;
  select: (id: VaultId) => void;
  details: () => void;
  back?: () => void;
  backLabel?: string;
}) {
  return <div className="vault-list" role="group" aria-label="Vaults">
    {back && <button type="button" className="vault-back" aria-label={backLabel} onClick={back}>
      <Icon name="arrow" /><span>{backLabel}</span>
    </button>}
    {vaults.map(vault => {
      const current = vault.id === active.id;
      return <button
        key={vault.id}
        type="button"
        disabled={disabled && !current}
        aria-current={current ? "true" : undefined}
        aria-haspopup={current ? "dialog" : undefined}
        onClick={() => (current ? details() : select(vault.id))}
      >
        {vault.id === "all-weather" ? (
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="m2 7 10-5 10 5-10 5Z" fill="currentColor" stroke="none" />
            <path d="m2.5 12 9.5 4.8 9.5-4.8M2.5 17l9.5 4.8 9.5-4.8" />
          </svg>
        ) : (
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <ellipse cx="12" cy="12" rx="6" ry="11" transform="rotate(43 12 12)" />
            <ellipse cx="12" cy="12" rx="6" ry="11" transform="rotate(-43 12 12)" />
          </svg>
        )}
        {vault.name}
      </button>;
    })}
  </div>;
}

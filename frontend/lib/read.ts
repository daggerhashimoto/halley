import { inspectDiagnosticEvents } from "@stellar/stellar-sdk/rpc";
import {
  epochs, outcomes, valuations, type Balances, type BasketRow, type Outcome,
  type Pending, type Protocol, type Rebase, type Snapshot, type TrancheMethod,
} from "./model.ts";
import { defaultVault, vaults, type VaultConfig, type VaultId } from "./vaults.ts";
import { address, CoverageError, integer, oracleAsset, publicSimulationFor, readFor, valueFor } from "./rpc.ts";
import { ONE_SHARE } from "./units.ts";
import type { PortfolioAccounts } from "./portfolio.ts";

type SnapshotInfo = { status: number; nav_usd: bigint; accepted: Snapshot; min_obs_ts: bigint };
type PackItem = { token: string; amount: bigint };

export type VaultTvls = Partial<Record<VaultId, bigint | null>>;

// total_supply is the accepted USD NAV checked by readProtocol below. Wrapped
// and tranche tokens represent claims on the same assets, so don't add them.
export async function readVaultTvls(): Promise<VaultTvls> {
  const entries = await Promise.all(vaults.map(async cfg => {
    const supply = await valueFor<bigint>(cfg, cfg.contracts.elasticVault, "total_supply").catch(() => null);
    return [cfg.id, typeof supply === "bigint" && supply >= 0n ? supply : null] as const;
  }));
  return Object.fromEntries(entries);
}

export async function readProtocol(retry = true, cfg: VaultConfig = defaultVault): Promise<Protocol> {
  const { elasticVault: vault, weUsd, basketFaucet, tokens } = cfg.contracts;
  const { symbols, assets } = cfg;
  const [snapshot, supply, totalShares, lockedSeed, status, mintPaused, pending, basket, rate, pack, sources] =
    await Promise.all([
      readFor<SnapshotInfo>(cfg, vault, "snapshot_info"),
      valueFor<bigint>(cfg, vault, "total_supply"),
      valueFor<bigint>(cfg, vault, "total_shares"),
      valueFor<bigint>(cfg, vault, "locked_seed_shares"),
      valueFor<number>(cfg, vault, "valuation_status"),
      valueFor<boolean>(cfg, vault, "mint_paused"),
      valueFor<Pending | null>(cfg, vault, "pending_snapshot"),
      valueFor<BasketRow[]>(cfg, vault, "basket_state"),
      valueFor<bigint>(cfg, weUsd, "convert_to_assets", integer(ONE_SHARE)),
      basketFaucet ? valueFor<PackItem[]>(cfg, basketFaucet, "pack") : Promise.resolve<PackItem[]>([]),
      Promise.all(symbols.map(async feed => {
        const meta = assets[feed];
        if (meta.oracle === cfg.contracts.stressOracle) {
          return [feed, await valueFor<boolean>(cfg, meta.oracle, "is_live", oracleAsset(feed, cfg)).catch(() => null)] as const;
        }
        // CrossChainRateOracle serves LayerZero-relayed rates; treat any positive lastprice reading as live.
        const reading = await valueFor<Reading>(cfg, meta.oracle, "lastprice", oracleAsset(feed, cfg)).catch(() => null);
        return [feed, reading && typeof reading.price === "bigint" && reading.price > 0n ? true : null] as const;
      })),
    ]);

  const { accepted, min_obs_ts } = snapshot.value;
  if (basket.length !== symbols.length || (basketFaucet && pack.length !== symbols.length) ||
      !valuations[status] || totalShares <= 0n ||
      symbols.some((sym, i) => basket[i].token !== tokens[sym] || basket[i].token_decimals !== assets[sym].decimals)) {
    throw new Error("The Testnet vault no longer matches this deployment.");
  }
  // A rebase or trade may close in the middle of the parallel simulations. A tripped
  // vault may have nothing pending: after a redemption froze it or its oracle was replaced.
  if (status !== snapshot.value.status || supply !== snapshot.value.nav_usd ||
      (pending && valuations[status] !== "CircuitBreakerTripped") ||
      rate !== ONE_SHARE * supply / totalShares ||
      basket.some((row, i) => row.price_usd !== accepted.prices[i] || row.price_obs_ts !== accepted.obs_ts[i])) {
    if (retry) return readProtocol(false, cfg);
    throw new Error("The vault changed during refresh. Please refresh again.");
  }
  return {
    vaultId: cfg.id,
    ledger: snapshot.ledger, supply, totalShares, lockedSeed, status: valuations[status],
    mintPaused, accepted, minObs: min_obs_ts, pending, basket, rate,
    live: Object.fromEntries(sources) as Protocol["live"],
    pack: basketFaucet ? symbols.map(sym => {
      const item = pack.find(entry => entry.token === tokens[sym]);
      if (!item || typeof item.amount !== "bigint" || item.amount <= 0n) throw new Error("The faucet does not match this basket.");
      return item.amount;
    }) : [],
  };
}

export async function readBalances(user: string, cfg: VaultConfig = defaultVault,
  shared = new Map<string, Promise<bigint>>()): Promise<Balances> {
  const { elasticVault: vault, weUsd, tokens } = cfg.contracts;
  const owner = address(user);
  // Both baskets can contain the same token. Share reads for this wallet and
  // refresh only, while claims are always specific to the issuing vault.
  function balance(contract: string) {
    const key = cfg.networkPassphrase + ":" + contract;
    const request = shared.get(key) ?? valueFor<bigint>(cfg, contract, "balance", owner);
    shared.set(key, request);
    return request;
  }
  const [eusd, shares, wrapper, usdc, collateral, claims] = await Promise.all([
    valueFor<bigint>(cfg, vault, "balance", owner),
    valueFor<bigint>(cfg, vault, "shares_of", owner),
    valueFor<bigint>(cfg, weUsd, "balance", owner).then(async wrapped => ({
      wrapped, underlying: await valueFor<bigint>(cfg, weUsd, "convert_to_assets", integer(wrapped)),
    })),
    cfg.zapper ? balance(cfg.zapper.usdc) : Promise.resolve(undefined),
    Promise.all(cfg.symbols.map(sym => balance(tokens[sym]))),
    Promise.all(cfg.symbols.map(sym => valueFor<bigint>(cfg, vault, "claim_of", owner, address(tokens[sym])))),
  ]);
  return { address: user, eusd, shares, ...wrapper, usdc, collateral, claims };
}

export async function readPortfolio(user: string): Promise<PortfolioAccounts> {
  const shared = new Map<string, Promise<bigint>>();
  const entries = await Promise.all(vaults.map(async config => {
    const [vault, balances, risk] = await Promise.all([
      readProtocol(true, config).catch(() => null),
      readBalances(user, config, shared).catch(() => null),
      readRisk(user, config).catch(() => null),
    ]);
    return [config.id, { vault, balances, risk }] as const;
  }));
  return Object.fromEntries(entries);
}

export async function preview(mode: "mint" | "redeem", shares: bigint, cfg: VaultConfig = defaultVault) {
  const method = mode === "mint" ? "preview_mint_shares" : "preview_redeem_shares";
  const amounts = await valueFor<bigint[]>(cfg, cfg.contracts.elasticVault, method, integer(shares));
  if (amounts.length !== cfg.symbols.length || amounts.some(n => typeof n !== "bigint" || n < 0n)) {
    throw new Error("Invalid quote. Refresh the vault before trading.");
  }
  return amounts;
}

export type Reading = { price: bigint; timestamp: bigint } | null;

export type PriceRule = { max_deviation_bps: number; min_price_usd: bigint; max_price_usd: bigint };

// Only the shared price screen needs these. A missing rule should never
// prevent the vault itself from returning a sync preview.
export async function readPriceRules(cfg: VaultConfig = defaultVault): Promise<PriceRule[]> {
  const rules = await valueFor<(PriceRule & { token: string })[]>(cfg, cfg.contracts.elasticVault, "asset_configs");
  if (rules.length !== cfg.symbols.length || rules.some((rule, i) =>
    rule.token !== cfg.contracts.tokens[cfg.symbols[i]] || !Number.isSafeInteger(rule.max_deviation_bps) ||
    rule.max_deviation_bps < 0 || typeof rule.min_price_usd !== "bigint" ||
    typeof rule.max_price_usd !== "bigint" || rule.min_price_usd > rule.max_price_usd)) {
    throw new Error("Couldn’t match the vault price limits to this basket.");
  }
  return rules;
}

export function readMarket(cfg: VaultConfig = defaultVault) {
  // Preserve the other quotes if just one upstream read fails.
  // Normalize all oracle readings to 14 decimals so display & shock previews stay uniform.
  return Promise.all(cfg.symbols.map(async sym => {
    const meta = cfg.assets[sym];
    const sample = await valueFor<Reading>(cfg, meta.oracle, "lastprice", oracleAsset(meta.feed, cfg)).catch(() => null);
    if (!sample || typeof sample.price !== "bigint" || sample.price <= 0n ||
        typeof sample.timestamp !== "bigint" || sample.timestamp <= 0n || sample.timestamp > 8_640_000_000_000n) {
      return null;
    }
    const price14 = meta.oracleDecimals < 14
      ? sample.price * 10n ** BigInt(14 - meta.oracleDecimals)
      : meta.oracleDecimals > 14
        ? sample.price / 10n ** BigInt(meta.oracleDecimals - 14)
        : sample.price;
    return { price: price14, timestamp: sample.timestamp };
  }));
}

// The raw last prices in the table do not include the vault's median and
// freshness checks. Only its successful Rebase event gives the checked NAV.
export function simulatedRebase(
  sim: Parameters<typeof inspectDiagnosticEvents>[0],
  outcome: Outcome,
  cfg: VaultConfig = defaultVault,
): Rebase | undefined {
  if (outcome === "Tripped") return;
  const event = inspectDiagnosticEvents(sim).find(e =>
    e.inSuccessfulContractCall && e.type === "contract" && e.contractId === cfg.contracts.elasticVault && e.topics[0] === "rebase");
  const data = event?.data;
  if (!data || typeof data !== "object" || !("old_nav_usd" in data) || !("new_nav_usd" in data) ||
      !("total_shares" in data) || !("partial" in data)) return;
  const { old_nav_usd: before, new_nav_usd: after, total_shares: shares, partial } = data;
  if (typeof before !== "bigint" || before < 0n || typeof after !== "bigint" || after < 0n ||
      typeof shares !== "bigint" || shares <= 0n || partial !== (outcome === "Partial")) return;
  return { before, after, shares };
}

export async function previewSync(cfg: VaultConfig = defaultVault) {
  const { value: code, sim } = await publicSimulationFor(cfg, cfg.contracts.elasticVault, "sync_rebase");
  const outcome = typeof code === "number" && outcomes[code];
  if (!outcome) throw new Error("The vault returned an unknown sync outcome.");
  return { outcome, ledger: sim.latestLedger, rebase: simulatedRebase(sim, outcome, cfg) };
}
export type SyncResult = Awaited<ReturnType<typeof previewSync>>;

export type TrancheState = {
  total_senior_shares: bigint;
  total_junior_shares: bigint;
  last_epoch_ts: bigint;
  hwm_rate: bigint;
  current_weusd_rate: bigint;
  mint_senior_allowed: boolean;
  redeem_junior_allowed: boolean;
  underlying_status: number;
  cr_bps: number;
  total_nav_usd: bigint;
  senior_nav_usd: bigint;
  eff_senior_nav_usd: bigint;
  junior_nav_usd: bigint;
  weusd_balance: bigint;
};

export function readPositionBalance(user: string, token: "sUSD" | "xBASKET", cfg: VaultConfig = defaultVault) {
  const id = token === "sUSD" ? cfg.riskSplit.trancheVault : cfg.riskSplit.xBasket;
  return readFor<bigint>(cfg, id, "balance", address(user));
}

export async function readRisk(user?: string, cfg: VaultConfig = defaultVault) {
  const { trancheVault, xBasket } = cfg.riskSplit;
  const [state, account] = await Promise.all([
    readFor<TrancheState>(cfg, trancheVault, "tranche_state"),
    user ? Promise.all([
      valueFor<bigint>(cfg, trancheVault, "balance", address(user)),
      valueFor<bigint>(cfg, trancheVault, "shares_of", address(user)),
      valueFor<bigint>(cfg, xBasket, "balance", address(user)),
    ]).then(([senior, shares, junior]) => ({ senior, shares, junior })) : null,
  ]);
  const pool = state.value;
  if (pool.total_junior_shares <= 0n || pool.total_senior_shares <= 0n ||
      pool.eff_senior_nav_usd + pool.junior_nav_usd !== pool.total_nav_usd) {
    throw new Error("The tranche pool returned an inconsistent valuation.");
  }
  return { ...state, account };
}

export async function previewRisk(method: TrancheMethod, amount: bigint, cfg: VaultConfig = defaultVault) {
  const output = await valueFor<bigint>(cfg, cfg.riskSplit.trancheVault, "preview_" + method, integer(amount));
  if (typeof output !== "bigint" || output <= 0n) throw new Error("No positive output for this trade.");
  return output;
}

// Only offer a smaller amount after the contract has quoted that amount too.
// This is a suggestion, never an automatic replacement for the user's draft.
export async function quoteRisk(method: TrancheMethod, amount: bigint, cfg: VaultConfig = defaultVault) {
  try {
    return { output: await previewRisk(method, amount, cfg) };
  } catch (error) {
    if (!(error instanceof CoverageError)) throw error;
    const half = amount / 2n;
    const smaller = half > 0n && await previewRisk(method, half, cfg).catch(() => null);
    return { error: error.message, suggestion: smaller ? half : undefined };
  }
}

export async function previewEpoch(cfg: VaultConfig = defaultVault) {
  const preview = await valueFor<{ outcome: number; senior_nav_usd: bigint }>(cfg, cfg.riskSplit.trancheVault, "preview_sync_epoch");
  if (!epochs[preview.outcome] || typeof preview.senior_nav_usd !== "bigint") {
    throw new Error("The vault returned an unknown epoch outcome.");
  }
  return preview;
}

import { inspectDiagnosticEvents } from "@stellar/stellar-sdk/rpc";
import {
  assets, contracts, riskSplit, zapper, type TrancheMethod, feeds, epochs, outcomes, symbols, valuations, type Balances, type BasketRow,
  type Outcome, type Pending, type Protocol, type Rebase, type Snapshot,
} from "./model.ts";
import { address, CoverageError, integer, oracleAsset, publicSimulation, read, value } from "./rpc.ts";
import { ONE_SHARE } from "./units.ts";

const { elasticVault: vault, weUsd, stressOracle, basketFaucet, tokens } = contracts;
type SnapshotInfo = { status: number; nav_usd: bigint; accepted: Snapshot; min_obs_ts: bigint };
type PackItem = { token: string; amount: bigint };

export async function readProtocol(retry = true): Promise<Protocol> {
  const [snapshot, supply, totalShares, lockedSeed, status, mintPaused, pending, basket, rate, pack, sources] =
    await Promise.all([
      read<SnapshotInfo>(vault, "snapshot_info"),
      value<bigint>(vault, "total_supply"),
      value<bigint>(vault, "total_shares"),
      value<bigint>(vault, "locked_seed_shares"),
      value<number>(vault, "valuation_status"),
      value<boolean>(vault, "mint_paused"),
      value<Pending | null>(vault, "pending_snapshot"),
      value<BasketRow[]>(vault, "basket_state"),
      value<bigint>(weUsd, "convert_to_assets", integer(ONE_SHARE)),
      value<PackItem[]>(basketFaucet, "pack"),
      Promise.all(feeds.map(async feed =>
        [feed, await value<boolean>(stressOracle, "is_live", oracleAsset(feed)).catch(() => null)] as const)),
    ]);

  const { accepted, min_obs_ts } = snapshot.value;
  if (basket.length !== symbols.length || pack.length !== symbols.length || !valuations[status] || totalShares <= 0n ||
      symbols.some((sym, i) => basket[i].token !== tokens[sym] || basket[i].token_decimals !== assets[sym].decimals)) {
    throw new Error("The Testnet vault no longer matches this deployment.");
  }
  // A rebase or trade may close in the middle of the parallel simulations. A tripped
  // vault may have nothing pending: after a redemption froze it or its oracle was replaced.
  if (status !== snapshot.value.status || supply !== snapshot.value.nav_usd ||
      (pending && valuations[status] !== "CircuitBreakerTripped") ||
      rate !== ONE_SHARE * supply / totalShares ||
      basket.some((row, i) => row.price_usd !== accepted.prices[i] || row.price_obs_ts !== accepted.obs_ts[i])) {
    if (retry) return readProtocol(false);
    throw new Error("The vault changed during refresh. Please refresh again.");
  }
  return {
    ledger: snapshot.ledger, supply, totalShares, lockedSeed, status: valuations[status],
    mintPaused, accepted, minObs: min_obs_ts, pending, basket, rate,
    live: Object.fromEntries(sources) as Protocol["live"],
    pack: symbols.map(sym => {
      const item = pack.find(entry => entry.token === tokens[sym]);
      if (!item || typeof item.amount !== "bigint" || item.amount <= 0n) throw new Error("The faucet does not match this basket.");
      return item.amount;
    }),
  };
}

export async function readBalances(user: string): Promise<Balances> {
  const owner = address(user);
  const [eusd, shares, wrapper, usdc, collateral, claims] = await Promise.all([
    value<bigint>(vault, "balance", owner),
    value<bigint>(vault, "shares_of", owner),
    value<bigint>(weUsd, "balance", owner).then(async wrapped => ({
      wrapped, underlying: await value<bigint>(weUsd, "convert_to_assets", integer(wrapped)),
    })),
    zapper ? value<bigint>(zapper.usdc, "balance", owner) : Promise.resolve(undefined),
    Promise.all(symbols.map(sym => value<bigint>(tokens[sym], "balance", owner))),
    Promise.all(symbols.map(sym => value<bigint>(vault, "claim_of", owner, address(tokens[sym])))),
  ]);
  return { address: user, eusd, shares, ...wrapper, usdc, collateral, claims };
}

export async function preview(mode: "mint" | "redeem", shares: bigint) {
  const method = mode === "mint" ? "preview_mint_shares" : "preview_redeem_shares";
  const amounts = await value<bigint[]>(vault, method, integer(shares));
  if (amounts.length !== symbols.length || amounts.some(n => typeof n !== "bigint" || n < 0n)) {
    throw new Error("Invalid quote. Refresh the vault before trading.");
  }
  return amounts;
}

export type Reading = { price: bigint; timestamp: bigint } | null;

export type PriceRule = { max_deviation_bps: number; min_price_usd: bigint; max_price_usd: bigint };

// Only the shared price screen needs these. A missing rule should never
// prevent the vault itself from returning a sync preview.
export async function readPriceRules(): Promise<PriceRule[]> {
  const rules = await value<(PriceRule & { token: string })[]>(vault, "asset_configs");
  if (rules.length !== symbols.length || rules.some((rule, i) =>
    rule.token !== contracts.tokens[symbols[i]] || !Number.isSafeInteger(rule.max_deviation_bps) ||
    rule.max_deviation_bps < 0 || typeof rule.min_price_usd !== "bigint" ||
    typeof rule.max_price_usd !== "bigint" || rule.min_price_usd > rule.max_price_usd)) {
    throw new Error("Couldn’t match the vault price limits to this basket.");
  }
  return rules;
}

export function readMarket() {
  // Preserve the other quotes if just one upstream read fails.
  return Promise.all(symbols.map(async sym => {
    const sample = await value<Reading>(stressOracle, "lastprice", oracleAsset(assets[sym].feed)).catch(() => null);
    return sample && typeof sample.price === "bigint" && sample.price > 0n &&
      typeof sample.timestamp === "bigint" && sample.timestamp > 0n && sample.timestamp <= 8_640_000_000_000n
      ? sample : null;
  }));
}

// The raw last prices in the table do not include the vault's median and
// freshness checks. Only its successful Rebase event gives the checked NAV.
export function simulatedRebase(sim: Parameters<typeof inspectDiagnosticEvents>[0], outcome: Outcome): Rebase | undefined {
  if (outcome === "Tripped") return;
  const event = inspectDiagnosticEvents(sim).find(e =>
    e.inSuccessfulContractCall && e.type === "contract" && e.contractId === vault && e.topics[0] === "rebase");
  const data = event?.data;
  if (!data || typeof data !== "object" || !("old_nav_usd" in data) || !("new_nav_usd" in data) ||
      !("total_shares" in data) || !("partial" in data)) return;
  const { old_nav_usd: before, new_nav_usd: after, total_shares: shares, partial } = data;
  if (typeof before !== "bigint" || before < 0n || typeof after !== "bigint" || after < 0n ||
      typeof shares !== "bigint" || shares <= 0n || partial !== (outcome === "Partial")) return;
  return { before, after, shares };
}

export async function previewSync() {
  const { value: code, sim } = await publicSimulation(vault, "sync_rebase");
  const outcome = typeof code === "number" && outcomes[code];
  if (!outcome) throw new Error("The vault returned an unknown sync outcome.");
  return { outcome, ledger: sim.latestLedger, rebase: simulatedRebase(sim, outcome) };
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

export function readPositionBalance(user: string, token: "sUSD" | "xBASKET") {
  const id = token === "sUSD" ? riskSplit.trancheVault : riskSplit.xBasket;
  return read<bigint>(id, "balance", address(user));
}

export async function readRisk(user?: string) {
  const { trancheVault, xBasket } = riskSplit;
  const [state, account] = await Promise.all([
    read<TrancheState>(trancheVault, "tranche_state"),
    user ? Promise.all([
      value<bigint>(trancheVault, "balance", address(user)),
      value<bigint>(trancheVault, "shares_of", address(user)),
      value<bigint>(xBasket, "balance", address(user)),
    ]).then(([senior, shares, junior]) => ({ senior, shares, junior })) : null,
  ]);
  const pool = state.value;
  if (pool.total_junior_shares <= 0n || pool.total_senior_shares <= 0n ||
      pool.eff_senior_nav_usd + pool.junior_nav_usd !== pool.total_nav_usd) {
    throw new Error("The tranche pool returned an inconsistent valuation.");
  }
  return { ...state, account };
}

export async function previewRisk(method: TrancheMethod, amount: bigint) {
  const output = await value<bigint>(riskSplit.trancheVault, "preview_" + method, integer(amount));
  if (typeof output !== "bigint" || output <= 0n) throw new Error("No positive output for this trade.");
  return output;
}

// Only offer a smaller amount after the contract has quoted that amount too.
// This is a suggestion, never an automatic replacement for the user's draft.
export async function quoteRisk(method: TrancheMethod, amount: bigint) {
  try {
    return { output: await previewRisk(method, amount) };
  } catch (error) {
    if (!(error instanceof CoverageError)) throw error;
    const half = amount / 2n;
    const smaller = half > 0n && await previewRisk(method, half).catch(() => null);
    return { error: error.message, suggestion: smaller ? half : undefined };
  }
}

export async function previewEpoch() {
  const preview = await value<{ outcome: number; senior_nav_usd: bigint }>(riskSplit.trancheVault, "preview_sync_epoch");
  if (!epochs[preview.outcome] || typeof preview.senior_nav_usd !== "bigint") {
    throw new Error("The vault returned an unknown epoch outcome.");
  }
  return preview;
}

import {
  assets, contracts, feeds, outcomes, symbols, valuations, type Balances, type BasketRow,
  type Pending, type Protocol, type Snapshot,
} from "./model.ts";
import { address, integer, oracleAsset, read, value } from "./rpc.ts";
import { ONE_SHARE, USD } from "./units.ts";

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
        [feed, await value<boolean>(stressOracle, "is_live", oracleAsset(feed))] as const)),
    ]);

  const { accepted, min_obs_ts } = snapshot.value;
  if (basket.length !== symbols.length || !valuations[status] || totalShares <= 0n ||
      symbols.some((sym, i) => basket[i].token !== tokens[sym] || basket[i].token_decimals !== USD)) {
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
      if (!item) throw new Error("The faucet does not match this basket.");
      return item.amount;
    }),
  };
}

export async function readBalances(user: string): Promise<Balances> {
  const owner = address(user);
  const [eusd, shares, wrapper, collateral, claims] = await Promise.all([
    value<bigint>(vault, "balance", owner),
    value<bigint>(vault, "shares_of", owner),
    value<bigint>(weUsd, "balance", owner).then(async wrapped => ({
      wrapped, underlying: await value<bigint>(weUsd, "convert_to_assets", integer(wrapped)),
    })),
    Promise.all(symbols.map(sym => value<bigint>(tokens[sym], "balance", owner))),
    Promise.all(symbols.map(sym => value<bigint>(vault, "claim_of", owner, address(tokens[sym])))),
  ]);
  return { address: user, eusd, shares, ...wrapper, collateral, claims };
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

export function readMarket() {
  return Promise.all(symbols.map(sym =>
    value<Reading>(stressOracle, "lastprice", oracleAsset(assets[sym].feed))));
}

// Ask the vault to evaluate its own freshness, median and breaker rules.
// This read runs through simulateTransaction without submitting the rebase.
export async function previewSync() {
  return outcomes[await value<number>(vault, "sync_rebase")];
}

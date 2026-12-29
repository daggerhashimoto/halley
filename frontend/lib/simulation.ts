import { legacy, symbols, type Balances, type Outcome, type Protocol, type SymbolName } from "./model.ts";
import type { PriceRule, Reading, readRisk, TrancheState } from "./read.ts";
import {
  assetsFor, tokenValue, DOLLAR, ONE_SHARE, parseUnits, portfolioValue, projectReserve, projectSplit, weight,
} from "./units.ts";

export type Target = "all" | "stocks" | "stables" | SymbolName;
export type Scenario = { target: Target; move: number };
export const examples = legacy ? [
  { label: "Stocks fall", target: "stocks", move: -25, icon: "crash" },
  { label: "Bond gains", target: "tCETES", move: 1, icon: "bank" },
  { label: "Whole basket", target: "all", move: -20, icon: "layers" },
] as const : [
  { label: "Credit dips", target: "deJAAA", move: -3, icon: "layers" },
  { label: "T-bills gain", target: "deJTRSY", move: 1, icon: "bank" },
  { label: "Peso falls", target: "CETES", move: -5, icon: "crash" },
  { label: "Gold rises", target: "XAUM", move: 8, icon: "up" },
] as const;

export function targets(target: Target): readonly SymbolName[] {
  if (target === "all") return symbols;
  if (target === "stocks") return ["tAAPL", "tNVDA"];
  if (target === "stables") return ["tUSDC", "tEURC"];
  return [target];
}

// The reserve keeps the same quantities and share count. Only the selected
// prices change. The same rounded prices are used for loose tokens and claims.
export function previewBasket(vault: Protocol, scenario: Scenario, stake = 100n * DOLLAR) {
  // The frozen reserve can differ from live quantities. A zero-percent move
  // must reproduce the starting value before we can attribute a gain or loss.
  if (vault.supply <= 0n || vault.totalShares <= 0n ||
      vault.basket.some(row => tokenValue(row.pool_balance, row) !== row.value_usd) ||
      vault.basket.reduce((sum, row) => sum + row.value_usd, 0n) !== vault.supply) return null;
  const selected = targets(scenario.target);
  const indexes = selected.map(symbol => symbols.indexOf(symbol));
  if (indexes.some(i => i < 0)) return null;
  const { supply, prices } = projectReserve(vault.basket, indexes, scenario.move);
  const affected = indexes.reduce((sum, i) => sum + vault.basket[i].value_usd, 0n);
  const basket = vault.basket.map((row, i) => ({
    token_decimals: row.token_decimals, price_usd: prices[i], value_usd: tokenValue(row.pool_balance, row, prices[i]),
  }));
  const future = { supply, totalShares: vault.totalShares };
  return {
    ...future, basket, selected, stake, rate: assetsFor(ONE_SHARE, future),
    share: weight(affected, vault.supply),
    change: supply < vault.supply ? -weight(vault.supply - supply, vault.supply) : weight(supply - vault.supply, vault.supply),
    example: stake * supply / vault.supply,
  };
}

export type BasketPreview = NonNullable<ReturnType<typeof previewBasket>>;

function projectedPool(vault: Protocol, pool: TrancheState, future: BasketPreview) {
  if (!pool.total_senior_shares || !pool.total_junior_shares ||
      vault.rate !== pool.current_weusd_rate || assetsFor(pool.weusd_balance, vault) !== pool.total_nav_usd ||
      pool.eff_senior_nav_usd + pool.junior_nav_usd !== pool.total_nav_usd ||
      pool.eff_senior_nav_usd !== (pool.senior_nav_usd > pool.total_nav_usd ? pool.total_nav_usd : pool.senior_nav_usd)) {
    return null;
  }
  return projectSplit(assetsFor(pool.weusd_balance, future), pool.senior_nav_usd, 0);
}

// Equal starting market values, without depositing new collateral into the pool.
// A zero-valued side cannot represent a positive example position.
export function compareTokens(vault: Protocol, pool: TrancheState, future: BasketPreview) {
  const split = projectedPool(vault, pool, future);
  if (!split) return null;
  const scale = (before: bigint, after: bigint) => before > 0n ? future.stake * after / before : null;
  return {
    eUSD: future.example, weUSD: future.example,
    sUSD: scale(pool.eff_senior_nav_usd, split.senior),
    xBASKET: scale(pool.junior_nav_usd, split.junior),
  };
}

// Price positions before epoch settlement, matching the tranche vault's
// convert_to_assets and senior_value. Don't blend incompatible ledger reads.
export function previewWallet(vault: Protocol, balances: Balances, risk: Awaited<ReturnType<typeof readRisk>>,
  future: BasketPreview) {
  const { account, value: pool } = risk;
  const split = projectedPool(vault, pool, future);
  if (!account || !split ||
      assetsFor(balances.shares, vault) !== balances.eusd ||
      assetsFor(balances.wrapped, vault) !== balances.underlying ||
      account.shares * pool.eff_senior_nav_usd / pool.total_senior_shares !== account.senior) return null;
  const currentJunior = account.junior * pool.junior_nav_usd / pool.total_junior_shares;
  const now = portfolioValue(balances, vault.basket, account.senior, currentJunior);
  const eusd = assetsFor(balances.shares, future);
  const underlying = assetsFor(balances.wrapped, future);
  const senior = account.shares * split.senior / pool.total_senior_shares;
  const junior = account.junior * split.junior / pool.total_junior_shares;
  const after = portfolioValue({ ...balances, eusd, underlying }, future.basket, senior, junior);
  // A wallet can hold very different weights from the reserve. Show each
  // token at its own price, keeping unclaimed tokens separate from spendable ones.
  const items = (amounts: bigint[]) => amounts.flatMap((amount, i) => amount > 0n ? [{
    symbol: symbols[i], amount,
    now: tokenValue(amount, vault.basket[i]),
    after: tokenValue(amount, future.basket[i]),
  }] : []);
  const holdings = [
    { label: "eUSD", held: balances.shares > 0n, now: balances.eusd, after: eusd },
    { label: "weUSD", held: balances.wrapped > 0n, now: balances.underlying, after: underlying },
    { label: "sUSD", held: account.shares > 0n, now: account.senior, after: senior },
    { label: "xBASKET", held: account.junior > 0n, now: currentJunior, after: junior },
    { label: "Basket tokens", held: balances.collateral.some(n => n > 0n), now: now.collateral, after: after.collateral,
      items: items(balances.collateral) },
    { label: "Claims", held: balances.claims.some(n => n > 0n), now: now.claims, after: after.claims,
      items: items(balances.claims) },
  ] as const;
  return { now: now.total, after: after.total, holdings: holdings.filter(row => row.held) };
}

export function largestEffect(wallet: NonNullable<ReturnType<typeof previewWallet>>) {
  let largest: { token: string; claim: boolean; value: bigint } | undefined;
  for (const holding of wallet.holdings) {
    for (const row of "items" in holding ? holding.items : [holding]) {
      const value = row.now > row.after ? row.now - row.after : row.after - row.now;
      if (value > (largest?.value ?? 0n)) {
        largest = { token: "symbol" in row ? row.symbol : row.label, claim: holding.label === "Claims", value };
      }
    }
  }
  return largest;
}

export const syncExplanation: Record<Outcome, string> = {
  Applied: "The vault would accept the checked prices and recalculate eUSD balances.",
  Partial: "The vault would keep the last accepted price for at least one asset and update the others where possible.",
  Tripped: "The vault would keep its last prices. Risk split deposits and xBASKET withdrawals would pause until a later sync restores live prices.",
};

// Match oracle.rs and the strict comparison in math::deviates_beyond.
// A sync can also trip on the aggregate NAV check. Only the contract
// preview determines whether the full set of readings can be accepted.
export const confirmationDelay = 15n * 60n;

export function priceBreaches(accepted: bigint[], proposed: (bigint | null)[], rules: PriceRule[]) {
  return symbols.flatMap((symbol, i) => {
    const before = accepted[i], after = proposed[i], rule = rules[i];
    if (before <= 0n || after == null || !rule) return [];
    const difference = after >= before ? after - before : before - after;
    const outside = after < rule.min_price_usd || after > rule.max_price_usd;
    const limit = BigInt(rule.max_deviation_bps);
    if (!outside && difference * 10_000n <= before * limit) return [];
    const rounded = (difference * 10_000n + before / 2n) / before;
    return [{ symbol, limit, outside, bps: after < before ? -rounded : rounded }];
  });
}

// Testnet's stress feed uses 14 decimals and the vault uses 7. The actual
// oracle rounds its cumulative multiplier and the vault can use a median.
// This estimate is for the editor only, never a quote or a transaction limit.
export function estimatePriceEdit(readings: Reading[], target: Target, signedBps: number) {
  const scale = 10_000n + BigInt(signedBps);
  const selected = targets(target);
  return symbols.map((symbol, i) => {
    const reading = readings[i];
    return selected.includes(symbol) && reading ? reading.price * scale / (10_000n * DOLLAR) : null;
  });
}

// Decimal percent and integer basis points are two views of one argument.
export function shockBps(input: string, unit: "%" | "bps") {
  if (unit === "bps" && !/^\d+$/.test(input)) return null;
  const bps = parseUnits(input, unit === "%" ? 2 : 0);
  return bps && bps <= 9900n ? Number(bps) : null;
}

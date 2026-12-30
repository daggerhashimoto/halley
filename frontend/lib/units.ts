import type { Balances, BasketRow, Protocol } from "./model.ts";

export const USD = 7;
export const SHARES = 13;
export const ONE_SHARE = 10_000_000_000_000n;
export const MAX_I128 = (1n << 127n) - 1n;

// A decimal string is the only path from the form to a contract amount.
export function parseUnits(input: string, decimals: number): bigint | null {
  const value = input.trim();
  if (value.length > 55 || !/^(?:\d+\.?\d*|\.\d+)$/.test(value)) return null;
  const [integer, fraction = ""] = value.split(".");
  if (fraction.length > decimals) return null;
  const result = BigInt(integer + fraction.padEnd(decimals, "0"));
  return result > MAX_I128 ? null : result;
}

export function formatUnits(
  value: bigint,
  decimals = USD,
  maxDigits = decimals,
  minDigits = 0,
  grouped = true,
) {
  const positive = value < 0n ? -value : value;
  const digits = Math.min(maxDigits, decimals);
  const divisor = 10n ** BigInt(decimals - digits);
  const rounded = (positive + divisor / 2n) / divisor;
  const units = 10n ** BigInt(digits);
  const integer = (rounded / units).toString();
  const fraction = (rounded % units).toString().padStart(digits, "0").replace(/0+$/, "").padEnd(minDigits, "0");
  const whole = grouped ? integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : integer;
  return (value < 0n ? "−" : "") + whole + (fraction ? "." + fraction : "");
}

export function inputUnits(value: bigint, decimals: number) {
  return formatUnits(value, decimals, decimals, 0, false);
}

export function money(value: bigint, digits = 2) {
  return "$" + formatUnits(value, USD, digits, digits);
}

export function weight(value: bigint, total: bigint) {
  return total === 0n ? 0 : Number((value * 1_000_000n + total / 2n) / total) / 10_000;
}

export function shortId(value: string) {
  return value.slice(0, 5) + "…" + value.slice(-5);
}

export function utc(seconds: bigint | number) {
  const iso = new Date(Number(seconds) * 1000).toISOString();
  return iso.slice(0, 10) + " · " + iso.slice(11, 19) + " UTC";
}

export type SharePrice = { supply: bigint; totalShares: bigint };

export function assetsFor(shares: bigint, vault: SharePrice) {
  return shares * vault.supply / vault.totalShares;
}

// redeem_amount rounds up, wrap_amount rounds down. Both take every share
// for the full nominal balance, even when floor rounding hid a remainder.
export function sharesFor(
  amount: bigint,
  vault: SharePrice,
  mode: "mint" | "redeem" | "wrap",
  owner?: { eusd: bigint; shares: bigint } | null,
) {
  if (amount <= 0n || vault.supply === 0n) return 0n;
  if (mode !== "mint" && amount === owner?.eusd) return owner.shares;
  const extra = mode === "wrap" ? 0n : vault.supply - 1n;
  return (amount * vault.totalShares + extra) / vault.supply;
}

// Instant display during the RPC round trip. Only the contract preview can be signed.
export function estimateBasket(pools: bigint[], shares: bigint, total: bigint, mint: boolean) {
  if (shares <= 0n || total <= 0n || shares > (mint ? MAX_I128 - total : total)) return;
  const extra = mint ? total - 1n : 0n;
  const amounts = pools.map(pool => (pool * shares + extra) / total);
  if (amounts.every(n => n <= MAX_I128)) return amounts;
}

// ceil(pool * shares / total) <= held iff shares <= floor(held * total / pool).
export function maxMintable(pools: bigint[], balances: bigint[], total: bigint) {
  if (!pools.length || pools.length !== balances.length || pools.includes(0n)) return 0n;
  return pools.reduce((limit, pool, i) => {
    const available = balances[i] * total / pool;
    return available < limit ? available : limit;
  }, MAX_I128 - total);
}

export function mintCapacity(vault: Protocol, amounts: bigint[]) {
  const pools = vault.basket.map(row => row.pool_balance);
  const shares = maxMintable(pools, amounts, vault.totalShares);
  const limiting = pools.findIndex((pool, i) => pool > 0n && amounts[i] * vault.totalShares / pool === shares);
  return { shares, amount: assetsFor(shares, vault), limiting };
}

// Apply the rounded deposits before pricing the new share supply, like
// mint_shares. Subtract the token quantities first, not rounded dollar totals.
export function mintChanges(vault: Protocol, balances: Balances, shares: bigint, deposits: bigint[]) {
  const remaining = balances.collateral.map((held, i) => held - deposits[i]);
  if (remaining.some(n => n < 0n)) return;
  const supply = basketValue(vault.basket.map((row, i) => row.pool_balance + deposits[i]), vault.basket);
  const next = { supply, totalShares: vault.totalShares + shares };
  return {
    collateral: basketValue(remaining, vault.basket),
    eusd: assetsFor(balances.shares + shares, next),
    underlying: assetsFor(balances.wrapped, next),
  };
}

// Allocate the moved pool using the supplied claim, including any modeled settlement.
export function projectSplit(nav: bigint, claim: bigint, percent: number) {
  const total = nav * BigInt(100 + percent) / 100n;
  const senior = total < claim ? total : claim;
  return { total, senior, junior: total - senior };
}

export const DOLLAR = 10_000_000n;

export function summarize(value: bigint, decimals = USD, digits = 4) {
  if (value > 0n && value < 10n ** BigInt(decimals - digits)) return "<" + formatUnits(1n, digits);
  return formatUnits(value, decimals, digits);
}

// Use a little more precision for fractions of expensive assets like XAUM.
// This is display-only. Inputs, transaction limits and receipts retain raw units.
export function quantity(value: bigint, decimals = USD) {
  const magnitude = value < 0n ? -value : value;
  const digits = Math.min(decimals, magnitude * 100n < 10n ** BigInt(decimals) ? 6 : 4);
  return (value < 0n ? "−" : "") + summarize(magnitude, decimals, digits);
}

// Unwrapping releases shares even when their current eUSD value rounds below one stroop.
export function wrapOutput(
  shares: bigint,
  vault: SharePrice,
  unwrap: boolean,
  exact = false,
  names: { eUSD: string; weUSD: string } = { eUSD: "eUSD", weUSD: "weUSD" },
) {
  const value = unwrap ? assetsFor(shares, vault) : shares;
  if (shares > 0n && !value) return "<0.0000001 " + names.eUSD;
  const amount = (exact ? formatUnits : quantity)(value, unwrap ? USD : SHARES);
  const approximate = !exact && !amount.startsWith("<");
  return (approximate ? "≈ " : "") + amount + " " + (unwrap ? names.eUSD : names.weUSD);
}

// A pack worth $100 can mint a fraction of a cent less after per-token
// rounding. Max still fills the precise limit, even when the estimate says ≈ 100.
export function mintEstimate(value: bigint, decimals = USD) {
  const amount = value < 10n ** BigInt(decimals) ? quantity(value, decimals) : formatUnits(value, decimals, 2);
  return amount.startsWith("<") || amount === formatUnits(value, decimals) ? amount : "≈ " + amount;
}

export function price(value: bigint) {
  if (value > 0n && value < 10n) return "<$0.000001";
  const digits = value < 1000n ? 6 : value < 2n * DOLLAR ? 4 : 2;
  return "$" + formatUnits(value, USD, digits, 2);
}

type PricedToken = Pick<BasketRow, "price_usd" | "token_decimals">;

// Same floor per token as elastic-vault::math::usd_value. Only USD uses 7 decimals.
export function tokenValue(amount: bigint, row: PricedToken, price = row.price_usd) {
  return amount * price / (10n ** BigInt(row.token_decimals));
}

export function basketValue(amounts: bigint[], basket: PricedToken[]) {
  return amounts.reduce((sum, amount, i) => sum + tokenValue(amount, basket[i]), 0n);
}

// Local price scenario at fixed quantities, before oracle filters or breaker checks.
export function projectReserve(basket: (PricedToken & { pool_balance: bigint })[], target: number | number[], percent: number) {
  const selected = (i: number) => typeof target === "number" ? target < 0 || target === i : target.includes(i);
  const prices = basket.map((row, i) => selected(i)
    ? row.price_usd * BigInt(100 + percent) / 100n : row.price_usd);
  const supply = prices.reduce((sum, p, i) => sum + tokenValue(basket[i].pool_balance, basket[i], p), 0n);
  return { prices, supply };
}

export function portfolioValue(
  wallet: Pick<Balances, "eusd" | "underlying" | "collateral" | "claims">,
  basket: PricedToken[],
  senior: bigint,
  junior: bigint,
) {
  // Only the wrapper's underlying value goes into the sum, never the share count.
  const positions = wallet.eusd + wallet.underlying + senior + junior;
  const collateral = basketValue(wallet.collateral, basket);
  const claims = basketValue(wallet.claims, basket);
  return { positions, collateral, claims, total: positions + collateral + claims };
}

export function dollarValue(value: bigint) {
  return value > 0n && value < DOLLAR / 100n ? "<$0.01" : money(value);
}

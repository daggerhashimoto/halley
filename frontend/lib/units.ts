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

// ceil(pool * shares / total) <= held iff shares <= floor(held * total / pool).
export function maxMintable(pools: bigint[], balances: bigint[], total: bigint) {
  if (!pools.length || pools.length !== balances.length || pools.includes(0n)) return 0n;
  return pools.reduce((limit, pool, i) => {
    const available = balances[i] * total / pool;
    return available < limit ? available : limit;
  }, MAX_I128 - total);
}

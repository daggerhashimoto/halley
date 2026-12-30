import type { Balances, Protocol, ZapTarget } from "./model.ts";
import type { readRisk } from "./read.ts";
import { vaults, type VaultId } from "./vaults.ts";
import { assetsFor, dollarValue, DOLLAR, formatUnits, ONE_SHARE, quantity, SHARES, USD } from "./units.ts";

export type RiskBalances = Awaited<ReturnType<typeof readRisk>>;
export type Holding = {
  token: ZapTarget;
  amount: bigint;
  decimals: number;
  value: bigint;
  units: bigint;
  rate: bigint;
};

// Keep the underlying share count even when the displayed balance rounds to zero.
export function holdings(vault: Protocol, balances: Balances, risk?: RiskBalances): Holding[] {
  const rows: Holding[] = [];
  if (balances.shares) rows.push({
    token: "eUSD", amount: balances.eusd, decimals: USD, value: balances.eusd,
    units: balances.shares, rate: vault.rate,
  });
  if (balances.wrapped) rows.push({
    token: "weUSD", amount: balances.wrapped, decimals: SHARES, value: balances.underlying,
    units: balances.wrapped, rate: vault.rate,
  });
  const account = risk?.account;
  const pool = risk?.value;
  if (account && pool) {
    if (account.shares) rows.push({
      token: "sUSD", amount: account.senior, decimals: USD, value: account.senior,
      units: account.shares, rate: pool.eff_senior_nav_usd * ONE_SHARE / pool.total_senior_shares,
    });
    if (account.junior) rows.push({
      token: "xBASKET", amount: account.junior, decimals: SHARES,
      value: account.junior * pool.junior_nav_usd / pool.total_junior_shares,
      units: account.junior, rate: pool.junior_nav_usd * ONE_SHARE / pool.total_junior_shares,
    });
  }
  return rows;
}

export const cent = DOLLAR / 100n;

// A whole position can become worth very little if the pool loses backing.
// Keep it in the main list, even at zero. Only group residual units.
export function isSmall(row: Holding) {
  return row.value < cent && row.units < ONE_SHARE / 100n;
}

export function consistent(vault: Protocol, balances: Balances, { account, value: pool }: RiskBalances) {
  return !!account && assetsFor(balances.shares, vault) === balances.eusd &&
    assetsFor(balances.wrapped, vault) === balances.underlying &&
    assetsFor(pool.weusd_balance, vault) === pool.total_nav_usd &&
    account.shares * pool.eff_senior_nav_usd / pool.total_senior_shares === account.senior;
}

export type PortfolioAccount = {
  vault: Protocol | null;
  balances: Balances | null;
  risk: RiskBalances | null;
};
export type PortfolioAccounts = Partial<Record<VaultId, PortfolioAccount>>;

// Only position values belong in this number. A wallet can use the very same
// USDC and collateral in several vaults and those assets are still uninvested.
export function combinedPortfolio(accounts: PortfolioAccounts, address: string) {
  const groups = vaults.map(config => {
    const entry = accounts[config.id];
    const vault = entry?.vault?.vaultId === config.id ? entry.vault : null;
    const balances = vault && entry?.balances?.address === address ? entry.balances : null;
    const risk = balances && entry?.risk?.account ? entry.risk : null;
    const rows = vault && balances ? holdings(vault, balances, risk ?? undefined) : [];
    const mismatch = !!(vault && balances && risk && !consistent(vault, balances, risk));
    const total = risk && !mismatch ? rows.reduce((sum, row) => sum + row.value, 0n) : undefined;
    return { config, vault, balances, risk, rows, mismatch, total };
  });
  const positions = groups.flatMap(group => group.rows);
  const total = groups.every(group => group.total !== undefined)
    ? positions.reduce((sum, row) => sum + row.value, 0n) : undefined;
  return { groups, positions, total };
}

export function displayBalance(value: bigint, decimals = USD) {
  const unit = 10n ** BigInt(decimals);
  if (value > 0n && value < unit / 100n) return "<0.01";
  return value < unit ? quantity(value, decimals) : formatUnits(value, decimals, 2);
}

export function positionValue(rows: Holding[], total: bigint) {
  // A single share unit can convert to less than one USD stroop. An actually
  // depleted tranche, on the other hand, really is worth zero.
  return !total && rows.some(row => row.units && row.rate) ? "<$0.01" : dollarValue(total);
}

export function displayCash(value: bigint) {
  return value > 0n && value < cent ? "<0.01" : formatUnits(value, USD, 2, 2);
}

export function percentOf(part: bigint, total: bigint) {
  if (!total) return "—";
  const bps = (part * 10_000n + total / 2n) / total;
  if (!bps && part) return "<0.01%";
  if (bps === 10_000n && part < total) return ">99.99%";
  return formatUnits(bps, 2) + "%";
}

import type { TrancheState } from "./read.ts";
import { type Action, type Receipt, type epochs } from "./model.ts";
import { defaultVault, type VaultConfig } from "./vaults.ts";
import { assetsFor, DOLLAR, formatUnits, projectSplit, quantity, type SharePrice } from "./units.ts";

export function epochExplanationFor(cfg: VaultConfig = defaultVault): Record<(typeof epochs)[number], string> {
  const { sUSD, xBASKET } = cfg.tokens;
  return {
    "Positive rebase": `Part of the pool’s gain goes to ${sUSD}. The rest stays with ${xBASKET}.`,
    Buffered: `The pool covers the ${sUSD} claim. It stays unchanged this time, and ${xBASKET} holds the rest.`,
    Shortfall: `The pool can’t cover the full ${sUSD} claim. ${xBASKET} has no backing left, and ${sUSD} is worth less than its claim.`,
  };
}

export const epochExplanation: Record<(typeof epochs)[number], string> = epochExplanationFor(defaultVault);

// These projections are educational. Orders always use the contract's preview.
export const exampleStake = 10n * DOLLAR;
export type Position = "sUSD" | "xBASKET";

export function riskMintToken(item: Action | Receipt): Position | undefined {
  if (item.method === "mint_senior") return "sUSD";
  if (item.method === "mint_junior") return "xBASKET";
  if (item.method !== "zap_in") return;
  const token = "target" in item ? item.target : item.token;
  if (token === "sUSD" || token === "xBASKET") return token;
}

// A rounded bound must not advertise a lower spending cap or a higher minimum.
export function displayBound(value: bigint, decimals: number, side: "max" | "min") {
  const cent = 10n ** BigInt(decimals - 2);
  const rounded = (value + (side === "max" ? cent - 1n : 0n)) / cent * cent;
  return formatUnits(value < cent ? value : rounded, decimals);
}

// Mirror tranche-vault's senior_yield and payable_senior_yield. Only a rise
// above the paid high counts. A partial payment advances the mark in whole
// rate units, so it may be a few stroops below the available headroom.
export function settlement(
  pool: Pick<TrancheState, "senior_nav_usd" | "hwm_rate">,
  rate: bigint, backing: bigint, cfg: VaultConfig = defaultVault,
) {
  const { senior_nav_usd: claim, hwm_rate: high } = pool;
  const eligible = (next: bigint) => next > high && high > 0n
    ? claim * (next - high) * BigInt(cfg.seniorShare) / (high * 100n) : 0n;
  const owed = eligible(rate);
  const room = backing * 100n / BigInt(cfg.settlementCoverage) - claim;
  if (!owed || room <= 0n) return { owed, paid: 0n, high };
  const mark = owed <= room ? rate : high + (rate - high) * room / owed;
  const paid = eligible(mark);
  return { owed, paid, high: paid ? mark : high };
}

function proportional(stake: bigint, after: bigint, before: bigint) {
  // An existing dollar position is impossible in a side that's worth zero.
  return before > 0n ? stake * after / before : null;
}

export function compareHoldings(pool: TrancheState, move: number, settle = false, cfg: VaultConfig = defaultVault) {
  const { total_nav_usd: nav, senior_nav_usd: claim } = pool;
  const scale = BigInt(100 + move);
  const rate = pool.current_weusd_rate * scale / 100n;
  const { owed, paid } = settle ? settlement(pool, rate, nav * scale / 100n, cfg) : { owed: 0n, paid: 0n };
  const after = projectSplit(nav, claim + paid, move);
  return {
    after, owed, paid, rate,
    sUSD: proportional(exampleStake, after.senior, pool.eff_senior_nav_usd),
    weUSD: pool.current_weusd_rate > 0n ? exampleStake * scale / 100n : null,
    xBASKET: proportional(exampleStake, after.junior, pool.junior_nav_usd),
  };
}

// First whole percentage drop that exceeds the value held by xBASKET.
export function firstSeniorLoss(pool: TrancheState) {
  if (pool.eff_senior_nav_usd <= 0n || pool.total_nav_usd <= pool.junior_nav_usd) return null;
  return -Number(pool.junior_nav_usd * 100n / pool.total_nav_usd + 1n);
}

export function depositImpact(
  pool: TrancheState,
  vault: SharePrice,
  token: Position,
  amount: bigint,
  output: bigint,
  move: number,
  cfg: VaultConfig = defaultVault,
) {
  const deposit = assetsFor(amount, vault);
  const senior = token === "sUSD";
  // Only a junior deposit can add backing for the entry settlement.
  const entry = settlement(pool, pool.current_weusd_rate, pool.total_nav_usd + (senior ? 0n : deposit), cfg);
  const claim = pool.senior_nav_usd + entry.paid + (senior ? deposit : 0n);
  const total = assetsFor(pool.weusd_balance + amount, vault);
  const before = projectSplit(total, claim, 0);
  // Each scenario starts with just this deposit. Settle the hypothetical
  // move against the new claim and high, without paying pre-entry gains twice.
  const factor = BigInt(100 + move);
  const updated = { ...pool, senior_nav_usd: claim, hwm_rate: entry.high };
  const { paid } = settlement(updated, pool.current_weusd_rate * factor / 100n, total * factor / 100n, cfg);
  const after = projectSplit(total, claim + paid, move);
  const outstanding = (senior ? pool.total_senior_shares : pool.total_junior_shares) + output;
  const currentValue = (senior ? before.senior : before.junior) * output / outstanding;
  const value = (senior ? after.senior : after.junior) * output / outstanding;
  return { deposit, before, after, currentValue, value, paid };
}

export function positionAmount(amount: bigint, decimals: number) {
  return amount > 0n && amount < 10n ** BigInt(decimals - 2) ? quantity(amount, decimals) :
    formatUnits(amount, decimals, 2);
}

export function tradePause(pool: TrancheState, token: Position, mint: boolean, cfg: VaultConfig = defaultVault) {
  const { sUSD, xBASKET } = cfg.tokens;
  const junior = token === "xBASKET";
  if ((mint || junior) && pool.underlying_status !== 0) {
    return `The basket valuation is on hold. Only ${sUSD} redemptions can proceed until prices are live.`;
  }
  if (junior && !pool.junior_nav_usd) {
    return `${xBASKET} has no remaining backing. The pool has to recover above the ${sUSD} claim before ${xBASKET} has value again.`;
  }
  if (!mint && !junior && !pool.eff_senior_nav_usd) {
    return `The pool has no remaining value to return for ${sUSD}.`;
  }
  const { owed, paid } = settlement(pool, pool.current_weusd_rate, pool.total_nav_usd, cfg);
  if (mint && !junior && !pool.mint_senior_allowed) {
    return owed > paid ? `The pool needs more backing to settle gains owed to ${sUSD} before new ${sUSD} can be issued.` :
      `The pool needs more backing before it can issue ${sUSD}. New deposits must leave at least ${cfg.coverage}% coverage.`;
  }
  if (!mint && junior && !pool.redeem_junior_allowed) {
    return `The pool needs more backing before anyone can redeem ${xBASKET}. A withdrawal must leave at least ${cfg.coverage}% coverage, including gains owed to ${sUSD}.`;
  }
}

import type { TrancheState } from "./read.ts";
import { coverage, settlementCoverage, seniorShare, type epochs } from "./model.ts";
import { assetsFor, DOLLAR, projectSplit, type SharePrice } from "./units.ts";

export const epochExplanation: Record<(typeof epochs)[number], string> = {
  "Positive rebase": "Part of the pool’s gain goes to sUSD. The rest stays with xBASKET.",
  Buffered: "The pool covers the sUSD claim. It stays unchanged this time, and xBASKET holds the rest.",
  Shortfall: "The pool can’t cover the full sUSD claim. xBASKET has no backing left, and sUSD is worth less than its claim.",
};

// These projections are educational. Orders always use the contract's preview.
export const exampleStake = 10n * DOLLAR;
export type Position = "sUSD" | "xBASKET";

// Mirror tranche-vault's senior_yield and payable_senior_yield. Only a rise
// above the paid high counts. A partial payment advances the mark in whole
// rate units, so it may be a few stroops below the available headroom.
export function settlement(pool: TrancheState, rate: bigint, backing: bigint) {
  const { senior_nav_usd: claim, hwm_rate: high } = pool;
  const eligible = (next: bigint) => next > high && high > 0n ? claim * (next - high) * BigInt(seniorShare) / (high * 100n) : 0n;
  const owed = eligible(rate);
  const room = backing * 100n / BigInt(settlementCoverage) - claim;
  if (!owed || room <= 0n) return { owed, paid: 0n };
  const mark = high + (rate - high) * room / owed;
  return { owed, paid: owed <= room ? owed : eligible(mark) };
}

function proportional(stake: bigint, after: bigint, before: bigint) {
  // An existing dollar position is impossible in a side that's worth zero.
  return before > 0n ? stake * after / before : null;
}

export function compareHoldings(pool: TrancheState, move: number, settle = false) {
  const { total_nav_usd: nav, senior_nav_usd: claim } = pool;
  const scale = BigInt(100 + move);
  const rate = pool.current_weusd_rate * scale / 100n;
  const { owed, paid } = settle ? settlement(pool, rate, nav * scale / 100n) : { owed: 0n, paid: 0n };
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

export function depositImpact(pool: TrancheState, vault: SharePrice, token: Position,
  amount: bigint, output: bigint, move: number) {
  const deposit = assetsFor(amount, vault);
  const senior = token === "sUSD";
  // Tranche trades settle eligible gains first, using the incoming backing.
  const { paid } = settlement(pool, pool.current_weusd_rate, pool.total_nav_usd + deposit);
  const claim = pool.senior_nav_usd + paid + (senior ? deposit : 0n);
  const total = assetsFor(pool.weusd_balance + amount, vault);
  const before = projectSplit(total, claim, 0);
  const after = projectSplit(total, claim, move);
  const outstanding = (senior ? pool.total_senior_shares : pool.total_junior_shares) + output;
  const currentValue = (senior ? before.senior : before.junior) * output / outstanding;
  const value = (senior ? after.senior : after.junior) * output / outstanding;
  return { deposit, before, after, currentValue, value };
}

export function tradePause(pool: TrancheState, token: Position, mint: boolean) {
  const junior = token === "xBASKET";
  if ((mint || junior) && pool.underlying_status !== 0) {
    return "The basket valuation is on hold. Only sUSD redemptions can proceed until prices are live.";
  }
  if (junior && !pool.junior_nav_usd) {
    return "xBASKET has no remaining backing. The pool has to recover above the sUSD claim before xBASKET has value again.";
  }
  if (!mint && !junior && !pool.eff_senior_nav_usd) {
    return "The pool has no remaining value to return for sUSD.";
  }
  const { owed, paid } = settlement(pool, pool.current_weusd_rate, pool.total_nav_usd);
  if (mint && !junior && !pool.mint_senior_allowed) {
    return owed > paid ? "The pool needs more backing to settle gains owed to sUSD before new sUSD can be issued." :
      "The pool needs more backing before it can issue sUSD. New deposits must leave at least " + coverage + "% coverage.";
  }
  if (!mint && junior && !pool.redeem_junior_allowed) {
    return "The pool needs more backing before anyone can redeem xBASKET. A withdrawal must leave at least " + coverage + "% coverage, including gains owed to sUSD.";
  }
}

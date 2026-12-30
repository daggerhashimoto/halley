import { nativeToScVal } from "@stellar/stellar-sdk/base";
import type { ZapTarget } from "./model.ts";
import { defaultVault, type VaultConfig } from "./vaults.ts";
import { integer, valueFor } from "./rpc.ts";
import { ONE_SHARE } from "./units.ts";

export const targetCodes: Record<ZapTarget, number> = {
  eUSD: 0,
  weUSD: 1,
  sUSD: 2,
  xBASKET: 3,
};

export type ZapInQuote = {
  sharesOut: bigint;
  totalUsdcIn: bigint;
  usdcPerLeg: bigint[];
  assetsIn: bigint[];
  targetOut: bigint;
  maxUsdcIn: bigint;
  maxUsdcPerLeg: bigint[];
  minTargetOut: bigint;
  slippageBps: number;
};

export type ZapOutQuote = {
  source: ZapTarget;
  amountIn: bigint;
  eusdShares: bigint;
  assetsOut: bigint[];
  usdcPerLeg: bigint[];
  totalUsdcOut: bigint;
  minUsdcOut: bigint;
  minUsdcPerLeg: bigint[];
  slippageBps: number;
};

type RawZapInQuote = {
  total_usdc_in: bigint;
  usdc_per_leg: bigint[];
  assets_in: bigint[];
  target_out: bigint;
};

type RawZapOutQuote = {
  eusd_shares: bigint;
  assets_out: bigint[];
  usdc_per_leg: bigint[];
  total_usdc_out: bigint;
};

export function targetScVal(target: ZapTarget) {
  return nativeToScVal(targetCodes[target], { type: "u32" });
}

export async function previewZapIn(
  target: ZapTarget,
  sharesOut: bigint,
  cfg: VaultConfig = defaultVault,
): Promise<RawZapInQuote> {
  if (!cfg.zapper) throw new Error("Minting with USDC is unavailable in this vault.");
  const raw = await valueFor<RawZapInQuote>(
    cfg,
    cfg.zapper.contract,
    "preview_zap_in",
    targetScVal(target),
    integer(sharesOut),
  );
  if (
    typeof raw.total_usdc_in !== "bigint" || raw.total_usdc_in <= 0n ||
    typeof raw.target_out !== "bigint" || raw.target_out <= 0n ||
    !Array.isArray(raw.usdc_per_leg) || raw.usdc_per_leg.length !== cfg.symbols.length
  ) {
    throw new Error("Invalid USDC quote. Refresh and try again.");
  }
  return raw;
}

export async function previewZapOut(
  source: ZapTarget,
  amountIn: bigint,
  cfg: VaultConfig = defaultVault,
): Promise<RawZapOutQuote> {
  if (!cfg.zapper) throw new Error("Redeeming for USDC is unavailable in this vault.");
  const raw = await valueFor<RawZapOutQuote>(
    cfg,
    cfg.zapper.contract,
    "preview_zap_out",
    targetScVal(source),
    integer(amountIn),
  );
  if (
    typeof raw.total_usdc_out !== "bigint" || raw.total_usdc_out <= 0n ||
    typeof raw.eusd_shares !== "bigint" || raw.eusd_shares <= 0n ||
    !Array.isArray(raw.usdc_per_leg) || raw.usdc_per_leg.length !== cfg.symbols.length
  ) {
    throw new Error("Invalid USDC quote. Refresh and try again.");
  }
  return raw;
}

/**
 * Solves for the largest `sharesOut` whose quoted USDC cost + slippage headroom
 * fits inside `usdcBudget` using two on-chain `preview_zap_in` passes so exact
 * live pool depth and price impact are reflected with zero duplicated AMM math.
 */
export async function quoteZapInForUsdc(
  target: ZapTarget,
  usdcBudget: bigint,
  vaultRate: bigint,
  slippageBps: number,
  cfg: VaultConfig = defaultVault,
): Promise<ZapInQuote> {
  if (usdcBudget <= 0n) throw new Error("Enter a positive USDC amount.");
  if (vaultRate <= 0n) throw new Error("Vault rate unavailable.");

  // Reserve `slippageBps` headroom inside `usdcBudget` so Max never exceeds balance.
  const bps = BigInt(slippageBps);
  const spendTarget = (usdcBudget * 10_000n) / (10_000n + bps);
  if (spendTarget <= 0n) throw new Error("Enter a larger USDC amount.");

  // Pass 1: estimate shares from accepted vault NAV rate.
  let shares = (spendTarget * ONE_SHARE) / vaultRate;
  if (shares <= 0n) throw new Error(`Amount is too small to mint ${cfg.tokens.eUSD} shares.`);
  let q = await previewZapIn(target, shares, cfg);

  // Pass 2: refine proportionally against live pool prices + price impact.
  const refined = (shares * spendTarget) / q.total_usdc_in;
  if (refined > 0n && refined !== shares) {
    shares = refined;
    q = await previewZapIn(target, shares, cfg);
  }
  // Safety pass if price impact pushed the quote above the budget.
  if (q.total_usdc_in > usdcBudget) {
    const trimmed = (shares * usdcBudget) / q.total_usdc_in - 1n;
    if (trimmed <= 0n) throw new Error("Amount is too small after swap fees.");
    shares = trimmed;
    q = await previewZapIn(target, shares, cfg);
  }

  const buffered = (q.total_usdc_in * (10_000n + bps)) / 10_000n + 10n;
  const maxUsdcIn = buffered < usdcBudget ? buffered : usdcBudget;
  // Give each leg slightly wider individual headroom; the contract caps each
  // Aquarius pull to `min(max_i, remaining)` so global `maxUsdcIn` is exact.
  const maxUsdcPerLeg = q.usdc_per_leg.map(v => (v * (10_050n + bps)) / 10_000n + 100n);
  // `eUSD`/`weUSD` mint exact shares; `sUSD`/`xBASKET` run after ElasticVault ceil
  // rounding so allow at least 10 bps margin on sUSD and xBASKET.
  const targetMargin = BigInt(Math.max(slippageBps, 10));
  const minTargetOut = target === "eUSD" || target === "weUSD"
    ? shares
    : (q.target_out * (10_000n - targetMargin)) / 10_000n;

  return {
    sharesOut: shares,
    totalUsdcIn: q.total_usdc_in,
    usdcPerLeg: q.usdc_per_leg,
    assetsIn: q.assets_in,
    targetOut: q.target_out,
    maxUsdcIn,
    maxUsdcPerLeg,
    minTargetOut: minTargetOut > 0n ? minTargetOut : 1n,
    slippageBps,
  };
}

export async function quoteZapOut(
  source: ZapTarget,
  amountIn: bigint,
  slippageBps: number,
  cfg: VaultConfig = defaultVault,
): Promise<ZapOutQuote> {
  if (amountIn <= 0n) throw new Error("Enter a positive amount to sell.");
  const q = await previewZapOut(source, amountIn, cfg);
  const bps = BigInt(slippageBps);
  const minUsdcOut = (q.total_usdc_out * (10_000n - bps)) / 10_000n;
  const minUsdcPerLeg = q.usdc_per_leg.map(v => (v * (10_000n - bps - 50n)) / 10_000n);
  return {
    source,
    amountIn,
    eusdShares: q.eusd_shares,
    assetsOut: q.assets_out,
    usdcPerLeg: q.usdc_per_leg,
    totalUsdcOut: q.total_usdc_out,
    minUsdcOut: minUsdcOut > 0n ? minUsdcOut : 1n,
    minUsdcPerLeg: minUsdcPerLeg.map(v => (v > 0n ? v : 0n)),
    slippageBps,
  };
}

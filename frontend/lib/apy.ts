import { coverage, reference, seniorShare, settlementCoverage, type ZapTarget } from "./model.ts";
import { defaultVault, type VaultConfig } from "./vaults.ts";
import report from "../verification/all-weather-apy.json" with { type: "json" };

// Keep the launch study separate from wallet performance and mutable Testnet prices.
export function matchesStudy(assets: typeof reference.assets) {
  const weights: Record<string, number> = report.weights;
  return assets.length === Object.keys(weights).length &&
    new Set(assets.map(row => row.symbol)).size === assets.length &&
    assets.every(row => Math.round(weights[row.symbol] * 10_000) === row.targetBps) &&
    report.min_cr === coverage * 100 && report.rebase_cr === settlementCoverage * 100 &&
    report.senior_share === seniorShare * 100;
}

export const hasEstimates = matchesStudy(reference.assets);

export function hasEstimatesFor(cfg: VaultConfig = defaultVault) {
  return cfg.id === "all-weather" ? hasEstimates : !!cfg.estimate;
}

function returnValue(token: ZapTarget, cfg: VaultConfig = defaultVault): number {
  const est = cfg.estimate;
  if (!est) return 0;
  if (token === "eUSD" || token === "weUSD") return est.basketMean;
  if (token === "sUSD") return est.seniorMean;
  return est.juniorMed;
}

export function estimatedApy(token: ZapTarget, cfg: VaultConfig = defaultVault) {
  return returnValue(token, cfg).toFixed(2) + "%";
}

export function afterOneYear(token: ZapTarget, cfg: VaultConfig = defaultVault) {
  return (1000 + 10 * returnValue(token, cfg)).toLocaleString("en-US", {
    style: "currency", currency: "USD",
  });
}

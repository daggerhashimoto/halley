import { coverage, reference, seniorShare, settlementCoverage, type ZapTarget } from "./model.ts";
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

const returns: Record<ZapTarget, number> = {
  eUSD: report.mc.basket_mean,
  weUSD: report.mc.basket_mean,
  sUSD: report.mc.susd_mean,
  xBASKET: report.mc.j_med,
};

export function estimatedApy(token: ZapTarget) {
  return returns[token].toFixed(2) + "%";
}

export function afterOneYear(token: ZapTarget) {
  return (1000 + 10 * returns[token]).toLocaleString("en-US", {
    style: "currency", currency: "USD",
  });
}

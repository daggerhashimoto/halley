import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Keypair, scValToNative, StrKey } from "@stellar/stellar-sdk/base";
import manifest from "../../deployments/omnichain-tranched-testnet.json" with { type: "json" };
import { allWeatherVault, omnichainYieldVault, tokenLabel, vaults } from "../lib/vaults.ts";
import { afterOneYear, estimatedApy, hasEstimatesFor } from "../lib/apy.ts";
import { settlement } from "../lib/risk.ts";
import { contractCall } from "../lib/transactions.ts";
import { simulationError } from "../lib/rpc.ts";
import { DOLLAR, ONE_SHARE } from "../lib/units.ts";
import { zapTargets } from "../lib/model.ts";

const user = Keypair.random().publicKey();

test("Omnichain Yield client config matches the deployed tranched manifest", () => {
  const cfg = omnichainYieldVault;
  assert.equal(vaults.length, 2);
  assert.equal(cfg.id, "omnichain-yield");
  assert.deepEqual(cfg.symbols, ["hSUSDAI", "hSUSDE", "hSYRUPUSDC", "deJAAA"]);
  assert.equal(cfg.contracts.elasticVault, manifest.contracts.elasticVault);
  assert.equal(cfg.contracts.weUsd, manifest.contracts.hYield);
  assert.equal(cfg.riskSplit.trancheVault, manifest.contracts.trancheVault);
  assert.equal(cfg.riskSplit.xBasket, manifest.contracts.xYield);
  assert.equal(cfg.zapper?.contract, manifest.contracts.basketZapper);
  assert.equal(cfg.zapper?.usdc, manifest.contracts.usdc);
  assert.equal(cfg.contracts.crossChainRateOracle, manifest.contracts.oracles.crossChainRateOracle);
  assert.equal(cfg.contracts.stressOracle, manifest.contracts.oracles.stressOracle);
  assert.equal(cfg.contracts.basketFaucet, null);
  assert.equal(cfg.seniorShare, 75);
  assert.deepEqual(cfg.reference.assets.map(a => a.targetBps), [3000, 2500, 2500, 2000]);
  for (const sym of cfg.symbols) {
    assert.equal(cfg.contracts.tokens[sym], manifest.contracts.collateral[sym]);
    assert.ok(StrKey.isValidContract(cfg.contracts.tokens[sym]));
  }
  assert.equal(cfg.assets.hSYRUPUSDC.decimals, 6);
  assert.equal(cfg.assets.hSUSDAI.decimals, 8);
  assert.equal(cfg.assets.hSUSDE.decimals, 8);
  assert.equal(cfg.assets.deJAAA.decimals, 18);
});

test("tokenLabel maps canonical roles to Omnichain Yield tickers", () => {
  assert.equal(tokenLabel(omnichainYieldVault, "eUSD"), "hyUSD");
  assert.equal(tokenLabel(omnichainYieldVault, "weUSD"), "hYIELD");
  assert.equal(tokenLabel(omnichainYieldVault, "sUSD"), "syUSD");
  assert.equal(tokenLabel(omnichainYieldVault, "xBASKET"), "xYIELD");
  assert.equal(tokenLabel(omnichainYieldVault, "sUSD shares"), "syUSD shares");
  assert.equal(tokenLabel(allWeatherVault, "sUSD"), "sUSD");
});

test("every vault position has a distinct token glyph even without color", () => {
  const glyphs = new Set();
  for (const cfg of vaults) {
    for (const symbol of Object.values(cfg.tokens)) {
      const svg = readFileSync(new URL(`../public/tokens/velorum/${symbol}.svg`, import.meta.url), "utf8");
      const paths = [...svg.matchAll(/<path\b[^>]*\sd="([^"]+)"/g)].map(match => match[1]);
      assert.ok(paths.length > 0, symbol);
      const glyph = paths.join(" ");
      assert.ok(!glyphs.has(glyph), "duplicate glyph for " + symbol);
      glyphs.add(glyph);
    }
  }
});

test("Omnichain Yield uses 100% organic APY estimates and 75% senior yield share", () => {
  assert.ok(hasEstimatesFor(omnichainYieldVault));
  assert.deepEqual(zapTargets.map(t => estimatedApy(t, omnichainYieldVault)), ["5.71%", "5.71%", "4.28%", "11.42%"]);
  assert.deepEqual(zapTargets.map(t => afterOneYear(t, omnichainYieldVault)), ["$1,057.10", "$1,057.10", "$1,042.80", "$1,114.20"]);

  // Compare 75% vs 65% senior yield share on an identical +10% pool gain at 200% CR.
  const pool = {
    total_senior_shares: 100n * ONE_SHARE,
    total_junior_shares: 100n * ONE_SHARE,
    last_epoch_ts: 1_700_000_000n,
    hwm_rate: DOLLAR,
    current_weusd_rate: DOLLAR,
    mint_senior_allowed: true,
    redeem_junior_allowed: true,
    underlying_status: 0,
    cr_bps: 20000,
    total_nav_usd: 200n * DOLLAR,
    senior_nav_usd: 100n * DOLLAR,
    eff_senior_nav_usd: 100n * DOLLAR,
    junior_nav_usd: 100n * DOLLAR,
    weusd_balance: 200n * ONE_SHARE,
  };
  const nextRate = 11n * DOLLAR / 10n;
  const nextBacking = 220n * DOLLAR;
  const aw = settlement(pool, nextRate, nextBacking, allWeatherVault);
  const oc = settlement(pool, nextRate, nextBacking, omnichainYieldVault);
  assert.equal(aw.paid, 65n * DOLLAR / 10n);
  assert.equal(oc.paid, 75n * DOLLAR / 10n);
});

test("Omnichain Yield contract calls target Vault #2 and block unsupported actions", () => {
  const cfg = omnichainYieldVault;
  const { id: trancheId } = contractCall(user, { method: "sync_epoch", preview: "Buffered", claim: 100n * DOLLAR }, cfg);
  assert.equal(trancheId, cfg.riskSplit.trancheVault);

  const { id: zapId, args } = contractCall(user, {
    method: "zap_in",
    target: "sUSD",
    sharesOut: ONE_SHARE,
    maxUsdcIn: 2n * DOLLAR,
    maxUsdcPerLeg: [DOLLAR, DOLLAR, DOLLAR, DOLLAR],
    minTargetOut: ONE_SHARE,
    deadline: 1_900_000_000n,
    quotedUsdcIn: DOLLAR,
    quotedTargetOut: ONE_SHARE,
    quotedUsdcPerLeg: [DOLLAR, DOLLAR, DOLLAR, DOLLAR],
  }, cfg);
  assert.equal(zapId, cfg.zapper.contract);
  assert.equal(scValToNative(args[0]), user);

  // Native Stellar deJAAA is shockable, bridged LayerZero feeds are not, and basket faucet is absent.
  const { id: oracleId } = contractCall(user, { method: "move_asset", asset: "deJAAA", bps: 100 }, cfg);
  assert.equal(oracleId, cfg.contracts.stressOracle);
  assert.throws(() => contractCall(user, { method: "move_asset", asset: "hSUSDAI", bps: 100 }, cfg), /Choose a basket token/);
  assert.throws(() => contractCall(user, { method: "mint_basket_pack", multiplier: 1 }, cfg), /Starter basket faucet is unavailable/);
  assert.match(
    simulationError(cfg.zapper.contract, "HostError: Error(WasmVm, InvalidAction)", undefined, cfg).message,
    /Not enough pool liquidity/,
  );
});

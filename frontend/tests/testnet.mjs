// Live contract checks via simulateTransaction only. No signatures or broadcasts.
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk/base";
import { assets, contracts, reference, v2, epochs, feeds, outcomes, symbols } from "../lib/model.ts";
import { readRisk, previewRisk, previewEpoch, readBalances, readMarket, readPriceRules, readProtocol, preview, previewSync } from "../lib/read.ts";
import { integer, value } from "../lib/rpc.ts";
import { contractCall } from "../lib/transactions.ts";
import { assetsFor, estimateBasket, formatUnits, ONE_SHARE, SHARES, USD } from "../lib/units.ts";
import { examples, previewBasket, previewWallet } from "../lib/simulation.ts";

const { elasticVault: vault, weUsd, stressOracle, tokens } = contracts;
const user = Keypair.random().publicKey();
const protocol = await readProtocol();
const { basket, supply, totalShares, accepted, live, ledger, status, pending } = protocol;
assert.ok(ledger > 0);
assert.ok(protocol.lockedSeed > 0n && protocol.lockedSeed <= totalShares);
if (pending) assert.equal(status, "CircuitBreakerTripped");
assert.equal(typeof protocol.mintPaused, "boolean");
assert.equal(accepted.prices.length, symbols.length);
assert.equal(accepted.obs_ts.reduce((a, b) => a < b ? a : b), protocol.minObs);
assert.ok(protocol.pack.length === symbols.length && protocol.pack.every(n => n > 0n));
assert.ok(feeds.every(feed => typeof live[feed] === "boolean"));
console.log("Ledger", ledger, status, "NAV", formatUnits(supply), "eUSD");
console.log("Live upstream availability", live);

for (const [symbol, id] of [["eUSD", vault], ["weUSD", weUsd], ...Object.entries(tokens)]) {
  const [name, decimals] = await Promise.all([value(id, "symbol"), value(id, "decimals")]);
  assert.equal(name, symbol);
  assert.equal(decimals, symbol === "weUSD" ? SHARES : symbol === "eUSD" ? USD : assets[symbol].decimals);
}
assert.equal(await value(weUsd, "asset"), vault);
assert.equal(await value(stressOracle, "decimals"), 14);
assert.equal(await value(vault, "assets_from_shares", integer(ONE_SHARE)), protocol.rate);
const market = await readMarket();
const limits = await readPriceRules();
assert.deepEqual(limits.map(rule => rule.max_deviation_bps), [300, 200, 500, 1000]);
assert.deepEqual(basket.map(row => row.token_decimals), [18, 18, 7, 9]);
assert.deepEqual(reference.assets.map(a => a.targetBps), [5500, 2500, 1200, 800]);
const configs = await value(vault, "asset_configs");
assert.equal(configs.length, symbols.length);
console.log("Vault price limits in basis points", limits.map(rule => rule.max_deviation_bps));
assert.equal(market.length, symbols.length);
for (const [i, row] of basket.entries()) {
  assert.equal(row.token, tokens[symbols[i]]);
  assert.equal(configs[i].oracle, stressOracle);
  assert.deepEqual(configs[i].oracle_asset, ["Stellar", row.token]);
  assert.equal(configs[i].token_decimals, row.token_decimals);
  const scale = 10n ** BigInt(row.token_decimals);
  const ref = reference.assets[i];
  const pack = protocol.pack[i];
  assert.equal(ref.symbol, symbols[i]);
  const benchmark = BigInt(ref.price8) / 10n;
  const target = BigInt(ref.targetBps) * 100000n;
  assert.ok(pack * benchmark / scale >= target);
  assert.ok((pack - 1n) * benchmark / scale < target);
  assert.equal(row.price_usd, accepted.prices[i]);
  assert.equal(row.price_obs_ts, accepted.obs_ts[i]);
  assert.ok(row.reserved_claims >= 0n && row.pool_balance >= 0n);
  assert.equal(row.value_usd, row.pool_balance * row.price_usd / scale);
  assert.ok(market[i]?.price > 0n && market[i]?.timestamp > 0n);
}
assert.equal(basket.reduce((sum, row) => sum + row.value_usd, 0n), supply);

const account = await readBalances(user);
assert.deepEqual([account.eusd, account.shares, account.wrapped, account.underlying], [0n, 0n, 0n, 0n]);
assert.deepEqual(account.claims, symbols.map(() => 0n));
assert.deepEqual(account.collateral, symbols.map(() => 0n));
const [deposits, proceeds] = await Promise.all([preview("mint", ONE_SHARE), preview("redeem", ONE_SHARE)]);
assert.deepEqual(deposits, basket.map(row => (row.pool_balance * ONE_SHARE + totalShares - 1n) / totalShares));
assert.deepEqual(proceeds, basket.map(row => row.pool_balance * ONE_SHARE / totalShares));
for (const [preview, mint] of [[deposits, true], [proceeds, false]]) {
  assert.deepEqual(estimateBasket(basket.map(r => r.pool_balance), ONE_SHARE, totalShares, mint), preview);
}
console.log("Verified token metadata, oracle readings, account views and both four-token quotes.");

function simulate(action) {
  const { id, args } = contractCall(user, action);
  return value(id, action.method, ...args);
}
await simulate({ method: "mint_basket_pack", multiplier: 1 });
for (const asset of symbols) {
  for (const bps of [100, -100]) await simulate({ method: "move_asset", asset, bps });
}
await simulate({ method: "demo_reset" });
const { outcome, ledger: previewLedger, rebase } = await previewSync();
assert.ok(outcomes.includes(outcome));
if (rebase) {
  assert.notEqual(outcome, "Tripped");
  assert.equal(rebase.before, protocol.supply);
  assert.equal(rebase.shares, protocol.totalShares);
  assert.ok(rebase.after >= 0n);
  console.log("Simulated reserve at ledger", previewLedger, formatUnits(rebase.before), "to", formatUnits(rebase.after));
}
await assert.rejects(simulate({ method: "claim", asset: "deJAAA", to: user }), /no remaining claim/);
console.log("Simulated faucet, eight independent price moves, reset, sync (" + outcome + ") and empty-claim rejection. No transactions sent.");

const { trancheVault, xBasket } = v2;
assert.equal(await value(trancheVault, "weusd"), weUsd);
assert.equal(await value(trancheVault, "eusd"), vault);
assert.equal(await value(trancheVault, "xbasket"), xBasket);
assert.equal(await value(xBasket, "vault"), trancheVault);
assert.equal(await value(trancheVault, "decimals"), USD);
assert.equal(await value(xBasket, "decimals"), SHARES);
const risk = await readRisk(user);
const unchanged = previewBasket(protocol, { target: "all", move: 0 });
assert.equal(unchanged.supply, protocol.supply);
assert.equal(unchanged.rate, protocol.rate);
for (const scenario of examples) {
  const projected = previewBasket(protocol, scenario);
  const expected = basket.reduce((sum, row, i) => {
    const chosen = symbols[i] === scenario.target;
    const price = chosen ? row.price_usd * BigInt(100 + scenario.move) / 100n : row.price_usd;
    return sum + row.pool_balance * price / (10n ** BigInt(row.token_decimals));
  }, 0n);
  assert.equal(projected.supply, expected);
  assert.equal(projected.rate, ONE_SHARE * expected / protocol.totalShares);
  assert.equal(previewWallet(protocol, account, risk, projected).now, 0n);
  console.log(scenario.label, "100 eUSD example becomes", formatUnits(projected.example), "eUSD");
}
assert.deepEqual(risk.account, { senior: 0n, junior: 0n, shares: 0n });
assert.equal(risk.value.eff_senior_nav_usd + risk.value.junior_nav_usd, risk.value.total_nav_usd);
assert.equal(risk.value.current_weusd_rate, protocol.rate);
assert.equal(assetsFor(risk.value.weusd_balance, protocol), risk.value.total_nav_usd);
assert.ok(risk.value.last_epoch_ts > 0n && risk.value.hwm_rate > 0n && risk.value.weusd_balance > 0n);
assert.ok(await previewRisk("redeem_senior", ONE_SHARE) > 0n);
if (risk.value.underlying_status === 0) {
  const settlement = await previewEpoch();
  assert.ok(epochs[settlement.outcome]);
  assert.equal(typeof settlement.senior_nav_usd, "bigint");
  assert.equal(await simulate({ method: "sync_epoch" }), settlement.outcome);
  console.log("Epoch preview and simulated settlement agree:", epochs[settlement.outcome]);
} else {
  assert.equal(risk.value.mint_senior_allowed, false);
  assert.equal(risk.value.redeem_junior_allowed, false);
  for (const method of ["mint_senior", "mint_junior", "redeem_junior"]) {
    await assert.rejects(previewRisk(method, ONE_SHARE), /requires a live eUSD valuation/);
  }
  console.log("Confirmed that sUSD can be redeemed while deposits and xBASKET withdrawals are on hold.");
}
if (risk.value.underlying_status === 0 && risk.value.junior_nav_usd > 0n) {
  assert.ok(await previewRisk("mint_junior", ONE_SHARE) > 0n);
  if (risk.value.cr_bps >= 12000 && risk.value.mint_senior_allowed && risk.value.redeem_junior_allowed) {
    assert.ok(await previewRisk("mint_senior", ONE_SHARE) > 0n);
    assert.ok(await previewRisk("redeem_junior", ONE_SHARE) > 0n);
  }
}
console.log("Verified tranche contract links, balances and available previews at ledger", risk.ledger);

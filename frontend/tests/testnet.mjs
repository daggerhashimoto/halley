// Live contract checks via simulateTransaction only. No signatures or broadcasts.
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk/base";
import { contracts, feeds, outcomes, symbols } from "../lib/model.ts";
import { readBalances, readMarket, readProtocol, preview, previewSync } from "../lib/read.ts";
import { integer, value } from "../lib/rpc.ts";
import { contractCall } from "../lib/transactions.ts";
import { formatUnits, ONE_SHARE, SHARES, USD } from "../lib/units.ts";

const { elasticVault: vault, weUsd, stressOracle, tokens } = contracts;
const user = Keypair.random().publicKey();
const protocol = await readProtocol();
const { basket, supply, totalShares, accepted, live, ledger, status, pending } = protocol;
assert.ok(ledger > 0);
assert.ok(protocol.lockedSeed > 0n && protocol.lockedSeed <= totalShares);
assert.equal(status === "CircuitBreakerTripped", !!pending);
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
  assert.equal(decimals, symbol === "weUSD" ? SHARES : USD);
}
assert.equal(await value(weUsd, "asset"), vault);
assert.equal(await value(stressOracle, "decimals"), 14);
assert.equal(await value(vault, "assets_from_shares", integer(ONE_SHARE)), protocol.rate);
const market = await readMarket();
assert.equal(market.length, symbols.length);
for (const [i, row] of basket.entries()) {
  assert.equal(row.token, tokens[symbols[i]]);
  assert.equal(row.price_usd, accepted.prices[i]);
  assert.equal(row.price_obs_ts, accepted.obs_ts[i]);
  assert.ok(row.reserved_claims >= 0n && row.pool_balance >= 0n);
  assert.equal(row.value_usd, row.pool_balance * row.price_usd / 10_000_000n);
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
console.log("Verified token metadata, oracle readings, account views and both five-leg quotes.");

function simulate(action) {
  const { id, args } = contractCall(user, action);
  return value(id, action.method, ...args);
}
await simulate({ method: "mint_basket_pack", multiplier: 1 });
await simulate({ method: "fx_carry_tick", bps: 100 });
await simulate({ method: "equity_rally", bps: 500 });
await simulate({ method: "equity_crash", bps: 2500 });
await simulate({ method: "demo_reset" });
const outcome = await previewSync();
assert.ok(outcomes.includes(outcome));
await assert.rejects(simulate({ method: "claim", asset: "tUSDC", to: user }), /no remaining claim/);
console.log("Simulated faucet, carry, rally, crash, reset, sync (" + outcome + ") and empty-claim rejection. No transactions sent.");

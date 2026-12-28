import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { Keypair, nativeToScVal, scValToNative, StrKey } from "@stellar/stellar-sdk/base";
import { contracts, explorer, feeds, networkPassphrase, rpcUrl, symbols } from "../lib/model.ts";
import { address, integer, oracleAsset, read, rpc } from "../lib/rpc.ts";
import { checkReceipt, contractCall, validRecipient } from "../lib/transactions.ts";
import { MAX_I128 } from "../lib/units.ts";

const user = Keypair.random().publicKey();
const recipient = Keypair.random().publicKey();
const { elasticVault: vault, weUsd, stressOracle, basketFaucet, tokens } = contracts;
const limits = [10n, 20n, 30n, 40n, 50n];
const amount = 12345678901234567n;
const manifest = new URL("../../deployments/testnet.json", import.meta.url);

test("the network and addresses are Testnet-only", () => {
  assert.equal(networkPassphrase, "Test SDF Network ; September 2015");
  assert.equal(rpcUrl, "https://soroban-testnet.stellar.org");
  assert.equal(explorer, "https://stellar.expert/explorer/testnet");
  assert.deepEqual(symbols, ["tUSDC", "tEURC", "tCETES", "tAAPL", "tNVDA"]);
  assert.deepEqual(Object.keys(tokens), symbols);
  for (const id of [vault, weUsd, stressOracle, basketFaucet, ...Object.values(tokens)]) {
    assert.equal(scValToNative(address(id)), id);
  }
});

test("bundled addresses agree with the deployment manifest", { skip: !existsSync(manifest) }, () => {
  const live = JSON.parse(readFileSync(manifest, "utf8"));
  assert.deepEqual(contracts, live.contracts);
  assert.equal(networkPassphrase, live.networkPassphrase);
  assert.equal(rpcUrl, live.rpcUrl);
});

function check(action, expectedId, expectedArgs) {
  const { id, args } = contractCall(user, action);
  assert.equal(id, expectedId, action.method);
  assert.deepEqual(args.map(arg => scValToNative(arg)), expectedArgs, action.method);
  for (const [index, value] of expectedArgs.entries()) {
    const arg = args[index];
    if (Array.isArray(value)) {
      assert.equal(arg.type, "scvVec");
      assert.ok(arg.vec.every(item => item.type === "scvI128"));
    } else {
      assert.equal(arg.type, { bigint: "scvI128", number: "scvU32", string: "scvAddress" }[typeof value]);
    }
  }
}

test("faucet, mint, redeem and claim use the deployed address and vector order", () => {
  check({ method: "mint_basket_pack", multiplier: 1 }, basketFaucet, [user, 1]);
  check({ method: "mint_shares", amount, limits }, vault, [user, amount, limits]);
  for (const method of ["redeem_shares", "redeem_amount"]) {
    check({ method, amount, limits }, vault, [user, amount, user, limits]);
  }
  check({ method: "redeem_all", limits }, vault, [user, user, limits]);
  for (const asset of symbols) {
    check({ method: "claim", asset, to: recipient }, vault, [user, tokens[asset], recipient]);
  }
});

test("wrap, unwrap and both transfers use exact i128 amounts", () => {
  for (const method of ["wrap_amount", "wrap_shares", "unwrap"]) check({ method, amount }, weUsd, [user, amount]);
  for (const [token, id] of [["weUSD", weUsd], ["eUSD", vault]]) {
    check({ method: "transfer", amount, token, to: recipient }, id, [user, recipient, amount]);
  }
});

test("all six SEP-40 identifiers are Other(Symbol), shocks have unsigned magnitude", () => {
  assert.deepEqual(feeds, ["USDC", "EUR", "CETES", "AAPL", "NVDA", "MXN"]);
  for (const feed of feeds) {
    const asset = oracleAsset(feed);
    assert.deepEqual(scValToNative(asset), ["Other", feed]);
    assert.deepEqual(asset.vec.map(item => item.type), ["scvSymbol", "scvSymbol"]);
  }
  for (const [method, bps] of [["fx_carry_tick", 100], ["equity_rally", 500], ["equity_crash", 2500]]) {
    check({ method, bps }, stressOracle, [user, bps]);
  }
  check({ method: "demo_reset" }, stressOracle, [user]);
  check({ method: "sync_rebase" }, vault, []);
});

test("malformed calls and unsafe destinations fail before signing", () => {
  for (const multiplier of [0, 1.5, 1001]) {
    assert.throws(() => contractCall(user, { method: "mint_basket_pack", multiplier }));
  }
  assert.throws(() => contractCall(user, { method: "equity_crash", bps: -2500 }));
  assert.throws(() => contractCall(user, { method: "redeem_all", limits: [1n] }));
  assert.throws(() => integer(-1n));
  assert.throws(() => integer(MAX_I128 + 1n));
  for (const to of [vault, weUsd, "invalid"]) {
    assert.equal(validRecipient(to), false);
    assert.throws(() => contractCall(user, { method: "transfer", amount, token: "eUSD", to }));
  }
  const muxed = StrKey.encodeMed25519PublicKey(new Uint8Array(40));
  assert.equal(validRecipient(muxed), true);
  assert.equal(validRecipient(muxed, false), false);
  assert.throws(() => contractCall(user, { method: "claim", asset: "tUSDC", to: muxed }));
});

test("sync outcomes including Tripped are confirmed transactions", async t => {
  let result;
  t.mock.method(rpc, "getTransaction", async () => result);
  for (const [i, outcome] of ["Applied", "Partial", "Tripped"].entries()) {
    result = { status: "SUCCESS", ledger: 27, returnValue: nativeToScVal(i, { type: "u32" }) };
    const receipt = await checkReceipt("test", "sync_rebase");
    assert.equal(receipt.phase, "Confirmed");
    assert.equal(receipt.outcome, outcome);
    assert.equal(receipt.ledger, 27);
  }
  result = { status: "FAILED", ledger: 28 };
  assert.equal((await checkReceipt("test", "sync_rebase")).phase, "Failed");
  result = { status: "NOT_FOUND" };
  assert.equal(await checkReceipt("test", "sync_rebase"), null);
});

test("a failed RPC read retries once, a contract rejection does not retry", async t => {
  let calls = 0;
  t.mock.method(rpc, "simulateTransaction", async () => {
    if (++calls === 1) throw new Error("transport interrupted");
    if (calls === 2) return { result: { retval: integer(1n) }, latestLedger: 9 };
    return { error: "Error(Contract, #26)" };
  });
  assert.deepEqual(await read(vault, "total_supply"), { value: 1n, ledger: 9 });
  await assert.rejects(read(vault, "claim"), /no remaining claim/);
  assert.equal(calls, 3);
});

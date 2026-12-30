import assert from "node:assert/strict";
import { clientConfig, packUnits } from "../scripts/all-weather.mjs";
import manifest from "../../deployments/all-weather-testnet.json" with { type: "json" };
import current from "../lib/testnet.json" with { type: "json" };
import test from "node:test";
import { Account, Keypair, nativeToScVal, scValToNative, StrKey } from "@stellar/stellar-sdk/base";
import { assets, contracts, riskSplit, zapper, explorer, feeds, networkPassphrase, rpcUrl, symbols } from "../lib/model.ts";
import { previewSync, quoteRisk, readMarket, readProtocol, simulatedRebase } from "../lib/read.ts";
import { address, integer, oracleAsset, read, rpc, simulationError } from "../lib/rpc.ts";
import { checkReceipt, contractCall, execute, receiptDetails, validRecipient } from "../lib/transactions.ts";
import { MAX_I128, money, ONE_SHARE, weight } from "../lib/units.ts";

const user = Keypair.random().publicKey();
const recipient = Keypair.random().publicKey();
const { elasticVault: vault, weUsd, stressOracle, basketFaucet, tokens } = contracts;
const limits = [51000000000000000001n, 23900587323472652088n, 30n, 40n];
const amount = 12345678901234567n;

test("the network and addresses are Testnet-only", () => {
  assert.equal(networkPassphrase, "Test SDF Network ; September 2015");
  assert.equal(rpcUrl, "https://soroban-testnet.stellar.org");
  assert.equal(explorer, "https://stellar.expert/explorer/testnet");
  assert.deepEqual(symbols, ["deJAAA", "deJTRSY", "CETES", "XAUM"]);
  assert.deepEqual(Object.keys(tokens), symbols);
  for (const id of [vault, weUsd, stressOracle, basketFaucet, ...Object.values(tokens)]) {
    assert.equal(scValToNative(address(id)), id);
  }
});

test("the client config matches the deployment manifest", () => {
  assert.deepEqual(current, clientConfig(manifest));
  const ids = [vault, weUsd, stressOracle, basketFaucet, ...Object.values(tokens), ...Object.values(riskSplit)];
  assert.equal(new Set(ids).size, 10);
  assert.ok(ids.every(id => StrKey.isValidContract(id)));
});

test("the starter pack is the minimum token mix reaching each target at the snapshot", () => {
  assert.deepEqual(current.reference.assets.map(a => a.targetBps), [5500, 2500, 1200, 800]);
  const seed = manifest.initialization.initialBasketState;
  for (const [i, { symbol, price8, targetBps }] of current.reference.assets.entries()) {
    const { decimals } = assets[symbol];
    const pack = packUnits(targetBps, decimals, price8);
    const value = amount => amount * (BigInt(price8) / 10n) / 10n ** BigInt(decimals);
    const target = BigInt(targetBps) * 100_000n;
    assert.ok(value(pack) >= target && value(pack - 1n) < target, symbol);
    assert.equal(seed[i].token, tokens[symbol]);
    assert.equal(seed[i].token_decimals, decimals);
    assert.equal(BigInt(seed[i].pool_balance), pack * 2n);
    assert.equal(BigInt(seed[i].value_usd), value(pack * 2n));
  }
  assert.equal(manifest.riskSplit.initialization.initialTrancheState.cr_bps, 12500);
  assert.throws(() => packUnits(800, 9, 0n));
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

test("Testnet prices use Stellar addresses and a signed move per asset", () => {
  assert.deepEqual(feeds, ["deJAAA", "deJTRSY", "CETES", "XAUM"]);
  for (const feed of feeds) {
    const asset = oracleAsset(feed);
    assert.deepEqual(scValToNative(asset), ["Stellar", tokens[feed]]);
    assert.deepEqual(asset.vec.map(item => item.type), ["scvSymbol", "scvAddress"]);
    for (const bps of [-9900, -1, 1, 9900]) {
      const { id, args } = contractCall(user, { method: "move_asset", asset: feed, bps });
      assert.equal(id, stressOracle);
      assert.deepEqual(args.map(a => scValToNative(a)), [user, ["Stellar", tokens[feed]], bps]);
      assert.equal(args[2].type, "scvI32");
    }
  }
  for (const bps of [0, 0.5, NaN, -9901, 9901]) {
    assert.throws(() => contractCall(user, { method: "move_asset", asset: "XAUM", bps }));
  }
  assert.throws(() => oracleAsset("unknown"));
  assert.throws(() => contractCall(user, { method: "move_asset", asset: "unknown", bps: 10 }));
  check({ method: "demo_reset" }, stressOracle, [user]);
  check({ method: "sync_rebase" }, vault, []);
});

test("malformed calls and unsafe destinations fail before signing", () => {
  for (const multiplier of [0, 1.5, 1001]) {
    assert.throws(() => contractCall(user, { method: "mint_basket_pack", multiplier }));
  }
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
  assert.throws(() => contractCall(user, { method: "claim", asset: "deJAAA", to: muxed }));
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

test("a changed position quote requires another review before the wallet signs", async t => {
  const wallet = { address: user, kind: "demo" };
  const order = { method: "mint_junior", amount, minimum: 10n };
  let output = 9n;
  const stop = () => { throw new Error("Reached signing"); };
  t.mock.method(rpc, "getAccount", async () => new Account(user, "0"));
  t.mock.method(rpc, "simulateTransaction", async () => ({ result: { retval: integer(output) } }));
  await assert.rejects(execute(wallet, order, stop), /pool quote changed/);
  output = 11n;
  await assert.rejects(execute(wallet, order, stop), /pool quote changed/);
  output = 10n;
  await assert.rejects(execute(wallet, order, stop), /Reached signing/);
});

test("a smaller amount is offered only after a positive contract preview for that amount", async t => {
  const inputs = [];
  let limit = 50n;
  t.mock.method(rpc, "simulateTransaction", async tx => {
    const amount = scValToNative(tx.operations[0].func.invokeContract.args[0]);
    inputs.push(amount);
    return amount > limit ? { error: "Error(Contract, #21)" } : { result: { retval: integer(amount * 2n) } };
  });
  const first = await quoteRisk("redeem_junior", 101n);
  assert.match(first.error, /115%/);
  assert.equal(first.suggestion, 50n);
  assert.deepEqual(inputs, [101n, 50n]);
  assert.deepEqual(await quoteRisk("redeem_junior", 50n), { output: 100n });
  limit = 49n;
  assert.equal((await quoteRisk("redeem_junior", 101n)).suggestion, undefined);
  assert.deepEqual(inputs, [101n, 50n, 50n, 101n, 50n]);
});

test("a changed sync outcome or senior claim stops the request before signing", async t => {
  const wallet = { address: user, kind: "demo" };
  const epoch = { method: "sync_epoch", preview: "Buffered", claim: 1_000_000_000n };
  const rebase = { method: "sync_rebase", preview: "Applied" };
  const u32 = n => nativeToScVal(n, { type: "u32" });
  let outcome = 2;
  let claim = epoch.claim;
  const phases = [];
  const stopAtSignature = patch => { phases.push(patch.phase); throw new Error("Stopped at signature"); };
  t.mock.method(rpc, "getAccount", async () => new Account(user, "0"));
  const send = t.mock.method(rpc, "sendTransaction", async () => assert.fail("Unexpected submission"));
  t.mock.method(rpc, "simulateTransaction", async tx => {
    const method = new TextDecoder().decode(tx.operations[0].func.invokeContract.functionName.bytes);
    const retval = method === "preview_sync_epoch"
      ? nativeToScVal({ outcome: u32(outcome), senior_nav_usd: integer(claim) })
      : outcome === null ? nativeToScVal(null) : u32(outcome);
    return { result: { retval }, latestLedger: 9 };
  });
  await assert.rejects(execute(wallet, rebase, stopAtSignature), /sync outcome changed/);
  await assert.rejects(execute(wallet, epoch, stopAtSignature), /sync outcome changed/);
  outcome = null;
  await assert.rejects(execute(wallet, rebase, stopAtSignature), /sync outcome changed/);
  outcome = 1;
  claim++;
  await assert.rejects(execute(wallet, epoch, stopAtSignature), /senior claim or epoch changed/);
  assert.deepEqual(phases, []);
  claim = epoch.claim;
  await assert.rejects(execute(wallet, epoch, stopAtSignature), /Stopped at signature/);
  outcome = 0;
  await assert.rejects(execute(wallet, rebase, stopAtSignature), /Stopped at signature/);
  assert.deepEqual(phases, ["Signing", "Signing"]);
  assert.equal(send.mock.callCount(), 0);
});

test("missing and malformed oracle readings leave the other symbols in place", async t => {
  const sample = (price, timestamp) => nativeToScVal({ price: integer(price), timestamp: nativeToScVal(timestamp, { type: "u64" }) });
  t.mock.method(rpc, "simulateTransaction", async tx => {
    const feed = scValToNative(tx.operations[0].func.invokeContract.args[0])[1];
    const retval = { [tokens.deJAAA]: sample(1n, 2n), [tokens.deJTRSY]: nativeToScVal(null),
      [tokens.CETES]: sample(0n, 2n), [tokens.XAUM]: sample(5n, 6n) }[feed];
    return { result: { retval }, latestLedger: 1 };
  });
  assert.deepEqual(await readMarket(), [
    { price: 1n, timestamp: 2n }, null, null, { price: 5n, timestamp: 6n },
  ]);
});

test("the sync preview accepts only this vault's matching, successful Rebase event", async t => {
  // Same decoded event shape as the RPC, with native XDR values for the topic and payload.
  const event = ({ contract = vault, success = true, topic = "rebase", after = 120n, partial = false } = {}) => ({
    inSuccessfulContractCall: success,
    event: {
      contractId: { toBytes: () => StrKey.decodeContract(contract) },
      type: { name: "contract" },
      body: { value: {
        topics: [nativeToScVal(topic, { type: "symbol" })],
        data: nativeToScVal({ old_nav_usd: integer(100n), new_nav_usd: integer(after),
          total_shares: integer(99n), partial: nativeToScVal(partial) }),
      } },
    },
  });
  const rebase = { before: 100n, after: 120n, shares: 99n };
  for (const events of [[], [event({ success: false })], [event({ contract: weUsd })],
    [event({ topic: "transfer" })], [event({ partial: true })]]) {
    assert.equal(simulatedRebase({ events }, "Applied"), undefined);
  }
  assert.equal(simulatedRebase({ events: [event()] }, "Tripped"), undefined);
  assert.deepEqual(simulatedRebase({ events: [event({ partial: true })] }, "Partial"), rebase);
  let events = [event()];
  t.mock.method(rpc, "simulateTransaction", async () => ({
    result: { retval: nativeToScVal(0, { type: "u32" }) }, latestLedger: 15, events,
  }));
  const result = await previewSync();
  assert.deepEqual(result, { outcome: "Applied", ledger: 15, rebase });
  const order = { method: "sync_rebase", preview: result.outcome, rebase: result.rebase };
  const wallet = { address: user, kind: "demo" };
  t.mock.method(rpc, "getAccount", async () => new Account(user, "0"));
  const send = t.mock.method(rpc, "sendTransaction", async () => assert.fail("Unexpected submission"));
  const stop = () => { throw new Error("Stopped at signature"); };
  await assert.rejects(execute(wallet, order, stop), /Stopped at signature/);
  events = [event({ after: 121n })];
  await assert.rejects(execute(wallet, order, stop), /projected reserve changed/);
  events = [];
  assert.equal((await previewSync()).rebase, undefined);
  await assert.rejects(execute(wallet, order, stop), /projected reserve changed/);
  assert.equal(send.mock.callCount(), 0);
});

test("the dashboard loads while one asset's value overflows", async t => {
  const native = (value, type) => nativeToScVal(value, { type });
  const struct = (value, types) => native(value,
    Object.fromEntries(Object.entries(types).map(([key, type]) => [key, ["symbol", type]])));
  const numbers = (values, type) => nativeToScVal(values.map(n => native(n, type)));
  const supply = 1_000_000_000n;
  const accepted = { obs_ts: numbers(symbols.map(() => 7n), "u64"), prices: numbers(symbols.map(() => 5n), "i128") };
  const basket = symbols.map((sym, i) => struct({
    token: tokens[sym], token_decimals: assets[sym].decimals, pool_balance: i === 3 ? MAX_I128 : 9n, reserved_claims: 0n,
    price_usd: 5n, price_obs_ts: 7n, value_usd: i === 3 ? MAX_I128 : 45n,
  }, {
    token: "address", token_decimals: "u32", pool_balance: "i128", reserved_claims: "i128",
    price_usd: "i128", price_obs_ts: "u64", value_usd: "i128",
  }));
  let status, pending;
  const replies = {
    snapshot_info: () => nativeToScVal({
      status: native(status, "u32"), nav_usd: native(supply, "i128"), min_obs_ts: native(7n, "u64"),
      accepted: nativeToScVal(accepted),
    }),
    total_supply: () => native(supply, "i128"),
    total_shares: () => native(ONE_SHARE * 100n, "i128"),
    locked_seed_shares: () => native(ONE_SHARE * 100n, "i128"),
    valuation_status: () => native(status, "u32"),
    mint_paused: () => nativeToScVal(false),
    pending_snapshot: () => pending ? nativeToScVal({
      ...accepted, new_nav: native(MAX_I128, "i128"), tripped_at: native(8n, "u64"), partial: nativeToScVal(false),
    }) : nativeToScVal(null),
    basket_state: () => nativeToScVal(basket),
    convert_to_assets: () => native(supply / 100n, "i128"),
    pack: () => nativeToScVal(symbols.map(sym => struct({ token: tokens[sym], amount: 1n }, { token: "address", amount: "i128" }))),
    is_live: () => nativeToScVal(true),
  };
  t.mock.method(rpc, "simulateTransaction", async tx => {
    const method = new TextDecoder().decode(tx.operations[0].func.invokeContract.functionName.bytes);
    return { result: { retval: replies[method]() }, latestLedger: 9 };
  });

  // Frozen by a redemption, with nothing pending, and then by a sync.
  for ([status, pending] of [[2, false], [2, true]]) {
    const vaultState = await readProtocol();
    assert.equal(vaultState.status, "CircuitBreakerTripped");
    assert.equal(vaultState.pending?.new_nav, pending ? MAX_I128 : undefined);
    const total = vaultState.basket.reduce((sum, row) => sum + row.value_usd, 0n);
    assert.equal(weight(vaultState.basket[3].value_usd, total), 100);
    assert.match(money(vaultState.basket[3].value_usd), /^\$[\d,]+\.\d\d$/);
  }
  // A pending reading on a vault that is not tripped is still an inconsistent read.
  [status, pending] = [0, true];
  await assert.rejects(readProtocol(), /changed during refresh/);
});

test("Risk split pins minimum outputs, owner and redemption destination", () => {
  for (const side of ["senior", "junior"]) {
    const minimum = amount - 1n;
    check({ method: "mint_" + side, amount, minimum }, riskSplit.trancheVault, [user, amount, minimum]);
    check({ method: "redeem_" + side, amount, minimum }, riskSplit.trancheVault, [user, amount, user, minimum]);
    assert.throws(() => contractCall(user, { method: "mint_" + side, amount, minimum: 0n }));
  }
  check({ method: "sync_epoch" }, riskSplit.trancheVault, []);
  assert.equal(validRecipient(riskSplit.trancheVault), false);
});

test("receipt details use only successful events for this wallet and the expected token contracts", () => {
  const event = (id, name, topics, data, ok = true) => ({
    inSuccessfulContractCall: ok,
    event: {
      contractId: { toBytes: () => StrKey.decodeContract(id) }, type: { name: "contract" },
      body: { value: { topics: [nativeToScVal(name, { type: "symbol" }), ...topics.map(address)], data } },
    },
  });
  const details = (method, events) => receiptDetails({ events }, method, user);
  const ignore = [event(vault, "mint", [recipient], integer(500n)),
    event(vault, "mint", [user], integer(501n), false), event(weUsd, "mint", [user], integer(502n))];
  const pack = symbols.map((sym, i) => event(tokens[sym], "mint", [user], integer(limits[i])));
  assert.deepEqual(details("mint_basket_pack", pack.slice(1)), {});
  assert.deepEqual(details("mint_basket_pack", pack.reverse()), { returned: limits.map(String) });
  assert.deepEqual(details("mint_shares", [...ignore, event(vault, "mint", [user], integer(101n)),
    event(vault, "mint_shares", [user], nativeToScVal({ shares: integer(amount) }))]),
  { minted: "101", mintedShares: String(amount) });
  assert.deepEqual(details("mint_senior", [...ignore, event(riskSplit.trancheVault, "mint", [user], integer(98n))]),
    { minted: "98" });
  assert.deepEqual(details("unwrap", [event(vault, "transfer", [recipient, user], integer(3n)),
    event(vault, "transfer", [weUsd, user], integer(37n))]), { unwrapped: "37" });
  const transfer = (contract, from, to, ok = true) => event(contract, "transfer_shares", [from, to],
    nativeToScVal({ shares: integer(amount), amount: integer(123n) }), ok);
  const unrelated = [transfer(weUsd, zapper.contract, user), transfer(vault, user, zapper.contract),
    transfer(vault, zapper.contract, recipient), transfer(vault, zapper.contract, user, false)];
  assert.deepEqual(details("zap_in", unrelated), {});
  assert.deepEqual(details("zap_in", [...unrelated, transfer(vault, zapper.contract, user)]), { nominal: "123" });
  assert.deepEqual(details("zap_out", [transfer(riskSplit.trancheVault, user, zapper.contract)]), { nominal: "123" });
  assert.deepEqual(details("redeem_all", [event(vault, "burn", [user], integer(11n))]), { nominal: "11" });
  const deliveries = symbols.map(sym => event(tokens[sym], "transfer", [vault, user], integer(1n)));
  assert.deepEqual(details("redeem_shares", deliveries), { claimsCreated: [] });
  assert.deepEqual(details("redeem_all", deliveries.slice(1)), {});
  assert.deepEqual(details("redeem_amount", [
    event(vault, "claim_created", [user, tokens.deJTRSY], integer(5n)),
    event(vault, "claim_created", [recipient, tokens.CETES], integer(5n)),
    event(vault, "claim_created", [user, tokens.XAUM], integer(7n), false),
    event(weUsd, "claim_created", [user, tokens.deJAAA], integer(5n)),
  ]), { claimsCreated: ["deJTRSY"] });
});

test("receipts distinguish contract outputs from requested limits and final wallet balances", async t => {
  let raw;
  t.mock.method(rpc, "getTransaction", async () => ({ status: "SUCCESS", ledger: 300, returnValue: raw }));
  raw = nativeToScVal(limits.map(integer));
  for (const method of ["mint_shares", "redeem_amount", "redeem_shares", "redeem_all"]) {
    assert.deepEqual((await checkReceipt("test", method)).returned, limits.map(String));
  }
  raw = integer(amount);
  for (const method of ["wrap_amount", "wrap_shares", "unwrap", "claim", "mint_senior", "mint_junior", "redeem_senior", "redeem_junior"]) {
    assert.deepEqual((await checkReceipt("test", method)).returned, ["12345678901234567"]);
  }
  for (const [i, outcome] of ["Positive rebase", "Buffered", "Shortfall"].entries()) {
    raw = nativeToScVal(i, { type: "u32" });
    assert.equal((await checkReceipt("test", "sync_epoch")).outcome, outcome);
  }
  raw = nativeToScVal(null);
  assert.equal((await checkReceipt("test", "transfer")).returned, undefined);
  raw = nativeToScVal(limits.slice(1).map(integer));
  const unknown = await checkReceipt("test", "redeem_all");
  assert.equal(unknown.phase, "Confirmed");
  assert.equal(unknown.returned, undefined);
  assert.equal((await checkReceipt("test", "mint_shares", user)).phase, "Confirmed");
});

test("single-asset zap encodes contract calls, decodes receipts, blocks self-sends, and maps errors", async t => {
  assert.ok(zapper && StrKey.isValidContract(zapper.contract) && StrKey.isValidContract(zapper.usdc));
  assert.equal(validRecipient(zapper.contract), false);
  const faucet = contractCall(user, { method: "faucet_usdc", amount: 100_000_000n });
  assert.equal(faucet.id, zapper.usdc);
  assert.equal(faucet.method, "faucet_mint");
  assert.deepEqual(faucet.args.map(a => scValToNative(a)), [user, 100_000_000n]);
  assert.throws(() => contractCall(user, { method: "faucet_usdc", amount: 0n }));

  const deadline = 1_800_000_000n;
  const perLeg = [275_000_000n, 125_000_000n, 60_000_000n, 40_000_000n];
  const zapIn = contractCall(user, {
    method: "zap_in",
    target: "sUSD",
    sharesOut: amount,
    maxUsdcIn: 510_000_000n,
    maxUsdcPerLeg: perLeg,
    minTargetOut: amount - 1n,
    deadline,
    quotedUsdcIn: 500_000_000n,
    quotedUsdcPerLeg: perLeg,
    quotedTargetOut: amount,
    slippageBps: 50,
  });
  assert.equal(zapIn.id, zapper.contract);
  assert.deepEqual(zapIn.args.map(a => scValToNative(a)), [user, 2, amount, 510_000_000n, perLeg, amount - 1n, deadline]);
  assert.equal(zapIn.args[1].type, "scvU32");
  assert.equal(zapIn.args[6].type, "scvU64");

  const zapOut = contractCall(user, {
    method: "zap_out",
    source: "xBASKET",
    amountIn: amount,
    minUsdcOut: 490_000_000n,
    minUsdcPerLeg: perLeg,
    deadline,
    quotedUsdcOut: 500_000_000n,
    quotedUsdcPerLeg: perLeg,
    slippageBps: 50,
  });
  assert.equal(zapOut.id, zapper.contract);
  assert.deepEqual(zapOut.args.map(a => scValToNative(a)), [user, 3, amount, 490_000_000n, perLeg, deadline]);
  assert.equal(zapOut.args[1].type, "scvU32");
  assert.equal(zapOut.args[5].type, "scvU64");

  assert.match(simulationError(zapper.contract, "Error(Contract, #9)").message, /expired/i);
  assert.match(simulationError(zapper.contract, "Error(Contract, #11)").message, /slippage/i);
  assert.match(simulationError(zapper.contract, "Error(Contract, #12)").message, /fewer tokens/i);

  let raw;
  t.mock.method(rpc, "getTransaction", async () => ({ status: "SUCCESS", ledger: 401, returnValue: raw }));
  raw = nativeToScVal({
    usdc_spent: integer(500_285_339n),
    usdc_refunded: integer(11_005_706n),
    target_out: integer(500_000_000_000_000n),
    usdc_per_leg: perLeg.map(integer),
  });
  const inReceipt = await checkReceipt("zapin", "zap_in");
  assert.deepEqual(inReceipt.zap, {
    kind: "in",
    usdc: "500285339",
    refunded: "11005706",
    targetOut: "500000000000000",
    perLeg: perLeg.map(String),
  });
  raw = nativeToScVal({
    usdc_out: integer(499_725_127n),
    usdc_per_leg: perLeg.map(integer),
  });
  const outReceipt = await checkReceipt("zapout", "zap_out");
  assert.deepEqual(outReceipt.zap, {
    kind: "out",
    usdc: "499725127",
    perLeg: perLeg.map(String),
  });
});

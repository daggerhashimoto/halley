// Only read the public network. Deployment and wallet operations are Testnet-only.
import assert from "node:assert/strict";
import { Account, Address, BASE_FEE, Contract, Networks, StrKey, TransactionBuilder, scValToNative, xdr } from "@stellar/stellar-sdk/base";
import { Server } from "@stellar/stellar-sdk/rpc";

const redStone = "CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF";
const reference = [
  ["deJAAA", "Janus Henderson AAA CLO", 18, 5500, 3, 300, "CC64WBDGS6QQP22QTTIACYIXT3WF7BBQEYOQPLTP7GTKYY7PZ74QYGSL"],
  ["deJTRSY", "Janus Henderson Treasury", 18, 2500, 4, 200, "CBI7UCH5KGSVQRO5H4SUCZUTZABCITZLRHQQZTWL2TK4RZ72TAR6IHRV"],
  ["CETES", "Etherfuse CETES", 7, 1200, 5, 500, "CAL6ER2TI6CTRAY6BFXWNWA7WTYXUXTQCHUBCIBU5O6KM3HJFG6Z6VXV"],
  ["XAUM", "Matrixdock Gold", 9, 800, 6, 1000, "CC2RBGYNCFBCVENIDL5BFBWPH4OUZM2UA3OD2K2N54GLMWCC4KWPVAGO"],
];

// Size one $100 pack per the vault's seven-decimal floor, rounding each quantity up
// to the smallest whole raw unit that reaches its target. No floating-point steps.
export function packUnits(bps, decimals, price8) {
  const price7 = BigInt(price8) / 10n;
  assert(price7 > 0n);
  return (BigInt(bps) * 100_000n * 10n ** BigInt(decimals) + price7 - 1n) / price7;
}

// Limit the public client config to this deployment and the dated benchmark.
export function clientConfig(manifest) {
  const { network, networkPassphrase, rpcUrl, contracts, riskSplit, reference: source, zapper } = manifest;
  assert.equal(network, "testnet");
  assert.equal(networkPassphrase, Networks.TESTNET);
  assert.equal(rpcUrl, "https://soroban-testnet.stellar.org");
  assert.ok(riskSplit?.contracts?.trancheVault && riskSplit.contracts.xBasket, "Missing Risk split deployment");
  assert.deepEqual(Object.keys(contracts.tokens), reference.map(row => row[0]));
  assert.equal(source.redStone, redStone);
  assert.equal(source.assets.length, reference.length);
  const assets = source.assets.map((asset, index) => {
    const { symbol, name, decimals, targetBps, group, deviationBps, mainnetToken, price8, observedAtUtc } = asset;
    assert.deepEqual([symbol, name, decimals, targetBps, group, deviationBps, mainnetToken], reference[index]);
    assert.equal(asset.packAmount, String(packUnits(targetBps, decimals, price8)));
    return { symbol, targetBps, price8, observedAtUtc };
  });
  const base = { networkPassphrase, rpcUrl, contracts, riskSplit: riskSplit.contracts,
    reference: { redStone, capturedAtUtc: source.capturedAtUtc, assets } };
  if (!zapper) return base;
  assert.ok(StrKey.isValidContract(zapper.usdc) && StrKey.isValidContract(zapper.contract), "Invalid Zapper deployment");
  assert.deepEqual(Object.keys(zapper.pools), reference.map(row => row[0]));
  return { ...base, zapper: { usdc: zapper.usdc, contract: zapper.contract, pools: zapper.pools } };
}

export async function snapshot() {
  const rpc = new Server("https://mainnet.sorobanrpc.com", { timeout: 18000 });
  const anonymous = StrKey.encodeEd25519PublicKey(new Uint8Array(32));
  async function view(id, method, ...args) {
    const tx = new TransactionBuilder(new Account(anonymous, "0"), { fee: BASE_FEE, networkPassphrase: Networks.PUBLIC })
      .addOperation(new Contract(id).call(method, ...args)).setTimeout(30).build();
    const result = await rpc.simulateTransaction(tx);
    assert(result.result, result.error || "Mainnet reference unavailable");
    return { ledger: result.latestLedger, value: scValToNative(result.result.retval) };
  }
  assert.equal((await view(redStone, "decimals")).value, 8);
  const assets = [];
  for (const [symbol, name, decimals, targetBps, group, deviationBps, mainnetToken] of reference) {
    const key = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), Address.fromString(mainnetToken).toScVal()]);
    const [ticker, precision, quote] = await Promise.all([
      view(mainnetToken, "symbol"), view(mainnetToken, "decimals"), view(redStone, "lastprice", key),
    ]);
    assert.equal(ticker.value, symbol);
    assert.equal(precision.value, decimals);
    const { timestamp, price } = quote.value;
    const age = Date.now() / 1000 - Number(timestamp);
    assert(age >= -60 && age <= 7 * 86400, symbol + " reference is too old or in the future");
    assets.push({ symbol, name, decimals, targetBps, group, deviationBps, mainnetToken,
      ledger: quote.ledger, observedAtUtc: new Date(Number(timestamp) * 1000).toISOString(),
      price8: String(price), packAmount: String(packUnits(targetBps, decimals, price)) });
  }
  assert.equal(assets.reduce((total, asset) => total + asset.targetBps, 0), 10000);
  return { redStone, capturedAtUtc: new Date().toISOString(), assets };
}

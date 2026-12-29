import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Networks, StrKey } from "@stellar/stellar-sdk/base";
import { clientConfig, snapshot } from "./all-weather.mjs";

const root = resolve(import.meta.dirname, "../..");
const output = resolve(root, "deployments/all-weather-testnet.json");
const progress = output + ".pending";
const identity = process.env.STELLAR_IDENTITY || "elastic-deployer";
const testnet = ["--source-account", identity, "--network", "testnet"];
const json = JSON.stringify;
const read = file => JSON.parse(readFileSync(file, "utf8"));
const write = (file, data) => {
  writeFileSync(file + ".new", json(data, null, 2) + "\n");
  renameSync(file + ".new", file);
};

function stellar(...args) {
  const { stdout, stderr, status, error } = spawnSync("stellar", args, { encoding: "utf8", cwd: root });
  if (error) throw error;
  if (status !== 0) throw Error(stderr || stdout);
  const result = stdout.trim().split("\n").at(-1);
  // Deployment can also log an upload and a WASM digest before the creation transaction.
  const hash = [...stderr.matchAll(/(?:tx\/|transaction hash:?\s*)([0-9a-f]{64})\b/gi)].at(-1)?.[1];
  return { result, hash };
}

function call(id, send, method, ...args) {
  console.log(send ? "Submitting" : "Reading", method, id);
  return stellar("contract", "invoke", "--id", id, ...testnet, "--send", send ? "yes" : "no", "--", method, ...args);
}

function view(id, method) {
  return JSON.parse(call(id, false, method).result);
}

async function deploy() {
  assert(!process.env.STELLAR_NETWORK || process.env.STELLAR_NETWORK === "testnet");
  assert(!existsSync(output), "Refusing to replace an existing Testnet deployment");
  assert.equal(existsSync(progress), process.argv[2] === "--resume", "Use --resume only after checking the pending deployment");
  const admin = stellar("keys", "address", identity).result;
  assert(StrKey.isValidEd25519PublicKey(admin));
  const manifest = existsSync(progress) ? read(progress) : {
    network: "testnet", rpcUrl: "https://soroban-testnet.stellar.org", networkPassphrase: Networks.TESTNET,
    admin, deployedAtUtc: new Date().toISOString(), reference: await snapshot(),
    contracts: { tokens: {} }, wasmSha256: {}, transactions: {},
  };
  assert.equal(manifest.admin, admin);
  assert.equal(manifest.networkPassphrase, Networks.TESTNET);
  const { contracts, reference: { assets }, transactions } = manifest;
  const save = () => write(progress, manifest);
  mkdirSync(resolve(root, "deployments"), { recursive: true });
  save();
  function contract(ids, key, wasm, ...args) {
    const path = resolve(root, "target/contracts/" + wasm + ".wasm");
    const sha = createHash("sha256").update(readFileSync(path)).digest("hex");
    if (ids[key]) {
      assert.equal(manifest.wasmSha256[key], sha);
      return ids[key];
    }
    console.log("Deploying", key);
    const { result, hash } = stellar("contract", "deploy", "--wasm", path, ...testnet, "--", ...args);
    assert(StrKey.isValidContract(result), result);
    ids[key] = result;
    manifest.wasmSha256[key] = sha;
    transactions[key] = hash;
    save();
    console.log(key, result);
    return result;
  }
  function send(id, method, ...args) {
    if (transactions[method]) return;
    const { result, hash } = call(id, true, method, ...args);
    transactions[method] = hash ?? true;
    if (method === "initialize") manifest.initialization = { txHash: hash, lockedSeedShares: JSON.parse(result) };
    save();
  }

  for (const { symbol, decimals, name } of assets) {
    contract(contracts.tokens, symbol, "mock_token",
      "--admin", admin, "--decimals", String(decimals), "--name", "Test " + name, "--symbol", symbol);
  }
  const pack = assets.map(a => ({ token: contracts.tokens[a.symbol], amount: a.packAmount }));
  const feeds = assets.map((a, i) => ({
    asset: { Stellar: pack[i].token }, group: a.group, base_price: String(BigInt(a.price8) * 1_000_000n),
    source: "Simulated", quote: "Usd",
  }));
  const oracle = contract(contracts, "stressOracle", "stress_oracle", "--admin", admin, "--feeds", json(feeds));
  const faucet = contract(contracts, "basketFaucet", "basket_faucet", "--pack", json(pack));
  const vault = contract(contracts, "elasticVault", "elastic_vault", "--admin", admin);
  contract(contracts, "weUsd", "weusd_wrapper", "--eusd", vault);
  assert.deepEqual(view(faucet, "pack"), pack);
  send(faucet, "mint_basket_pack", "--user", admin, "--pack_multiplier", "2");
  const configs = assets.map((a, i) => {
    const price = BigInt(a.price8) / 10n;
    return {
      token: pack[i].token, token_decimals: a.decimals, oracle, oracle_asset: feeds[i].asset,
      oracle_decimals: 14, use_median: false, max_staleness_secs: 129600, max_deviation_bps: a.deviationBps,
      min_price_usd: String(price / 10n), max_price_usd: String(price * 10n),
    };
  });
  const seed = pack.map(p => String(BigInt(p.amount) * 2n));
  send(vault, "initialize", "--assets", json(configs), "--seed_amounts", json(seed));
  const initialSnapshot = view(vault, "snapshot_info");
  const initialBasketState = view(vault, "basket_state");
  assert.deepEqual(view(vault, "asset_configs"), configs);
  assert.equal(initialBasketState.length, assets.length);
  for (const [i, row] of initialBasketState.entries()) {
    assert.equal(row.token, pack[i].token);
    assert.equal(row.pool_balance, seed[i]);
    assert.equal(row.token_decimals, assets[i].decimals);
    assert.equal(BigInt(row.price_usd), BigInt(assets[i].price8) / 10n);
    const target = BigInt(assets[i].targetBps) * 200_000n;
    const extra = BigInt(row.value_usd) - target;
    assert(extra >= 0n && extra < 100n, "Unexpected initial allocation");
  }
  Object.assign(manifest.initialization, { initialSnapshot, initialBasketState });
  send(oracle, "set_public_demo", "--public", "true");
  save();
  renameSync(progress, output);
  console.log("Verified the All-Weather vault.", output);
  console.log("For Risk split run from the repo root: STELLAR_MANIFEST=" + output + " bash scripts/deploy-v2-testnet.sh");
}

if (process.argv[2] === "--deploy" || process.argv[2] === "--resume") await deploy();
else if (process.argv[2] === "--config") console.log(json(clientConfig(read(output)), null, 2));
else if (!process.argv[2]) console.log(json(await snapshot(), null, 2));
else throw Error("Use --deploy, --resume, --config or no arguments for a read-only reference snapshot.");

#!/usr/bin/env node
/**
 * Tranched Omnichain Yield Vault ("Halley Omnichain Yield" — 0% Merkl, 100% Organic)
 * Full Testnet Deployer & Live Cross-Chain Tranche Smoke Test.
 *
 * Basket (4 uncorrelated 100% organic yield engines, 0% Merkl subsidies):
 *   - 30% hSUSDAI    (8 dec,  ERC-4626 USD.AI sUSDai,       CrossChainRateOracle)
 *   - 25% hSUSDE     (8 dec,  ERC-4626 Ethena sUSDe,        CrossChainRateOracle)
 *   - 25% hSYRUPUSDC (6 dec,  ERC-4626 Maple syrupUSDC,     CrossChainRateOracle)
 *   - 20% deJAAA     (18 dec, Native Stellar AAA CLO DeRWA, StressOracle)
 *
 * Full Tranched Stack (custom branded, 75% configurable senior yield share):
 *   - ElasticVault:  "Halley Omnichain Yield Reserve" (hyUSD,  7 dec)
 *   - WeUsd:         "Halley Omnichain Yield"         (hYIELD, 13 dec)
 *   - TrancheVault:  "Halley Omnichain Senior Yield"  (syUSD,  7 dec, senior_yield_share_bps = 7500)
 *   - XBasketToken:  "Halley Omnichain Junior Yield"  (xYIELD, 13 dec)
 *   - BasketZapper:  atomic 1-tx USDC <-> hyUSD / hYIELD / syUSD / xYIELD
 *
 * Subcommands:
 *   PRIVATE_KEY=0x... node scripts/deploy-omnichain-tranched-testnet.mjs --deploy-rails
 *   node scripts/deploy-omnichain-tranched-testnet.mjs --deploy-vault
 *   PRIVATE_KEY=0x... node scripts/deploy-omnichain-tranched-testnet.mjs --smoke-test
 *   PRIVATE_KEY=0x... node scripts/deploy-omnichain-tranched-testnet.mjs --all
 */

import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";

const ROOT = resolve(import.meta.dirname, "..");
const requireFromFrontend = createRequire(resolve(ROOT, "frontend/package.json"));
const {
  Address,
  Contract,
  Keypair,
  Networks,
  StrKey,
  TransactionBuilder,
  BASE_FEE,
  nativeToScVal,
  xdr,
} = requireFromFrontend("@stellar/stellar-sdk/base");
const { Server, Api } = requireFromFrontend("@stellar/stellar-sdk/rpc");

const STELLAR_RPC = "https://soroban-testnet.stellar.org";
const STELLAR_IDENTITY = process.env.STELLAR_IDENTITY || "elastic-deployer";
const STELLAR_EID = 40600;
const EVM_EID = 40231; // Arbitrum Sepolia (live LZ V2 testnet pathway <-> Stellar 40600)
const EVM_CHAIN_ID = 421614;
const EVM_RPC_URL = process.env.EVM_RPC_URL || "https://sepolia-rollup.arbitrum.io/rpc";
const SENIOR_YIELD_SHARE_BPS = Number(process.env.SENIOR_YIELD_SHARE_BPS || "7500");

const LZ_TESTNET = {
  stellarEndpoint: "CALTBA5S6GRJEHAXFP45LGGLKWWAF7HTZCPNUBUJF2HWWRRLQNV35AIV",
  stellarUln: "CCMLPCAWCPIIMXOHJJKU3NZLOFTT2O6QTB2UUFPN6SEHLK35QRHVKKMB",
  stellarActiveDvn: "CB7EWGPRGD3R3CD2DIYIVXMOEFDINVBGBFFQLFMEMXFWJFJIMHA7ZLSA",
  evmEndpoint: "0x6edce65403992e310a62460808c4b910d972f10f",
};
const BASE_USD_ORACLE = "CBOZELJIDVKHU2KS5RN3A4QZCMTSXHF4TDXBETWN7SB77XCO44YOQLJW";
const BASE_USDC = "CBJVSSAVA56GFQIMJEH7YQWN5EDM74BW2NCKSPRU5TL47FANQNWTV3TL";

const AW_PATH = resolve(ROOT, "deployments/all-weather-testnet.json");
const FT_PATH = resolve(ROOT, "frontend/lib/testnet.json");
const MANIFEST_PATH = resolve(ROOT, "deployments/omnichain-tranched-testnet.json");

const WASM_OFT = resolve(ROOT, "target/contracts/cross_chain_oft.wasm");
const WASM_ORACLE = resolve(ROOT, "target/contracts/cross_chain_oracle.wasm");
const WASM_VAULT = resolve(ROOT, "target/contracts/elastic_vault.wasm");
const WASM_WEUSD = resolve(ROOT, "target/contracts/weusd_wrapper.wasm");
const WASM_TRANCHE = resolve(ROOT, "target/contracts/tranche_vault.wasm");
const WASM_XBASKET = resolve(ROOT, "target/contracts/xbasket_token.wasm");
const WASM_SUSHI = resolve(ROOT, "target/contracts/mock_sushi_pool.wasm");
const WASM_ZAPPER = resolve(ROOT, "target/contracts/basket_zapper.wasm");

const ENV_PATH = `${process.env.HOME}/.foundry/bin:${process.env.HOME}/.cargo/bin:/opt/homebrew/bin:${process.env.PATH}`;

function loadJson(p) {
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
}

function saveManifest(m) {
  mkdirSync(resolve(ROOT, "deployments"), { recursive: true });
  writeFileSync(MANIFEST_PATH, JSON.stringify(m, null, 2) + "\n");
}

function sha256File(p) {
  return createHash("sha256").update(readFileSync(p)).digest("hex");
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    cwd: opts.cwd || ROOT,
    env: { ...process.env, PATH: ENV_PATH, ...(opts.env || {}) },
  });
  if (res.error) throw res.error;
  if (res.status !== 0 && !opts.allowFailure) {
    throw new Error(`${cmd} ${args.join(" ")} failed (exit ${res.status}):\n${res.stderr || res.stdout}`);
  }
  return { status: res.status, stdout: (res.stdout || "").trim(), stderr: (res.stderr || "").trim() };
}

function stellarView(contractId, ...fnArgs) {
  const { stdout } = run("stellar", [
    "contract", "invoke",
    "--id", contractId,
    "--source-account", STELLAR_IDENTITY,
    "--network", "testnet",
    "--send", "no",
    "--", ...fnArgs,
  ]);
  const line = stdout.split("\n").filter(Boolean).at(-1);
  return JSON.parse(line);
}

function stellarSend(contractId, ...fnArgs) {
  const { stdout, stderr } = run("stellar", [
    "contract", "invoke",
    "--id", contractId,
    "--source-account", STELLAR_IDENTITY,
    "--network", "testnet",
    "--send", "yes",
    "--", ...fnArgs,
  ]);
  const line = stdout.split("\n").filter(Boolean).at(-1);
  const hashMatch = (stderr + "\n" + stdout).match(/\b([0-9a-f]{64})\b/g);
  const txHash = hashMatch ? hashMatch.at(-1) : null;
  let value = null;
  if (line) {
    try {
      value = JSON.parse(line);
    } catch {
      value = line;
    }
  }
  return { value, txHash };
}

function stellarDeployWithSalt(wasmPath, saltHex, ...ctorArgs) {
  const { stdout, stderr } = run("stellar", [
    "contract", "deploy",
    "--wasm", wasmPath,
    "--salt", saltHex,
    "--source-account", STELLAR_IDENTITY,
    "--network", "testnet",
    "--", ...ctorArgs,
  ]);
  const address = stdout.split("\n").filter(Boolean).at(-1);
  const hashMatch = (stderr + "\n" + stdout).match(/\b([0-9a-f]{64})\b/g);
  const txHash = hashMatch ? hashMatch.at(-1) : null;
  return { address, txHash };
}

function stellarDeploy(wasmPath, label, ...ctorArgs) {
  const salt = createHash("sha256").update(`${Date.now()}-${label}-${randomBytes(4).toString("hex")}`).digest("hex");
  return stellarDeployWithSalt(wasmPath, salt, ...ctorArgs);
}

function stellarAddressToBytes32Hex(strkey) {
  const raw = strkey.startsWith("C")
    ? StrKey.decodeContract(strkey)
    : StrKey.decodeEd25519PublicKey(strkey);
  return "0x" + Buffer.from(raw).toString("hex");
}

function evmAddressToBytes32Hex(addr) {
  return "0x" + addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

function encodeLzReceiveType3OptionHex(gas) {
  const buf = Buffer.alloc(22);
  buf.writeUInt16BE(3, 0);
  buf.writeUInt8(1, 2);
  buf.writeUInt16BE(17, 3);
  buf.writeUInt8(1, 5);
  Buffer.from(BigInt(gas).toString(16).padStart(32, "0"), "hex").copy(buf, 6);
  return buf.toString("hex");
}

function encodeOAppUlnConfigXdr(requiredDvns) {
  const ulnStruct = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("confirmations"), val: nativeToScVal(0n, { type: "u64" }) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("optional_dvn_threshold"), val: xdr.ScVal.scvU32(0) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("optional_dvns"), val: xdr.ScVal.scvVec([]) }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("required_dvns"),
      val: xdr.ScVal.scvVec(requiredDvns.map(a => Address.fromString(a).toScVal())),
    }),
  ]);
  const oappUln = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("uln_config"), val: ulnStruct }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("use_default_confirmations"), val: xdr.ScVal.scvBool(true) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("use_default_optional_dvns"), val: xdr.ScVal.scvBool(true) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("use_default_required_dvns"), val: xdr.ScVal.scvBool(false) }),
  ]);
  return Buffer.from(oappUln.toXDR());
}

async function submitSorobanTx(contractId, method, args, secret) {
  const rpc = new Server(STELLAR_RPC);
  const kp = Keypair.fromSecret(secret);
  const account = await rpc.getAccount(kp.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();
  const prepared = await rpc.prepareTransaction(tx);
  prepared.sign(kp);
  const sent = await rpc.sendTransaction(prepared);
  if (sent.status === "ERROR") {
    throw new Error(`sendTransaction failed: ${JSON.stringify(sent.errorResult)}`);
  }
  for (let i = 0; i < 30; i++) {
    const status = await rpc.getTransaction(sent.hash);
    if (status.status === Api.GetTransactionStatus.SUCCESS) return { hash: sent.hash, status };
    if (status.status === Api.GetTransactionStatus.FAILED) {
      throw new Error(`Soroban tx failed: ${sent.hash}`);
    }
    await new Promise(r => setTimeout(r, 1500));
  }
  throw new Error(`Timed out waiting for Soroban tx ${sent.hash}`);
}

function parseNativeFee(raw) {
  const m = raw.match(/\(?\s*(\d+)/);
  if (!m) throw new Error(`Could not parse nativeFee from: ${raw}`);
  return m[1];
}

function parseTxHash(raw) {
  const m = raw.match(/transactionHash\s+(0x[0-9a-fA-F]{64})/);
  if (!m) throw new Error(`Could not parse transactionHash from:\n${raw}`);
  return m[1];
}

async function waitAndDeliverEvmToStellar(evmTxHash, targetStellarContract, label, secret) {
  const deployer = run("stellar", ["keys", "address", STELLAR_IDENTITY]).stdout;
  const scanUrl = `https://scan-testnet.layerzero-api.com/v1/messages/tx/${evmTxHash}`;
  console.log(`  [${label}] Tracking LZ: https://testnet.layerzeroscan.com/tx/${evmTxHash}`);

  let verifiedAt = null;
  for (let attempt = 0; attempt < 90; attempt++) {
    await new Promise(r => setTimeout(r, 5000));
    let msg;
    try {
      const resp = await fetch(scanUrl);
      if (!resp.ok) continue;
      const json = await resp.json();
      msg = json?.data?.[0];
    } catch {
      continue;
    }
    if (!msg) continue;

    const statusName = msg?.status?.name;
    const dvnStatus = msg?.verification?.dvn?.status;
    const sealerStatus = msg?.verification?.sealer?.status;
    if (statusName === "DELIVERED") {
      const dstHash = msg?.destination?.tx?.txHash || "delivered-by-executor";
      console.log(`  [${label}] Auto-delivered by Executor! Stellar tx: ${dstHash}`);
      return dstHash;
    }

    if (sealerStatus === "SUCCEEDED" || msg?.destination?.status === "PAYLOAD_STORED") {
      if (!verifiedAt) {
        verifiedAt = Date.now();
        console.log(`  [${label}] Verification committed! Waiting briefly for Executor...`);
      }
      if (Date.now() - verifiedAt >= 10_000) {
        const srcEid = Number(msg.pathway.srcEid);
        const senderHex = evmAddressToBytes32Hex(msg.pathway.sender.address).slice(2);
        const nonce = BigInt(msg.pathway.nonce);
        const guidHex = msg.guid.replace(/^0x/, "");
        const payloadHex = msg.source.tx.payload.replace(/^0x/, "");

        const originVal = xdr.ScVal.scvMap([
          new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("nonce"), val: nativeToScVal(nonce, { type: "u64" }) }),
          new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("sender"), val: xdr.ScVal.scvBytes(Buffer.from(senderHex, "hex")) }),
          new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("src_eid"), val: xdr.ScVal.scvU32(srcEid) }),
        ]);

        console.log(`  [${label}] Calling permissionless lz_receive on ${targetStellarContract}...`);
        try {
          const { hash } = await submitSorobanTx(
            targetStellarContract,
            "lz_receive",
            [
              Address.fromString(deployer).toScVal(),
              originVal,
              xdr.ScVal.scvBytes(Buffer.from(guidHex, "hex")),
              xdr.ScVal.scvBytes(Buffer.from(payloadHex, "hex")),
              xdr.ScVal.scvBytes(Buffer.alloc(0)),
              nativeToScVal(0n, { type: "i128" }),
            ],
            secret,
          );
          console.log(`  [${label}] Delivered on Stellar Testnet! tx: ${hash}`);
          return hash;
        } catch (err) {
          console.warn(`  [${label}] lz_receive retry (${err.message}); re-checking status...`);
        }
      }
    } else if (attempt % 4 === 0) {
      console.log(`  [${label}] Waiting (status=${statusName || "PENDING"}, dvn=${dvnStatus || "WAITING"}, sealer=${sealerStatus || "WAITING"})...`);
    }
  }
  throw new Error(`Timed out waiting for LZ delivery of ${label} (${evmTxHash})`);
}

function rawAmountForUsd7(targetUsd7, tokenDec, priceRaw, oracleDec) {
  const price7 =
    oracleDec >= 7
      ? BigInt(priceRaw) / 10n ** BigInt(oracleDec - 7)
      : BigInt(priceRaw) * 10n ** BigInt(7 - oracleDec);
  const num = targetUsd7 * 10n ** BigInt(tokenDec);
  return (num + price7 - 1n) / price7;
}

async function deployRails() {
  const pk = process.env.PRIVATE_KEY;
  if (!pk) throw new Error("Set PRIVATE_KEY=0x... for --deploy-rails");

  const lz = LZ_TESTNET;
  const baseUsdOracle = BASE_USD_ORACLE;
  const baseUsdc = BASE_USDC;
  const deployer = run("stellar", ["keys", "address", STELLAR_IDENTITY]).stdout;
  const deployerBytes32 = stellarAddressToBytes32Hex(deployer);
  const secret = run("stellar", ["keys", "show", STELLAR_IDENTITY]).stdout;

  console.log("==> [Rails 1/4] Deploying 3 Stellar Testnet OFTs (hSUSDAI 8d, hSUSDE 8d, hSYRUPUSDC 6d) + CrossChainRateOracle...");
  const hSusdai = stellarDeploy(
    WASM_OFT, "oft-hsusdai",
    "--owner", deployer, "--endpoint", lz.stellarEndpoint, "--delegate", deployer,
    "--name", "Halley Bridged USD.AI sUSDai", "--symbol", "hSUSDAI",
  ).address;
  const hSusde = stellarDeploy(
    WASM_OFT, "oft-hsusde",
    "--owner", deployer, "--endpoint", lz.stellarEndpoint, "--delegate", deployer,
    "--name", "Halley Bridged Ethena sUSDe", "--symbol", "hSUSDE",
  ).address;
  const hSyrup = stellarDeploy(
    WASM_OFT, "oft-hsyrupusdc",
    "--owner", deployer, "--endpoint", lz.stellarEndpoint, "--delegate", deployer,
    "--name", "Halley Bridged Maple syrupUSDC", "--symbol", "hSYRUPUSDC",
  ).address;
  // Maple syrupUSDC uses 6 decimals natively -> configure 6-decimal lossless wire mode!
  stellarSend(hSyrup, "set_decimals", "--decimals", "6");

  const baseOracleJson = JSON.stringify({
    oracle: baseUsdOracle,
    asset: { Stellar: baseUsdc },
    oracle_decimals: 14,
  });
  const ccOracle = stellarDeploy(
    WASM_ORACLE, "cc-oracle-tranched",
    "--owner", deployer, "--endpoint", lz.stellarEndpoint, "--delegate", deployer,
    "--base_oracle", baseOracleJson,
  ).address;

  for (const tok of [hSusdai, hSusde, hSyrup]) {
    stellarSend(
      ccOracle, "register_asset",
      "--token", tok,
      "--min_rate_1e18", "500000000000000000",
      "--max_rate_1e18", "3000000000000000000",
    );
  }

  console.log(`    hSUSDAI    (8d): ${hSusdai} (dec=${stellarView(hSusdai, "decimals")})`);
  console.log(`    hSUSDE     (8d): ${hSusde} (dec=${stellarView(hSusde, "decimals")})`);
  console.log(`    hSYRUPUSDC (6d): ${hSyrup} (dec=${stellarView(hSyrup, "decimals")})`);
  console.log(`    CrossChainRateOracle: ${ccOracle}`);

  const hSusdaiB32 = stellarAddressToBytes32Hex(hSusdai);
  const hSusdeB32 = stellarAddressToBytes32Hex(hSusde);
  const hSyrupB32 = stellarAddressToBytes32Hex(hSyrup);
  const ccOracleB32 = stellarAddressToBytes32Hex(ccOracle);

  console.log("\n==> [Rails 2/4] Deploying 3-asset ERC-4626 + OFTAdapter + BaseRatePusher on Arbitrum Sepolia (40231)...");
  const forgeOut = run(
    "forge",
    ["script", "script/DeployOmnichainYieldTestnet.s.sol", "--rpc-url", EVM_RPC_URL, "--broadcast"],
    {
      cwd: resolve(ROOT, "evm"),
      env: {
        PRIVATE_KEY: pk,
        LZ_ENDPOINT: lz.evmEndpoint,
        STELLAR_EID: String(STELLAR_EID),
        STELLAR_OFT_SUSDAI: hSusdaiB32,
        STELLAR_OFT_SUSDE: hSusdeB32,
        STELLAR_OFT_SYRUP: hSyrupB32,
        STELLAR_ORACLE: ccOracleB32,
      },
    },
  ).stdout;

  const parseAddr = label => {
    const m = forgeOut.match(new RegExp(`${label}:\\s*(0x[0-9a-fA-F]{40})`));
    if (!m) throw new Error(`Could not parse ${label} from forge output:\n${forgeOut}`);
    return m[1];
  };
  const evm = {
    eid: EVM_EID,
    chainId: EVM_CHAIN_ID,
    rpcUrl: EVM_RPC_URL,
    lzEndpoint: lz.evmEndpoint,
    deployer: parseAddr("deployer"),
    mockUsdc6: parseAddr("mockUsdc6"),
    mockUsd18: parseAddr("mockUsd18"),
    mockSusdaiVault: parseAddr("mockSusdaiVault"),
    mockSusdeVault: parseAddr("mockSusdeVault"),
    mockSyrupVault: parseAddr("mockSyrupVault"),
    susdaiAdapter: parseAddr("susdaiAdapter"),
    susdeAdapter: parseAddr("susdeAdapter"),
    syrupAdapter: parseAddr("syrupAdapter"),
    ratePusher: parseAddr("ratePusher"),
  };
  console.log("    Arbitrum Sepolia contracts deployed:", JSON.stringify({
    susdaiAdapter: evm.susdaiAdapter,
    susdeAdapter: evm.susdeAdapter,
    syrupAdapter: evm.syrupAdapter,
    ratePusher: evm.ratePusher,
  }));

  console.log("\n==> [Rails 3/4] Wiring Stellar OApp peers, enforced options, and active Stellar Testnet DVN...");
  const gasOptBytes = Buffer.from(encodeLzReceiveType3OptionHex(250_000), "hex");
  const ulnBytes = encodeOAppUlnConfigXdr([lz.stellarActiveDvn]);

  for (const [label, stellarContract, evmAddr, isOft] of [
    ["hSUSDAI", hSusdai, evm.susdaiAdapter, true],
    ["hSUSDE", hSusde, evm.susdeAdapter, true],
    ["hSYRUPUSDC", hSyrup, evm.syrupAdapter, true],
    ["CrossChainRateOracle", ccOracle, evm.ratePusher, false],
  ]) {
    const peerBuf = Buffer.from(evmAddressToBytes32Hex(evmAddr).slice(2), "hex");
    await submitSorobanTx(stellarContract, "set_peer", [xdr.ScVal.scvU32(EVM_EID), xdr.ScVal.scvBytes(peerBuf)], secret);
    if (isOft) {
      const optParam = xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("eid"), val: xdr.ScVal.scvU32(EVM_EID) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("msg_type"), val: xdr.ScVal.scvU32(1) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("options"), val: xdr.ScVal.scvBytes(gasOptBytes) }),
      ]);
      await submitSorobanTx(stellarContract, "set_enforced_options", [xdr.ScVal.scvVec([optParam])], secret);
    }
    const mkParam = configType =>
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("config"), val: xdr.ScVal.scvBytes(ulnBytes) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("config_type"), val: xdr.ScVal.scvU32(configType) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("eid"), val: xdr.ScVal.scvU32(EVM_EID) }),
      ]);
    await submitSorobanTx(
      lz.stellarEndpoint,
      "set_config",
      [
        Address.fromString(deployer).toScVal(),
        Address.fromString(stellarContract).toScVal(),
        Address.fromString(lz.stellarUln).toScVal(),
        xdr.ScVal.scvVec([mkParam(2), mkParam(3)]),
      ],
      secret,
    );
    console.log(`    Wired ${label} <-> ${evmAddr}`);
  }

  console.log("\n==> [Rails 4/4] Pushing initial 3-asset rates & bridging 2,000 of each share token Arb Sepolia -> Stellar...");
  const pending = [];

  const rateQuote = run("cast", [
    "call", "--rpc-url", EVM_RPC_URL, evm.ratePusher,
    "quotePushRates(uint32,bytes)((uint256,uint256))", String(STELLAR_EID), "0x",
  ]).stdout;
  const rateFeeWei = parseNativeFee(rateQuote);
  const rateTxOut = run("cast", [
    "send", "--rpc-url", EVM_RPC_URL, "--private-key", pk, "--value", rateFeeWei,
    evm.ratePusher, "pushRates(uint32,bytes)", String(STELLAR_EID), "0x",
  ]).stdout;
  pending.push({ label: "RatePush3", evmTxHash: parseTxHash(rateTxOut), target: ccOracle });

  for (const [label, tok, adapter, stellarOft, amtLd] of [
    ["msUSDai", evm.mockSusdaiVault, evm.susdaiAdapter, hSusdai, "2000000000000000000000"],
    ["msUSDe", evm.mockSusdeVault, evm.susdeAdapter, hSusde, "2000000000000000000000"],
    ["msyrupUSDC", evm.mockSyrupVault, evm.syrupAdapter, hSyrup, "2000000000"], // 2,000 * 1e6
  ]) {
    run("cast", ["send", "--rpc-url", EVM_RPC_URL, "--private-key", pk, tok, "approve(address,uint256)", adapter, amtLd]);
    const spTuple = `(${STELLAR_EID},${deployerBytes32},${amtLd},${amtLd},0x,0x,0x)`;
    const qRaw = run("cast", [
      "call", "--rpc-url", EVM_RPC_URL, adapter,
      "quoteSend((uint32,bytes32,uint256,uint256,bytes,bytes,bytes),bool)((uint256,uint256))",
      spTuple, "false",
    ]).stdout;
    const feeWei = parseNativeFee(qRaw);
    const sRaw = run("cast", [
      "send", "--rpc-url", EVM_RPC_URL, "--private-key", pk, "--value", feeWei,
      adapter,
      "send((uint32,bytes32,uint256,uint256,bytes,bytes,bytes),(uint256,uint256),address)",
      spTuple, `(${feeWei},0)`, evm.deployer,
    ]).stdout;
    pending.push({ label, evmTxHash: parseTxHash(sRaw), target: stellarOft });
  }

  const delivered = {};
  for (const item of pending) {
    const stellarTx = await waitAndDeliverEvmToStellar(item.evmTxHash, item.target, item.label, secret);
    delivered[item.label] = { evmTxHash: item.evmTxHash, stellarTxHash: stellarTx };
  }

  const balSusdai = stellarView(hSusdai, "balance", "--account", deployer);
  const balSusde = stellarView(hSusde, "balance", "--account", deployer);
  const balSyrup = stellarView(hSyrup, "balance", "--account", deployer);
  console.log(`\nBridged balances on Stellar Testnet: hSUSDAI=${Number(balSusdai) / 1e8}, hSUSDE=${Number(balSusde) / 1e8}, hSYRUPUSDC=${Number(balSyrup) / 1e6}`);

  const manifest = loadJson(MANIFEST_PATH);
  manifest.layerzero = lz;
  manifest.rails = {
    deployedAtUtc: new Date().toISOString(),
    stellar: {
      eid: STELLAR_EID,
      deployer,
      deployerBytes32,
      hSUSDAI: hSusdai,
      hSUSDE: hSusde,
      hSYRUPUSDC: hSyrup,
      crossChainRateOracle: ccOracle,
      baseUsdOracle,
      baseUsdc,
    },
    evm,
    initialBridgeMessages: delivered,
  };
  saveManifest(manifest);
  console.log(`Saved rails to ${MANIFEST_PATH}`);
}

async function deployVault() {
  const manifest = loadJson(MANIFEST_PATH);
  if (!manifest.rails?.stellar?.hSYRUPUSDC) throw new Error("Run --deploy-rails first.");

  const aw = loadJson(AW_PATH);
  const ft = loadJson(FT_PATH);
  const admin = manifest.rails.stellar.deployer;
  const usdc = ft.zapper.usdc;
  const { hSUSDAI, hSUSDE, hSYRUPUSDC, crossChainRateOracle: ccOracle } = manifest.rails.stellar;
  const deJaaa = ft.contracts.tokens.deJAAA;
  const stressOracle = ft.contracts.stressOracle;
  const poolDeJaaa = ft.zapper.pools.deJAAA.pool;

  console.log("==> [Vault 1/7] Reading live oracle prices for 30% hSUSDAI / 25% hSUSDE / 25% hSYRUPUSDC / 20% deJAAA...");
  const pSusdai = stellarView(ccOracle, "lastprice", "--asset", JSON.stringify({ Stellar: hSUSDAI }));
  const pSusde = stellarView(ccOracle, "lastprice", "--asset", JSON.stringify({ Stellar: hSUSDE }));
  const pSyrup = stellarView(ccOracle, "lastprice", "--asset", JSON.stringify({ Stellar: hSYRUPUSDC }));
  const pJaaa = stellarView(stressOracle, "lastprice", "--asset", JSON.stringify({ Stellar: deJaaa }));
  console.log(`    hSUSDAI:    $${Number(pSusdai.price) / 1e8}`);
  console.log(`    hSUSDE:     $${Number(pSusde.price) / 1e8}`);
  console.log(`    hSYRUPUSDC: $${Number(pSyrup.price) / 1e8}`);
  console.log(`    deJAAA:     $${Number(pJaaa.price) / 1e14}`);

  console.log("\n==> [Vault 2/7] Deploying ElasticVault (hyUSD) and WeUsd (hYIELD)...");
  const vaultDep = stellarDeploy(WASM_VAULT, "tranched-v2-vault", "--admin", admin);
  const vaultId = vaultDep.address;
  stellarSend(vaultId, "set_metadata", "--name", "Halley Omnichain Yield Reserve", "--symbol", "hyUSD");

  const hyieldDep = stellarDeploy(WASM_WEUSD, "tranched-v2-hyield", "--eusd", vaultId);
  const hyieldId = hyieldDep.address;
  stellarSend(hyieldId, "set_metadata", "--name", "Halley Omnichain Yield", "--symbol", "hYIELD");
  console.log(`    hyUSD:  ${vaultId}`);
  console.log(`    hYIELD: ${hyieldId}`);

  console.log("\n==> [Vault 3/7] Initializing ElasticVault ($200 seed: 30/25/25/20)...");
  const USD7 = 10_000_000n;
  const seedSusdai = rawAmountForUsd7(60n * USD7, 8, pSusdai.price, 8);
  const seedSusde = rawAmountForUsd7(50n * USD7, 8, pSusde.price, 8);
  const seedSyrup = rawAmountForUsd7(50n * USD7, 6, pSyrup.price, 8);
  const seedJaaa = rawAmountForUsd7(40n * USD7, 18, pJaaa.price, 14);
  stellarSend(deJaaa, "faucet_mint", "--to", admin, "--amount", seedJaaa.toString());

  const assetConfigs = [
    {
      token: hSUSDAI, token_decimals: 8, oracle: ccOracle, oracle_asset: { Stellar: hSUSDAI },
      oracle_decimals: 8, use_median: false, max_staleness_secs: 86400, max_deviation_bps: 300,
      min_price_usd: "5000000", max_price_usd: "30000000",
    },
    {
      token: hSUSDE, token_decimals: 8, oracle: ccOracle, oracle_asset: { Stellar: hSUSDE },
      oracle_decimals: 8, use_median: false, max_staleness_secs: 86400, max_deviation_bps: 300,
      min_price_usd: "5000000", max_price_usd: "30000000",
    },
    {
      token: hSYRUPUSDC, token_decimals: 6, oracle: ccOracle, oracle_asset: { Stellar: hSYRUPUSDC },
      oracle_decimals: 8, use_median: false, max_staleness_secs: 86400, max_deviation_bps: 300,
      min_price_usd: "5000000", max_price_usd: "30000000",
    },
    {
      token: deJaaa, token_decimals: 18, oracle: stressOracle, oracle_asset: { Stellar: deJaaa },
      oracle_decimals: 14, use_median: false, max_staleness_secs: 86400, max_deviation_bps: 300,
      min_price_usd: "5000000", max_price_usd: "30000000",
    },
  ];
  const initRes = stellarSend(
    vaultId, "initialize",
    "--assets", JSON.stringify(assetConfigs),
    "--seed_amounts", JSON.stringify([seedSusdai.toString(), seedSusde.toString(), seedSyrup.toString(), seedJaaa.toString()]),
  );
  const initialSnapshot = stellarView(vaultId, "snapshot_info");
  const initialBasket = stellarView(vaultId, "basket_state");
  console.log(`    Initialized! lockedSeedShares=${initRes.value} NAV=$${Number(initialSnapshot.nav_usd) / 1e7}`);

  console.log(`\n==> [Vault 4/7] Deploying TrancheVault (syUSD, senior_yield_share_bps=${SENIOR_YIELD_SHARE_BPS}) & XBasketToken (xYIELD)...`);
  // Precompute deterministic TrancheVault ID so XBasketToken pins it at deploy time.
  const trancheSalt = randomBytes(32).toString("hex");
  const expectedTrancheId = run("stellar", [
    "contract", "id", "wasm", "--salt", trancheSalt,
    "--source-account", STELLAR_IDENTITY, "--network", "testnet",
  ]).stdout.split("\n").filter(Boolean).at(-1);

  const xyieldDep = stellarDeploy(WASM_XBASKET, "tranched-v2-xyield", "--vault", expectedTrancheId);
  const xyieldId = xyieldDep.address;

  const trancheDep = stellarDeployWithSalt(
    WASM_TRANCHE, trancheSalt,
    "--admin", admin, "--weusd", hyieldId, "--xbasket", xyieldId,
  );
  const trancheId = trancheDep.address;
  if (trancheId !== expectedTrancheId) {
    throw new Error(`TrancheVault address mismatch: got ${trancheId}, expected ${expectedTrancheId}`);
  }

  stellarSend(trancheId, "set_metadata", "--name", "Halley Omnichain Senior Yield", "--symbol", "syUSD");
  stellarSend(trancheId, "set_junior_metadata", "--name", "Halley Omnichain Junior Yield", "--symbol", "xYIELD");
  stellarSend(trancheId, "set_senior_yield_share_bps", "--bps", String(SENIOR_YIELD_SHARE_BPS));

  console.log(`    TrancheVault (syUSD):  ${trancheId}  symbol="${stellarView(trancheId, "symbol")}" yieldShareBps=${stellarView(trancheId, "senior_yield_share_bps")}`);
  console.log(`    XBasketToken (xYIELD): ${xyieldId}  symbol="${stellarView(xyieldId, "symbol")}"`);

  console.log("\n==> [Vault 5/7] Minting & wrapping $125 hYIELD -> seeding TrancheVault ($100 syUSD + $25 xYIELD, 125% CR)...");
  const seniorSeed = BigInt(stellarView(hyieldId, "convert_to_shares", "--assets", "1000000000")); // $100
  const juniorSeed = BigInt(stellarView(hyieldId, "convert_to_shares", "--assets", "250000000"));  // $25
  const totalSeed = seniorSeed + juniorSeed;

  const neededForSeed = stellarView(vaultId, "preview_mint_shares", "--shares_out", totalSeed.toString());
  // Mint the deJAAA portion via faucet; hSUSDAI, hSUSDE, hSYRUPUSDC are real bridged OFTs already in admin's balance!
  stellarSend(deJaaa, "faucet_mint", "--to", admin, "--amount", String(neededForSeed[3]));
  const maxIn = neededForSeed.map(x => ((BigInt(x) * 101n + 99n) / 100n).toString());
  stellarSend(vaultId, "mint_shares", "--user", admin, "--shares_out", totalSeed.toString(), "--max_in", JSON.stringify(maxIn));
  stellarSend(hyieldId, "wrap_shares", "--user", admin, "--shares", totalSeed.toString());

  const trancheInitRes = stellarSend(
    trancheId, "initialize",
    "--senior_weusd", seniorSeed.toString(),
    "--junior_weusd", juniorSeed.toString(),
  );
  const initialTrancheState = stellarView(trancheId, "tranche_state");
  console.log(`    Tranche initialized! CR=${initialTrancheState.cr_bps / 100}% SeniorNAV=$${Number(initialTrancheState.senior_nav_usd) / 1e7} JuniorNAV=$${Number(initialTrancheState.junior_nav_usd) / 1e7}`);

  console.log("\n==> [Vault 6/7] Deploying & seeding 3 SushiV3 pools (hSUSDAI/USDC, hSUSDE/USDC, hSYRUPUSDC/USDC)...");
  // Seed each pool with $2,000 USDC + $2,000 worth of real bridged OFTs (~1,580-1,765 tokens each).
  const poolUsdc = 2_000n * USD7;
  const poolSusdaiAmt = rawAmountForUsd7(poolUsdc, 8, pSusdai.price, 8);
  const poolSusdeAmt = rawAmountForUsd7(poolUsdc, 8, pSusde.price, 8);
  const poolSyrupAmt = rawAmountForUsd7(poolUsdc, 6, pSyrup.price, 8);

  const poolSusdai = stellarDeploy(WASM_SUSHI, "pool-hsusdai", "--token0", usdc, "--token1", hSUSDAI, "--fee_bps", "5").address;
  stellarSend(usdc, "faucet_mint", "--to", poolSusdai, "--amount", poolUsdc.toString());
  stellarSend(hSUSDAI, "transfer", "--from", admin, "--to", poolSusdai, "--amount", poolSusdaiAmt.toString());
  console.log(`    Sushi hSUSDAI/USDC    (t0=USDC): ${poolSusdai} ($2,000 USDC + ${Number(poolSusdaiAmt) / 1e8} hSUSDAI)`);

  const poolSusde = stellarDeploy(WASM_SUSHI, "pool-hsusde", "--token0", hSUSDE, "--token1", usdc, "--fee_bps", "5").address;
  stellarSend(usdc, "faucet_mint", "--to", poolSusde, "--amount", poolUsdc.toString());
  stellarSend(hSUSDE, "transfer", "--from", admin, "--to", poolSusde, "--amount", poolSusdeAmt.toString());
  console.log(`    Sushi hSUSDE/USDC     (t1=USDC): ${poolSusde} ($2,000 USDC + ${Number(poolSusdeAmt) / 1e8} hSUSDE)`);

  const poolSyrup = stellarDeploy(WASM_SUSHI, "pool-hsyrup", "--token0", usdc, "--token1", hSYRUPUSDC, "--fee_bps", "5").address;
  stellarSend(usdc, "faucet_mint", "--to", poolSyrup, "--amount", poolUsdc.toString());
  stellarSend(hSYRUPUSDC, "transfer", "--from", admin, "--to", poolSyrup, "--amount", poolSyrupAmt.toString());
  console.log(`    Sushi hSYRUPUSDC/USDC (t0=USDC): ${poolSyrup} ($2,000 USDC + ${Number(poolSyrupAmt) / 1e6} hSYRUPUSDC)`);
  console.log(`    Reusing live deJAAA/USDC pool:   ${poolDeJaaa}`);

  console.log("\n==> [Vault 7/7] Deploying full 4-target BasketZapper (hyUSD / hYIELD / syUSD / xYIELD)...");
  const routes = [
    { SushiV3: { pool: poolSusdai, usdc_is_token0: true } },
    { SushiV3: { pool: poolSusde, usdc_is_token0: false } },
    { SushiV3: { pool: poolSyrup, usdc_is_token0: true } },
    { SushiV3: { pool: poolDeJaaa, usdc_is_token0: true } },
  ];
  const zapperDep = stellarDeploy(
    WASM_ZAPPER, "tranched-v2-zapper",
    "--admin", admin,
    "--usdc", usdc,
    "--eusd", vaultId,
    "--weusd", hyieldId,
    "--tranche_vault", JSON.stringify(trancheId),
    "--routes", JSON.stringify(routes),
  );
  const zapperId = zapperDep.address;
  console.log(`    BasketZapper: ${zapperId} (tranche_vault=${trancheId})`);

  manifest.network = "testnet";
  manifest.rpcUrl = STELLAR_RPC;
  manifest.networkPassphrase = "Test SDF Network ; September 2015";
  manifest.admin = admin;
  manifest.deployedAtUtc = new Date().toISOString();
  manifest.profile = "100% Organic Yield (0% Merkl) — Tranched Omnichain Credit & DeFi Vault";
  manifest.basketWeightsBps = {
    hSUSDAI: 3000,
    hSUSDE: 2500,
    hSYRUPUSDC: 2500,
    deJAAA: 2000,
  };
  manifest.trancheConfig = {
    seniorYieldShareBps: SENIOR_YIELD_SHARE_BPS,
    minCrBps: 11500,
    initialCrBps: initialTrancheState.cr_bps,
  };
  manifest.tokens = {
    reserve: { address: vaultId, name: "Halley Omnichain Yield Reserve", symbol: "hyUSD", decimals: 7 },
    wrapped: { address: hyieldId, name: "Halley Omnichain Yield", symbol: "hYIELD", decimals: 13 },
    senior: { address: trancheId, name: "Halley Omnichain Senior Yield", symbol: "syUSD", decimals: 7 },
    junior: { address: xyieldId, name: "Halley Omnichain Junior Yield", symbol: "xYIELD", decimals: 13 },
  };
  manifest.contracts = {
    elasticVault: vaultId,
    hYield: hyieldId,
    trancheVault: trancheId,
    xYield: xyieldId,
    basketZapper: zapperId,
    usdc,
    oracles: { crossChainRateOracle: ccOracle, stressOracle },
    collateral: { hSUSDAI, hSUSDE, hSYRUPUSDC, deJAAA: deJaaa },
    pools: {
      hSUSDAI: { venue: "SushiV3", pool: poolSusdai, usdcIsToken0: true, feeBps: 5 },
      hSUSDE: { venue: "SushiV3", pool: poolSusde, usdcIsToken0: false, feeBps: 5 },
      hSYRUPUSDC: { venue: "SushiV3", pool: poolSyrup, usdcIsToken0: true, feeBps: 5 },
      deJAAA: { venue: "SushiV3", pool: poolDeJaaa, usdcIsToken0: true, feeBps: 5, sharedWithVault1: true },
    },
  };
  manifest.wasmSha256 = {
    elasticVault: sha256File(WASM_VAULT),
    weUsd: sha256File(WASM_WEUSD),
    trancheVault: sha256File(WASM_TRANCHE),
    xBasketToken: sha256File(WASM_XBASKET),
    basketZapper: sha256File(WASM_ZAPPER),
    crossChainOft: sha256File(WASM_OFT),
    crossChainOracle: sha256File(WASM_ORACLE),
  };
  manifest.initialization = {
    vaultInitTx: initRes.txHash,
    trancheInitTx: trancheInitRes.txHash,
    initialSnapshot,
    initialBasketState: initialBasket,
    initialTrancheState,
  };
  manifest.flagshipVault1Untouched = {
    elasticVault: aw.contracts.elasticVault,
    weUsd: aw.contracts.weUsd,
    trancheVault: aw.riskSplit.contracts.trancheVault,
    xBasket: aw.riskSplit.contracts.xBasket,
  };
  saveManifest(manifest);
  console.log(`\nSaved full Tranched Vault #2 manifest to ${MANIFEST_PATH}`);
}

async function smokeTest() {
  const pk = process.env.PRIVATE_KEY;
  if (!pk) throw new Error("Set PRIVATE_KEY=0x... for --smoke-test");

  const manifest = loadJson(MANIFEST_PATH);
  if (!manifest.contracts?.trancheVault) throw new Error("Run --deploy-vault first.");

  const admin = manifest.admin;
  const { elasticVault: vaultId, hYield: hyieldId, trancheVault: trancheId, xYield: xyieldId, basketZapper: zapperId, usdc } = manifest.contracts;
  const { crossChainRateOracle: ccOracle } = manifest.contracts.oracles;
  const { hSUSDAI, hSUSDE, hSYRUPUSDC } = manifest.contracts.collateral;
  const { rpcUrl, mockSusdaiVault, mockSusdeVault, mockSyrupVault, ratePusher } = manifest.rails.evm;
  const secret = run("stellar", ["keys", "show", STELLAR_IDENTITY]).stdout;

  const ONE_SHARE = "10000000000000";
  const deadline = Math.floor(Date.now() / 1000) + 900;

  // 1. Atomic 1-tx USDC -> Senior syUSD (Target::SUsd = 2) and Junior xYIELD (Target::XBasket = 3)
  console.log("==> [Smoke 1/4] Atomic 1-tx USDC -> Senior syUSD (50 hYIELD) & Junior xYIELD (25 hYIELD)...");
  const seniorInShares = "500000000000000"; // 50 hYIELD -> ~$50 syUSD
  const juniorInShares = "250000000000000"; // 25 hYIELD -> ~$25 xYIELD

  const qSenior = stellarView(zapperId, "preview_zap_in", "--target", "2", "--shares_out", seniorInShares);
  const maxUsdcS = (BigInt(qSenior.total_usdc_in) * 102n) / 100n + 1_000_000n;
  const legCapsS = qSenior.usdc_per_leg.map(x => ((BigInt(x) * 102n) / 100n + 100_000n).toString());
  stellarSend(usdc, "faucet_mint", "--to", admin, "--amount", maxUsdcS.toString());
  const zapInSenior = stellarSend(
    zapperId, "zap_in",
    "--user", admin, "--target", "2", "--shares_out", seniorInShares,
    "--max_usdc_in", maxUsdcS.toString(),
    "--max_usdc_per_leg", JSON.stringify(legCapsS),
    "--min_target_out", "1", "--deadline", String(deadline),
  );
  const seniorSharesMinted = String(zapInSenior.value.target_out);
  const syUsdBalBefore = BigInt(stellarView(trancheId, "balance", "--id", admin));
  console.log(`    Senior zap_in tx: ${zapInSenior.txHash} -> spent=$${Number(zapInSenior.value.usdc_spent) / 1e7}, received $${Number(syUsdBalBefore) / 1e7} syUSD (${seniorSharesMinted} shares)`);

  const qJunior = stellarView(zapperId, "preview_zap_in", "--target", "3", "--shares_out", juniorInShares);
  const maxUsdcJ = (BigInt(qJunior.total_usdc_in) * 102n) / 100n + 1_000_000n;
  const legCapsJ = qJunior.usdc_per_leg.map(x => ((BigInt(x) * 102n) / 100n + 100_000n).toString());
  stellarSend(usdc, "faucet_mint", "--to", admin, "--amount", maxUsdcJ.toString());
  const zapInJunior = stellarSend(
    zapperId, "zap_in",
    "--user", admin, "--target", "3", "--shares_out", juniorInShares,
    "--max_usdc_in", maxUsdcJ.toString(),
    "--max_usdc_per_leg", JSON.stringify(legCapsJ),
    "--min_target_out", "1", "--deadline", String(deadline),
  );
  const xYieldMinted = String(zapInJunior.value.target_out);
  const xYieldBal = BigInt(stellarView(xyieldId, "balance", "--account", admin));
  console.log(`    Junior zap_in tx: ${zapInJunior.txHash} -> spent=$${Number(zapInJunior.value.usdc_spent) / 1e7}, received ${Number(xYieldBal) / 1e13} xYIELD`);

  // 2. Live +1.00% organic yield accrual on Arbitrum Sepolia -> LZ V2 -> sync_rebase -> sync_epoch (75/25 split!)
  console.log("\n==> [Smoke 2/4] Simulating +1.00% organic EVM yield across sUSDai, sUSDe, syrupUSDC -> LZ V2 -> 75/25 Tranche Epoch...");
  const stateBefore = stellarView(trancheId, "tranche_state");
  const rateBefore = BigInt(stellarView(hyieldId, "convert_to_assets", "--shares", ONE_SHARE));
  const jPriceBefore = (BigInt(stateBefore.junior_nav_usd) * 10_000_000_000_000n) / BigInt(stateBefore.total_junior_shares);
  console.log(`    Before: 1 hYIELD=$${Number(rateBefore) / 1e7}, CR=${stateBefore.cr_bps / 100}%, syUSD=$${Number(syUsdBalBefore) / 1e7}, 1 xYIELD=$${Number(jPriceBefore) / 1e7}`);

  for (const [label, vaultAddr] of [
    ["msUSDai", mockSusdaiVault],
    ["msUSDe", mockSusdeVault],
    ["msyrupUSDC", mockSyrupVault],
  ]) {
    const oldRate = BigInt(run("cast", ["call", "--rpc-url", rpcUrl, vaultAddr, "assetsPerShare()(uint256)"]).stdout.split(/\s+/)[0]);
    const newRate = (oldRate * 101n) / 100n;
    run("cast", ["send", "--rpc-url", rpcUrl, "--private-key", pk, vaultAddr, "setAssetsPerShare(uint256)", newRate.toString()]);
    console.log(`    Bumped ${label} assetsPerShare +1.00%: ${oldRate} -> ${newRate}`);
  }

  const pushQuote = run("cast", [
    "call", "--rpc-url", rpcUrl, ratePusher,
    "quotePushRates(uint32,bytes)((uint256,uint256))", String(STELLAR_EID), "0x",
  ]).stdout;
  const pushFeeWei = parseNativeFee(pushQuote);
  const pushRaw = run("cast", [
    "send", "--rpc-url", rpcUrl, "--private-key", pk, "--value", pushFeeWei,
    ratePusher, "pushRates(uint32,bytes)", String(STELLAR_EID), "0x",
  ]).stdout;
  const pushEvmTx = parseTxHash(pushRaw);
  const pushStellarTx = await waitAndDeliverEvmToStellar(pushEvmTx, ccOracle, "OrganicYieldPush3", secret);

  const syncRebaseRes = stellarSend(vaultId, "sync_rebase");
  const syncEpochRes = stellarSend(trancheId, "sync_epoch");

  const stateAfter = stellarView(trancheId, "tranche_state");
  const rateAfter = BigInt(stellarView(hyieldId, "convert_to_assets", "--shares", ONE_SHARE));
  const syUsdBalAfter = BigInt(stellarView(trancheId, "balance", "--id", admin));
  const jPriceAfter = (BigInt(stateAfter.junior_nav_usd) * 10_000_000_000_000n) / BigInt(stateAfter.total_junior_shares);

  const baseGainBps = Number(((rateAfter - rateBefore) * 10_000n) / rateBefore);
  const seniorGainBps = Number(((syUsdBalAfter - syUsdBalBefore) * 10_000n) / syUsdBalBefore);
  const juniorGainBps = Number(((jPriceAfter - jPriceBefore) * 10_000n) / jPriceBefore);

  console.log(`    sync_rebase() tx: ${syncRebaseRes.txHash} (outcome=${syncRebaseRes.value})`);
  console.log(`    sync_epoch()  tx: ${syncEpochRes.txHash} (outcome=${syncEpochRes.value})`);
  console.log(`    After (75% Senior / 25% Junior split @ ${stateBefore.cr_bps / 100}% CR):`);
  console.log(`      Base   1 hYIELD: $${Number(rateBefore) / 1e7} -> $${Number(rateAfter) / 1e7} (+${(baseGainBps / 100).toFixed(2)}%)`);
  console.log(`      Senior syUSD:    $${Number(syUsdBalBefore) / 1e7} -> $${Number(syUsdBalAfter) / 1e7} (+${(seniorGainBps / 100).toFixed(2)}% = ~75% of base)`);
  console.log(`      Junior 1 xYIELD: $${Number(jPriceBefore) / 1e7} -> $${Number(jPriceAfter) / 1e7} (+${(juniorGainBps / 100).toFixed(2)}% leveraged organic!)`);

  if (syncRebaseRes.value !== 0) throw new Error(`Expected SyncOutcome::Applied (0), got ${syncRebaseRes.value}`);
  if (syncEpochRes.value !== 0) throw new Error(`Expected EpochOutcome::PositiveRebase (0), got ${syncEpochRes.value}`);
  if (syUsdBalAfter <= syUsdBalBefore) throw new Error("Senior syUSD did not rebase up!");
  if (jPriceAfter <= jPriceBefore) throw new Error("Junior xYIELD price did not appreciate!");
  if (juniorGainBps <= baseGainBps) throw new Error("Junior gain did not amplify base gain!");

  // 3. Atomic 1-tx Junior xYIELD -> USDC & Senior syUSD -> USDC zap-out
  console.log("\n==> [Smoke 3/4] Atomic 1-tx Junior xYIELD -> USDC zap_out (source=3)...");
  const deadlineOut = Math.floor(Date.now() / 1000) + 900;
  // Redeem Junior first (or Senior first — wait: redeeming Senior RAISES CR, whereas redeeming Junior lowers CR;
  // at 133% CR, redeeming 25 junior drops CR from 133% back to 116.7% > 115%, so both work cleanly in either order!).
  const qOutJunior = stellarView(zapperId, "preview_zap_out", "--source", "3", "--amount_in", xYieldMinted);
  const minUsdcJ = (BigInt(qOutJunior.total_usdc_out) * 98n) / 100n;
  const legFloorsJ = qOutJunior.usdc_per_leg.map(x => ((BigInt(x) * 98n) / 100n).toString());
  const zapOutJunior = stellarSend(
    zapperId, "zap_out",
    "--user", admin, "--source", "3", "--amount_in", xYieldMinted,
    "--min_usdc_out", minUsdcJ.toString(),
    "--min_usdc_per_leg", JSON.stringify(legFloorsJ),
    "--deadline", String(deadlineOut),
  );
  console.log(`    Junior zap_out tx: ${zapOutJunior.txHash} -> received $${Number(zapOutJunior.value.usdc_out) / 1e7} USDC (remaining xYIELD=${stellarView(xyieldId, "balance", "--account", admin)})`);

  console.log("\n==> [Smoke 4/4] Atomic 1-tx Senior syUSD -> USDC zap_out (source=2)...");
  const qOutSenior = stellarView(zapperId, "preview_zap_out", "--source", "2", "--amount_in", seniorSharesMinted);
  const minUsdcS = (BigInt(qOutSenior.total_usdc_out) * 98n) / 100n;
  const legFloorsS = qOutSenior.usdc_per_leg.map(x => ((BigInt(x) * 98n) / 100n).toString());
  const zapOutSenior = stellarSend(
    zapperId, "zap_out",
    "--user", admin, "--source", "2", "--amount_in", seniorSharesMinted,
    "--min_usdc_out", minUsdcS.toString(),
    "--min_usdc_per_leg", JSON.stringify(legFloorsS),
    "--deadline", String(deadlineOut),
  );
  console.log(`    Senior zap_out tx: ${zapOutSenior.txHash} -> received $${Number(zapOutSenior.value.usdc_out) / 1e7} USDC (remaining syUSD=${stellarView(trancheId, "balance", "--id", admin)})`);

  manifest.smokeTests = {
    completedAtUtc: new Date().toISOString(),
    zapInSenior: { txHash: zapInSenior.txHash, usdcSpent: String(zapInSenior.value.usdc_spent), sharesOut: seniorSharesMinted },
    zapInJunior: { txHash: zapInJunior.txHash, usdcSpent: String(zapInJunior.value.usdc_spent), xYieldOut: xYieldMinted },
    crossChainTrancheEpoch: {
      evmRateBumpPercent: 1.0,
      evmPushTxHash: pushEvmTx,
      stellarOracleReceiveTxHash: pushStellarTx,
      syncRebaseTxHash: syncRebaseRes.txHash,
      syncEpochTxHash: syncEpochRes.txHash,
      seniorYieldShareBps: SENIOR_YIELD_SHARE_BPS,
      crBeforeBps: stateBefore.cr_bps,
      crAfterBps: stateAfter.cr_bps,
      baseGainBps,
      seniorGainBps,
      juniorGainBps,
      hYieldRateBefore7: rateBefore.toString(),
      hYieldRateAfter7: rateAfter.toString(),
      syUsdBefore7: syUsdBalBefore.toString(),
      syUsdAfter7: syUsdBalAfter.toString(),
      xYieldPriceBefore7: jPriceBefore.toString(),
      xYieldPriceAfter7: jPriceAfter.toString(),
    },
    zapOutJunior: { txHash: zapOutJunior.txHash, usdcOut: String(zapOutJunior.value.usdc_out) },
    zapOutSenior: { txHash: zapOutSenior.txHash, usdcOut: String(zapOutSenior.value.usdc_out) },
  };
  saveManifest(manifest);
  console.log(`\nALL TRANCHED OMNICHAIN SMOKE TESTS PASSED! Saved to ${MANIFEST_PATH}`);
}

const arg = process.argv[2];
if (arg === "--deploy-rails") await deployRails();
else if (arg === "--deploy-vault") await deployVault();
else if (arg === "--smoke-test") await smokeTest();
else if (arg === "--all") {
  await deployRails();
  await deployVault();
  await smokeTest();
} else {
  console.error("Usage: node scripts/deploy-omnichain-tranched-testnet.mjs [--deploy-rails|--deploy-vault|--smoke-test|--all]");
  process.exit(1);
}

import {
  Account, Address, BASE_FEE, Contract, nativeToScVal, scValToNative, StrKey,
  TransactionBuilder, xdr,
} from "@stellar/stellar-sdk/base";
import { Api, inspectDiagnosticEvents, Server } from "@stellar/stellar-sdk/rpc";
import { networkPassphrase, rpcUrl, type Feed } from "./model.ts";
import { defaultVault, type VaultConfig } from "./vaults.ts";
import { MAX_I128 } from "./units.ts";

export const rpc = new Server(rpcUrl, { timeout: 12_000 });
export const address = (id: string) => Address.fromString(id).toScVal();

export function integer(value: bigint) {
  if (value < 0n || value > MAX_I128) throw new Error("Amount outside the contract range.");
  return nativeToScVal(value, { type: "i128" });
}

export function oracleAsset(feed: Feed, cfg: VaultConfig = defaultVault) {
  if (!cfg.symbols.includes(feed)) throw new Error("Unknown price feed for this basket.");
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), address(cfg.contracts.tokens[feed])]);
}

export function invocation(source: Account, id: string, method: string, args: xdr.ScVal[], cfg: VaultConfig = defaultVault) {
  return new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: cfg.networkPassphrase || networkPassphrase })
    .addOperation(new Contract(id).call(method, ...args))
    .setTimeout(120)
    .build();
}

function vaultErrorsFor(cfg: VaultConfig): Record<number, string> {
  const { eUSD } = cfg.tokens;
  return {
    10: "Enter a positive amount.",
    12: "Choose a recipient other than the vault.",
    13: "This amount is too large.",
    14: `Your ${eUSD} balance is too low.`,
    15: `You don’t hold enough ${eUSD} shares.`,
    20: "Minting is paused. You can still redeem.",
    21: "A reserve asset is empty. Minting is unavailable.",
    22: "Collateral requirements increased. Refresh the quote and try again.",
    23: "The basket would return less than quoted. Refresh the quote and try again.",
    24: "This redemption is too small to return collateral.",
    25: "The vault did not receive the required collateral.",
    26: "There is no remaining claim for that token.",
    27: "The vault cannot convert nominal amounts at zero NAV.",
  };
}

export class CoverageError extends Error {}

const zapperErrors: Record<number, string> = {
  1: "Enter a positive amount.",
  2: "The USDC routes no longer match the vault basket.",
  3: "A pool route is misconfigured.",
  4: "Refresh the USDC quote and try again.",
  5: "Choose a wallet address other than the vault or swap contract.",
  6: "The USDC route is configured for a different vault.",
  7: "USDC is unavailable for Risk split positions in this vault.",
  8: "USDC swaps are paused. Choose Basket tokens to mint or redeem.",
  9: "This quote expired. Request a fresh USDC quote.",
  10: "A pool moved past your per-leg slippage limit. Refresh the quote or raise slippage.",
  11: "Total USDC cost exceeded your maximum. Refresh the quote or raise slippage.",
  12: "A pool returned fewer tokens than required. Try a smaller amount.",
  13: "A pool returned less USDC than your per-leg minimum. Refresh the quote or raise slippage.",
  14: "Total USDC returned fell below your minimum. Refresh the quote or raise slippage.",
  15: "Output shares fell below your minimum. Refresh the quote or raise slippage.",
  16: "One basket token could not be delivered during redemption. Use direct Redeem instead so your claim stays in your wallet.",
  17: "Amount overflowed contract arithmetic.",
};

function errorOrigin(id: string, sim?: Parameters<typeof inspectDiagnosticEvents>[0]) {
  if (!sim) return id;
  try {
    const origin = inspectDiagnosticEvents(sim).find(e =>
      e.type === "diagnostic" && e.topics[0] === "error" && e.contractId &&
      typeof e.topics[1] === "object" && e.topics[1] !== null &&
      (e.topics[1] as { type?: string }).type === "contract");
    return origin?.contractId ?? id;
  } catch {
    return id;
  }
}

export function simulationError(
  id: string,
  reason: string,
  sim?: Parameters<typeof inspectDiagnosticEvents>[0],
  cfg: VaultConfig = defaultVault,
) {
  const source = errorOrigin(id, sim);
  const code = reason.match(/Error\(Contract,\s*#(\d+)\)/)?.[1];
  if (code && cfg.zapper && source === cfg.zapper.contract && zapperErrors[+code]) {
    return new Error(zapperErrors[+code]);
  }
  if (!code && cfg.zapper && id === cfg.zapper.contract && /WasmVm,\s*InvalidAction/.test(reason)) {
    return new Error("Not enough pool liquidity for this amount. Try a smaller amount.");
  }
  const { eUSD, weUSD, sUSD, xBASKET } = cfg.tokens;
  if (code && source === cfg.riskSplit.trancheVault) {
    if (code === "21") return new CoverageError(`This amount would leave less than ${cfg.coverage}% backing for ${sUSD}.`);
    const messages: Record<string, string> = {
      10: "Enter a positive amount.",
      11: "Choose a recipient other than the tranche vault.",
      12: "This amount is too large.",
      13: `Your ${sUSD} balance is too low.`,
      14: "This amount exceeds the available shares. Try a smaller amount.",
      20: `This trade requires a live ${eUSD} valuation.`,
      22: `The vault cannot issue ${sUSD} during a shortfall.`,
      23: `${xBASKET} has no remaining collateral.`,
      24: "This amount is too small to return any tokens.",
      25: "The return fell below your minimum. Request a fresh quote.",
      26: `The tranche vault didn’t receive the full amount of ${weUSD}.`,
      27: `${sUSD} has no value at the current collateral price.`,
      29: `Senior yield is owed. New ${sUSD} issuance is paused.`,
    };
    if (messages[code]) return new Error(messages[code]);
  }
  const vErrors = vaultErrorsFor(cfg);
  if (code && source === cfg.contracts.elasticVault && vErrors[+code]) return new Error(vErrors[+code]);
  if (code === "5" && source === cfg.contracts.stressOracle) {
    return new Error("The cumulative shock is outside the oracle’s limits. Try a smaller change or reset.");
  }
  if (code === "1" && source === cfg.contracts.stressOracle) return new Error("Public shocks are disabled.");
  const detail = code ? "Contract error " + code : reason.split("\n")[0].slice(0, 110);
  return new Error("Simulation failed. " + detail + ". Refresh balances and retry.");
}

const anonymous = StrKey.encodeEd25519PublicKey(new Uint8Array(32));

export async function publicSimulation(id: string, method: string, ...args: xdr.ScVal[]) {
  return publicSimulationFor(defaultVault, id, method, ...args);
}

export async function publicSimulationFor(cfg: VaultConfig, id: string, method: string, ...args: xdr.ScVal[]) {
  const tx = invocation(new Account(anonymous, "0"), id, method, args, cfg);
  // Public RPCs occasionally drop one of the concurrent reads. Retry a
  // transport failure once, keeping contract errors and writes single-shot.
  const sim = await rpc.simulateTransaction(tx).catch(async () => {
    await new Promise(resolve => setTimeout(resolve, 400));
    return rpc.simulateTransaction(tx).catch(() => {
      throw new Error("Couldn’t reach Stellar Testnet. Check your connection and retry.");
    });
  });
  if (Api.isSimulationError(sim)) throw simulationError(id, sim.error, sim, cfg);
  if (!sim.result) throw new Error("No result from " + method + ".");
  return { value: scValToNative(sim.result.retval) as unknown, sim };
}

export async function read<T>(id: string, method: string, ...args: xdr.ScVal[]) {
  const { value, sim } = await publicSimulation(id, method, ...args);
  return { value: value as T, ledger: sim.latestLedger };
}

export async function readFor<T>(cfg: VaultConfig, id: string, method: string, ...args: xdr.ScVal[]) {
  const { value, sim } = await publicSimulationFor(cfg, id, method, ...args);
  return { value: value as T, ledger: sim.latestLedger };
}

export async function value<T>(id: string, method: string, ...args: xdr.ScVal[]) {
  return (await read<T>(id, method, ...args)).value;
}

export async function valueFor<T>(cfg: VaultConfig, id: string, method: string, ...args: xdr.ScVal[]) {
  return (await readFor<T>(cfg, id, method, ...args)).value;
}

import {
  Account, Address, BASE_FEE, Contract, nativeToScVal, scValToNative, StrKey,
  TransactionBuilder, xdr,
} from "@stellar/stellar-sdk/base";
import { Api, Server } from "@stellar/stellar-sdk/rpc";
import { contracts, networkPassphrase, rpcUrl, type Feed } from "./model.ts";
import { MAX_I128 } from "./units.ts";

export const rpc = new Server(rpcUrl, { timeout: 12_000 });
export const address = (id: string) => Address.fromString(id).toScVal();

export function integer(value: bigint) {
  if (value < 0n || value > MAX_I128) throw new Error("Amount outside the contract range.");
  return nativeToScVal(value, { type: "i128" });
}

export function oracleAsset(feed: Feed) {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(feed)]);
}

export function invocation(source: Account, id: string, method: string, args: xdr.ScVal[]) {
  return new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase })
    .addOperation(new Contract(id).call(method, ...args))
    .setTimeout(120)
    .build();
}

const vaultErrors: Record<number, string> = {
  10: "Enter a positive amount.",
  12: "Choose a recipient other than the vault.",
  13: "This amount is too large.",
  14: "Your eUSD balance is too low.",
  15: "You don’t hold enough eUSD shares.",
  20: "Minting is paused. You can still redeem.",
  21: "A reserve asset is empty. Minting is unavailable.",
  22: "Collateral requirements increased. Refresh the quote and try again.",
  23: "The basket would return less than quoted. Refresh the quote and try again.",
  24: "This redemption is too small to return collateral.",
  25: "The vault did not receive the required collateral.",
  26: "There is no remaining claim for that token.",
  27: "The vault cannot convert nominal amounts at zero NAV.",
};

export function simulationError(id: string, reason: string) {
  const code = reason.match(/Error\(Contract,\s*#(\d+)\)/)?.[1];
  if (code && id === contracts.elasticVault && vaultErrors[+code]) return new Error(vaultErrors[+code]);
  if (code === "5" && id === contracts.stressOracle) {
    return new Error("The cumulative shock is outside the oracle’s limits. Try a smaller change or reset.");
  }
  if (code === "1" && id === contracts.stressOracle) return new Error("Public shocks are disabled.");
  const detail = code ? "Contract error " + code : reason.split("\n")[0].slice(0, 110);
  return new Error("Simulation failed. " + detail + ". Refresh balances and retry.");
}

const anonymous = StrKey.encodeEd25519PublicKey(new Uint8Array(32));

export async function read<T>(id: string, method: string, ...args: xdr.ScVal[]) {
  const tx = invocation(new Account(anonymous, "0"), id, method, args);
  // Public RPCs occasionally drop one of the concurrent reads. Retry a
  // transport failure once, keeping contract errors and writes single-shot.
  const sim = await rpc.simulateTransaction(tx).catch(async () => {
    await new Promise(resolve => setTimeout(resolve, 400));
    return rpc.simulateTransaction(tx);
  });
  if (Api.isSimulationError(sim)) throw simulationError(id, sim.error);
  if (!sim.result) throw new Error("No result from " + method + ".");
  return { value: scValToNative(sim.result.retval) as T, ledger: sim.latestLedger };
}

export async function value<T>(id: string, method: string, ...args: xdr.ScVal[]) {
  return (await read<T>(id, method, ...args)).value;
}

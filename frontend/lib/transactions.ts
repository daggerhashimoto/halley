import { Address, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk/base";
import { Api, assembleTransaction } from "@stellar/stellar-sdk/rpc";
import { contracts, outcomes, symbols, type Action, type Receipt, type Wallet } from "./model.ts";
import { address, integer, invocation, rpc, simulationError } from "./rpc.ts";
import { sign } from "./wallet.ts";

const { elasticVault: vault, weUsd, stressOracle, basketFaucet, tokens } = contracts;

function limits(amounts: bigint[]) {
  if (amounts.length !== symbols.length) throw new Error("Request a new five-asset quote.");
  return xdr.ScVal.scvVec(amounts.map(integer));
}

function positiveU32(n: number) {
  if (!Number.isInteger(n) || n < 1 || n > 0xffff_ffff) throw new Error("Enter a positive whole number.");
  return nativeToScVal(n, { type: "u32" });
}

export function validRecipient(to: string, allowMuxed = true) {
  try {
    const { type } = Address.fromString(to);
    return (type === "account" || type === "contract" || (allowMuxed && type === "muxedAccount")) &&
      to !== vault && to !== weUsd;
  } catch {
    return false;
  }
}

export function contractCall(user: string, action: Action): { id: string; args: xdr.ScVal[] } {
  const owner = address(user);
  switch (action.method) {
    case "mint_basket_pack":
      if (action.multiplier > 1000) throw new Error("The faucet allows up to 1,000 packs.");
      return { id: basketFaucet, args: [owner, positiveU32(action.multiplier)] };
    case "mint_shares":
      return { id: vault, args: [owner, integer(action.amount), limits(action.limits)] };
    case "redeem_amount":
    case "redeem_shares":
      return { id: vault, args: [owner, integer(action.amount), owner, limits(action.limits)] };
    case "redeem_all":
      return { id: vault, args: [owner, owner, limits(action.limits)] };
    case "claim":
      if (!validRecipient(action.to, false)) throw new Error("Choose a valid Stellar account or contract.");
      return { id: vault, args: [owner, address(tokens[action.asset]), address(action.to)] };
    case "wrap_shares":
    case "wrap_amount":
    case "unwrap":
      return { id: weUsd, args: [owner, integer(action.amount)] };
    case "transfer":
      if (!validRecipient(action.to)) throw new Error("Check the recipient’s Stellar address.");
      return { id: action.token === "eUSD" ? vault : weUsd,
        args: [owner, address(action.to), integer(action.amount)] };
    case "equity_crash": // The oracle negates the unsigned magnitude.
    case "equity_rally":
    case "fx_carry_tick":
      return { id: stressOracle, args: [owner, positiveU32(action.bps)] };
    case "demo_reset":
      return { id: stressOracle, args: [owner] };
    case "sync_rebase":
      return { id: vault, args: [] };
  }
}

export async function checkReceipt(hash: string, method: Action["method"]): Promise<Partial<Receipt> | null> {
  const result = await rpc.getTransaction(hash);
  if (result.status === Api.GetTransactionStatus.NOT_FOUND) return null;
  if (result.status === Api.GetTransactionStatus.FAILED) {
    return { phase: "Failed", ledger: result.ledger, error: "The transaction failed on Testnet. Check the ledger receipt." };
  }
  const outcome = method === "sync_rebase" && result.returnValue
    ? outcomes[Number(scValToNative(result.returnValue))] : undefined;
  return { phase: "Confirmed", outcome, ledger: result.ledger, error: undefined };
}

export async function execute(wallet: Wallet, action: Action, progress: (patch: Partial<Receipt>) => void) {
  const { id, args } = contractCall(wallet.address, action);
  const source = await rpc.getAccount(wallet.address);
  const tx = invocation(source, id, action.method, args);
  const sim = await rpc.simulateTransaction(tx);
  if (Api.isSimulationError(sim)) throw simulationError(id, sim.error);
  if (Api.isSimulationRestore(sim)) throw new Error("The contract has archived data. Restore it before retrying.");
  progress({ phase: "Signing" });
  const signed = await sign(assembleTransaction(tx, sim).build(), wallet);
  const hash = Array.from(signed.hash(), n => n.toString(16).padStart(2, "0")).join("");
  progress({ phase: "Submitting", hash });
  // A lost HTTP response does not prove failure. Poll the precomputed hash and
  // never resend the operation under a new sequence number automatically.
  const sent = await rpc.sendTransaction(signed).catch(() => null);
  if (sent?.status === "ERROR" || sent?.status === "TRY_AGAIN_LATER") {
    throw new Error(sent.status === "ERROR"
      ? "Testnet rejected the transaction. Refresh balances and request a new quote."
      : "Testnet is busy. Wait for a ledger to close and try again.");
  }
  progress({ phase: "Pending" });
  const deadline = Date.now() + 70_000;
  do {
    await new Promise(resolve => setTimeout(resolve, 1650));
    const receipt = await checkReceipt(hash, action.method).catch(() => null);
    if (receipt) return receipt;
  } while (Date.now() < deadline);
  return { phase: "Unresolved", error: "Still waiting for Testnet. Check this hash before retrying." } as const;
}

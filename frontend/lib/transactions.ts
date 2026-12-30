import { Address, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk/base";
import { Api, assembleTransaction, inspectDiagnosticEvents } from "@stellar/stellar-sdk/rpc";
import { epochs, outcomes, type Action, type Receipt, type Wallet } from "./model.ts";
import { defaultVault, type VaultConfig } from "./vaults.ts";
import { address, integer, invocation, oracleAsset, rpc, simulationError } from "./rpc.ts";
import { previewEpoch, simulatedRebase } from "./read.ts";
import { sign } from "./wallet.ts";
import { targetScVal } from "./zapper.ts";

function limits(amounts: bigint[], cfg: VaultConfig) {
  if (amounts.length !== cfg.symbols.length) throw new Error("Request a new basket quote.");
  return xdr.ScVal.scvVec(amounts.map(integer));
}

function positiveU32(n: number) {
  if (!Number.isInteger(n) || n < 1 || n > 0xffff_ffff) throw new Error("Enter a positive whole number.");
  return nativeToScVal(n, { type: "u32" });
}

export function validRecipient(to: string, allowMuxed = true, cfg: VaultConfig = defaultVault) {
  try {
    const { type } = Address.fromString(to);
    return (type === "account" || type === "contract" || (allowMuxed && type === "muxedAccount")) &&
      to !== cfg.riskSplit.trancheVault &&
      to !== cfg.contracts.elasticVault &&
      to !== cfg.contracts.weUsd &&
      to !== cfg.zapper?.contract;
  } catch {
    return false;
  }
}

export function contractCall(
  user: string,
  action: Action,
  cfg: VaultConfig = defaultVault,
): { id: string; method?: string; args: xdr.ScVal[] } {
  const { elasticVault: vault, weUsd, stressOracle, basketFaucet, tokens } = cfg.contracts;
  const { riskSplit, zapper, symbols } = cfg;
  const owner = address(user);
  switch (action.method) {
    case "faucet_usdc":
      if (!zapper) throw new Error("Testnet USDC faucet is unavailable on this deployment.");
      if (action.amount <= 0n) throw new Error("Enter a positive USDC amount.");
      return { id: zapper.usdc, method: "faucet_mint", args: [owner, integer(action.amount)] };
    case "zap_in":
      if (!zapper) throw new Error("Minting with USDC is unavailable in this vault.");
      return {
        id: zapper.contract,
        args: [
          owner,
          targetScVal(action.target),
          integer(action.sharesOut),
          integer(action.maxUsdcIn),
          limits(action.maxUsdcPerLeg, cfg),
          integer(action.minTargetOut),
          nativeToScVal(action.deadline, { type: "u64" }),
        ],
      };
    case "zap_out":
      if (!zapper) throw new Error("Redeeming for USDC is unavailable in this vault.");
      return {
        id: zapper.contract,
        args: [
          owner,
          targetScVal(action.source),
          integer(action.amountIn),
          integer(action.minUsdcOut),
          limits(action.minUsdcPerLeg, cfg),
          nativeToScVal(action.deadline, { type: "u64" }),
        ],
      };
    case "sync_epoch":
      return { id: riskSplit.trancheVault, args: [] };
    case "mint_senior":
    case "mint_junior":
    case "redeem_senior":
    case "redeem_junior": {
      if (action.amount <= 0n || action.minimum <= 0n) throw new Error("Request a positive tranche quote.");
      const recipient = action.method.startsWith("redeem") ? [owner] : [];
      return { id: riskSplit.trancheVault, args: [owner, integer(action.amount), ...recipient, integer(action.minimum)] };
    }
    case "mint_basket_pack":
      if (!basketFaucet) throw new Error("Starter basket faucet is unavailable on this vault. Use USDC instead.");
      if (action.multiplier > 1000) throw new Error("The faucet allows up to 1,000 packs.");
      return { id: basketFaucet, args: [owner, positiveU32(action.multiplier)] };
    case "mint_shares":
      return { id: vault, args: [owner, integer(action.amount), limits(action.limits, cfg)] };
    case "redeem_amount":
    case "redeem_shares":
      return { id: vault, args: [owner, integer(action.amount), owner, limits(action.limits, cfg)] };
    case "redeem_all":
      return { id: vault, args: [owner, owner, limits(action.limits, cfg)] };
    case "claim":
      if (!validRecipient(action.to, false, cfg)) throw new Error("Choose a valid Stellar account or contract.");
      return { id: vault, args: [owner, address(tokens[action.asset]), address(action.to)] };
    case "wrap_shares":
    case "wrap_amount":
    case "unwrap":
      return { id: weUsd, args: [owner, integer(action.amount)] };
    case "transfer":
      if (!validRecipient(action.to, true, cfg)) throw new Error("Check the recipient’s Stellar address.");
      return { id: action.token === "eUSD" ? vault : weUsd,
        args: [owner, address(action.to), integer(action.amount)] };
    case "move_asset":
      if (!symbols.includes(action.asset) || !cfg.assets[action.asset]?.mutableShock ||
          !Number.isInteger(action.bps) || !action.bps || Math.abs(action.bps) > 9900) {
        throw new Error("Choose a basket token and a price move between 0.01% and 99%.");
      }
      return { id: stressOracle, args: [owner, oracleAsset(action.asset, cfg), nativeToScVal(action.bps, { type: "i32" })] };
    case "demo_reset":
      return { id: stressOracle, args: [owner] };
    case "sync_rebase":
      return { id: vault, args: [] };
  }
}

// The faucet returns void. A redemption returns the amounts owed, including
// any failed transfers. Only the events in THIS transaction tell the two apart.
export function receiptDetails(
  result: Parameters<typeof inspectDiagnosticEvents>[0],
  method: Action["method"],
  owner: string,
  cfg: VaultConfig = defaultVault,
): Partial<Receipt> {
  const { elasticVault: vault, weUsd, tokens } = cfg.contracts;
  const { riskSplit, zapper, symbols } = cfg;
  const events = inspectDiagnosticEvents(result).filter(e => e.type === "contract" && e.inSuccessfulContractCall);
  function credit(contract: string) {
    const amount = events.find(e => e.contractId === contract && e.topics[0] === "mint" && e.topics[1] === owner)?.data;
    return typeof amount === "bigint" && amount > 0n ? String(amount) : undefined;
  }
  if (method === "mint_basket_pack") {
    const received = symbols.map(s => credit(tokens[s]));
    return received.every(n => n !== undefined) ? { returned: received } : {};
  }
  if (method === "mint_senior") return { minted: credit(riskSplit.trancheVault) };
  if (zapper && (method === "zap_in" || method === "zap_out")) {
    const [from, to] = method === "zap_in" ? [zapper.contract, owner] : [owner, zapper.contract];
    const transfer = events.find(e => (e.contractId === vault || e.contractId === riskSplit.trancheVault) &&
      e.topics[0] === "transfer_shares" && e.topics[1] === from && e.topics[2] === to);
    const data = transfer?.data;
    if (data && typeof data === "object" && "amount" in data && typeof data.amount === "bigint" && data.amount >= 0n) {
      return { nominal: String(data.amount) };
    }
  }
  if (method === "unwrap") {
    const amount = events.find(e => e.contractId === vault && e.topics[0] === "transfer" &&
      e.topics[1] === weUsd && e.topics[2] === owner)?.data;
    return typeof amount === "bigint" && amount >= 0n ? { unwrapped: String(amount) } : {};
  }
  const own = events.filter(e => e.contractId === vault && e.topics[1] === owner);
  if (method === "mint_shares") {
    const data = own.find(e => e.topics[0] === "mint_shares")?.data;
    const shares = data && typeof data === "object" && "shares" in data ? data.shares : undefined;
    return { minted: credit(vault), mintedShares: typeof shares === "bigint" && shares > 0n ? String(shares) : undefined };
  }
  if (method === "redeem_amount" || method === "redeem_all" || method === "redeem_shares") {
    const claimsCreated = symbols.filter(s => own.some(e => e.topics[0] === "claim_created" && e.topics[2] === tokens[s]));
    // A missing event stream is different from a complete set of confirmed token deliveries.
    const complete = symbols.every(s => events.some(e => e.contractId === tokens[s] && e.topics[0] === "transfer" &&
      e.topics[1] === vault && e.topics[2] === owner));
    const burned = own.find(e => e.topics[0] === "burn")?.data;
    return {
      ...(claimsCreated.length || complete ? { claimsCreated } : {}),
      ...(typeof burned === "bigint" && burned > 0n ? { nominal: String(burned) } : {}),
    };
  }
  return {};
}

export async function checkReceipt(
  hash: string,
  method: Action["method"],
  owner?: string,
  cfg: VaultConfig = defaultVault,
): Promise<Partial<Receipt> | null> {
  const result = await rpc.getTransaction(hash);
  if (result.status === Api.GetTransactionStatus.NOT_FOUND) return null;
  if (result.status === Api.GetTransactionStatus.FAILED) {
    return { phase: "Failed", ledger: result.ledger, error: "The transaction failed on Testnet. Check the ledger receipt." };
  }
  // A confirmed ledger result remains final even if a future return type is unknown.
  let returned: string[] | undefined;
  let outcome: Receipt["outcome"];
  let zap: Receipt["zap"];
  if (result.returnValue) {
    try {
      const raw = scValToNative(result.returnValue);
      if (method === "sync_epoch") outcome = epochs[Number(raw)];
      else if (method === "sync_rebase") outcome = outcomes[Number(raw)];
      else if (method === "zap_in" && raw && typeof raw === "object" && "usdc_spent" in raw && "target_out" in raw) {
        const r = raw as { usdc_spent: bigint; usdc_refunded: bigint; target_out: bigint; usdc_per_leg: bigint[] };
        returned = [String(r.target_out)];
        zap = {
          kind: "in",
          usdc: String(r.usdc_spent),
          refunded: String(r.usdc_refunded),
          targetOut: String(r.target_out),
          perLeg: Array.isArray(r.usdc_per_leg) ? r.usdc_per_leg.map(String) : [],
        };
      } else if (method === "zap_out" && raw && typeof raw === "object" && "usdc_out" in raw) {
        const r = raw as { usdc_out: bigint; usdc_per_leg: bigint[] };
        returned = [String(r.usdc_out)];
        zap = {
          kind: "out",
          usdc: String(r.usdc_out),
          perLeg: Array.isArray(r.usdc_per_leg) ? r.usdc_per_leg.map(String) : [],
        };
      } else if (typeof raw === "bigint") returned = [raw.toString()];
      else if (Array.isArray(raw) && raw.length === cfg.symbols.length && raw.every(n => typeof n === "bigint")) {
        returned = raw.map(String);
      }
    } catch {
      // The explorer link still exposes the full receipt.
    }
  }
  const confirmed = { phase: "Confirmed", outcome, ledger: result.ledger, returned, zap, error: undefined } as const;
  if (!owner) return confirmed;
  try {
    return { ...confirmed, ...receiptDetails(result, method, owner, cfg) };
  } catch {
    // A missing or undecodable event must never turn a success into a retry.
    return confirmed;
  }
}

export async function execute(
  wallet: Wallet,
  action: Action,
  progress: (patch: Partial<Receipt>) => void,
  cfg: VaultConfig = defaultVault,
) {
  const { id, method: fn, args } = contractCall(wallet.address, action, cfg);
  const source = await rpc.getAccount(wallet.address);
  const tx = invocation(source, id, fn ?? action.method, args, cfg);
  const sim = await rpc.simulateTransaction(tx);
  if (Api.isSimulationError(sim)) throw simulationError(id, sim.error, sim, cfg);
  if (Api.isSimulationRestore(sim)) throw new Error("The contract has archived data. Restore it before retrying.");
  if ("minimum" in action && (!sim.result || scValToNative(sim.result.retval) !== action.minimum)) {
    throw new Error("The pool quote changed. Review the new amount before signing.");
  }
  // Neither sync method accepts an on-chain limit. Check the latest simulation
  // against the review before asking for a signature. The ledger result is final.
  if (action.method === "sync_epoch" || action.method === "sync_rebase") {
    const names = action.method === "sync_epoch" ? epochs : outcomes;
    const code = sim.result && scValToNative(sim.result.retval);
    const result = typeof code === "number" ? names[code] : undefined;
    if (!result || result !== action.preview) {
      throw new Error("The sync outcome changed. Review the new preview before signing.");
    }
    if (action.method === "sync_epoch") {
      const current = await previewEpoch(cfg);
      if (current.senior_nav_usd !== action.claim || epochs[current.outcome] !== action.preview) {
        throw new Error("The senior claim or epoch changed. Review the new preview before signing.");
      }
    } else if (action.rebase) {
      const current = simulatedRebase(sim, action.preview, cfg);
      if (!current || current.before !== action.rebase.before || current.after !== action.rebase.after ||
          current.shares !== action.rebase.shares) {
        throw new Error("The projected reserve changed. Review the latest sync before signing.");
      }
    }
  }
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
    const receipt = await checkReceipt(hash, action.method, wallet.address, cfg).catch(() => null);
    if (receipt) return receipt;
  } while (Date.now() < deadline);
  return { phase: "Unresolved", error: "Still waiting for Testnet. Check this hash before retrying." } as const;
}

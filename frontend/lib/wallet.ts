import { Keypair, StrKey, TransactionBuilder, type Transaction } from "@stellar/stellar-sdk/base";
import { activeWalletKey, networkPassphrase, type Wallet } from "./model.ts";
import { rpc } from "./rpc.ts";

const DEMO_KEY = "elastic.testnet.demo.v1";
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export function disconnect() {
  try { localStorage.removeItem(activeWalletKey); } catch {
    // Freighter does not require storage access.
  }
}

export function restoreDemo(): Wallet | null {
  const secret = localStorage.getItem(DEMO_KEY);
  if (!secret || localStorage.getItem(activeWalletKey) !== "demo") return null;
  return { kind: "demo", address: Keypair.fromSecret(secret).publicKey() };
}

async function exists(address: string) {
  try {
    await rpc.getAccount(address);
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes("Account not found")) return false;
    throw new Error("Couldn’t check your Testnet account. Retry the connection.");
  }
}

async function demoWallet(onStatus: (s: string) => void): Promise<Wallet> {
  const secret = localStorage.getItem(DEMO_KEY);
  const pair = secret ? Keypair.fromSecret(secret) : Keypair.random();
  const address = pair.publicKey();
  // Save before funding. A retry after a dropped response must reuse the same address.
  if (!secret) localStorage.setItem(DEMO_KEY, pair.secret());
  if (!secret || !(await exists(address))) {
    onStatus("Funding with Friendbot…");
    const response = await fetch("https://friendbot.stellar.org/?addr=" + address, {
      signal: AbortSignal.timeout(35_000),
    }).catch(() => null);
    onStatus("Checking Testnet funding…");
    for (let attempt = 0; attempt < 8; attempt++) {
      if (await exists(address)) return { kind: "demo", address };
      if (!response?.ok && attempt >= 2) break;
      await delay(1200);
    }
    throw new Error("Friendbot hasn’t funded this account yet. Try again to resume with the same key.");
  }
  return { kind: "demo", address };
}

async function freighterOnTestnet() {
  const api = await import("@stellar/freighter-api");
  const { isConnected } = await api.isConnected();
  if (!isConnected) throw new Error("Freighter wasn’t detected. Open the extension or use a demo wallet.");
  const network = await api.getNetwork();
  if (network.error || network.networkPassphrase !== networkPassphrase) {
    throw new Error("Switch Freighter to Stellar Testnet, then try again.");
  }
  return api;
}

export async function connectWallet(kind: Wallet["kind"], onStatus: (s: string) => void): Promise<Wallet> {
  if (kind === "demo") {
    const wallet = await demoWallet(onStatus);
    localStorage.setItem(activeWalletKey, "demo");
    return wallet;
  }
  const api = await freighterOnTestnet();
  onStatus("Allow access in Freighter…");
  const { address, error } = await api.requestAccess();
  if (error || !StrKey.isValidEd25519PublicKey(address)) {
    throw new Error(error?.message || "Freighter did not share an account.");
  }
  if (!(await exists(address))) throw new Error("Fund this Freighter account on Testnet before connecting.");
  disconnect();
  return { kind, address };
}

export async function sign(tx: Transaction, wallet: Wallet) {
  if (tx.networkPassphrase !== networkPassphrase || tx.source !== wallet.address) {
    throw new Error("The transaction does not match your Testnet account.");
  }
  if (wallet.kind === "demo") {
    const seed = localStorage.getItem(DEMO_KEY);
    if (!seed || restoreDemo()?.address !== wallet.address) {
      throw new Error("Your wallet changed. Reconnect before signing.");
    }
    tx.sign(Keypair.fromSecret(seed));
    return tx;
  }

  const api = await freighterOnTestnet();
  const current = await api.getAddress();
  if (current.error || current.address !== wallet.address) {
    throw new Error("Your Freighter account changed. Disconnect and reconnect.");
  }
  const signed = await api.signTransaction(tx.toXDR(), { networkPassphrase, address: wallet.address });
  if (signed.error || !signed.signedTxXdr) throw new Error(signed.error?.message || "Signature declined.");
  if (signed.signerAddress !== wallet.address) throw new Error("Freighter signed with a different account.");
  const result = TransactionBuilder.fromXDR(signed.signedTxXdr, networkPassphrase);
  const expected = tx.hash();
  if (!result.hash().every((byte, i) => byte === expected[i]) || !result.signatures.length) {
    throw new Error("Freighter returned an unexpected transaction.");
  }
  return result;
}

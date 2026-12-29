import { Keypair, StrKey, TransactionBuilder, type Transaction } from "@stellar/stellar-sdk/base";
import { activeWalletKey, networkPassphrase, WalletCanceled, type Wallet } from "./model.ts";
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
  if (!secret || !(await exists(address))) await fundTestnet(address, onStatus);
  return { kind: "demo", address };
}

async function fundTestnet(address: string, onStatus: (s: string) => void) {
  onStatus("Requesting XLM for network fees from Friendbot…");
  const response = await fetch("https://friendbot.stellar.org/?addr=" + address, {
    signal: AbortSignal.timeout(35_000),
  }).catch(() => null);
  onStatus("Checking Testnet funding…");
  for (let attempt = 0; attempt < 8; attempt++) {
    if (await exists(address)) return;
    if (!response?.ok && attempt >= 2) break;
    await delay(1200);
  }
  throw new Error("Friendbot hasn’t funded this account yet. Try again to resume with the same wallet.");
}

async function freighterOnTestnet() {
  const api = await import("@stellar/freighter-api");
  const { isConnected } = await api.isConnected();
  if (!isConnected) throw new Error("Varial (Freighter) wasn’t detected. Open the extension or use the browser wallet.");
  const network = await api.getNetwork();
  if (network.error || network.networkPassphrase !== networkPassphrase) {
    throw new Error("Switch Varial to Stellar Testnet. Open the wallet menu, go to Settings → Network and set Current Network to Test Net. Then try again.");
  }
  return api;
}

export async function connectWallet(kind: Wallet["kind"], onStatus: (s: string) => void,
  fundAddress?: string): Promise<Wallet | { kind: "unfunded"; address: string }> {
  if (kind === "demo") {
    try {
      const wallet = await demoWallet(onStatus);
      localStorage.setItem(activeWalletKey, "demo");
      return wallet;
    } catch (error) {
      if (error instanceof DOMException && ["SecurityError", "QuotaExceededError"].includes(error.name)) {
        throw new Error("The browser wallet needs to save its key on this device. Allow storage for this site or connect with Varial.");
      }
      throw error;
    }
  }
  const api = await freighterOnTestnet();
  onStatus(fundAddress ? "Checking your account…" : "Allow access in Varial…");
  const { address, error } = fundAddress ? await api.getAddress() : await api.requestAccess();
  if (error?.message === "The user rejected this request.") {
    throw new WalletCanceled("Connection canceled. Choose Varial to try again.");
  }
  if (error || !StrKey.isValidEd25519PublicKey(address)) {
    throw new Error(error?.message || "Varial did not share an account.");
  }
  const changed = "Your Varial account changed. Choose your wallet again.";
  if (fundAddress && fundAddress !== address) throw new Error(changed);
  if (!(await exists(address))) {
    if (!fundAddress) return { kind: "unfunded", address };
    await fundTestnet(address, onStatus);
    const current = await (await freighterOnTestnet()).getAddress();
    if (current.error || current.address !== address) throw new Error(changed);
  }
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
    throw new Error("Your Varial account changed. Disconnect and reconnect.");
  }
  const signed = await api.signTransaction(tx.toXDR(), { networkPassphrase, address: wallet.address });
  if (signed.error?.message === "The user rejected this request.") {
    throw new WalletCanceled("No transaction was sent. Return to the app to review it again.");
  }
  if (signed.error || !signed.signedTxXdr) throw new Error(signed.error?.message || "Signature declined.");
  if (signed.signerAddress !== wallet.address) throw new Error("Varial signed with a different account.");
  const result = TransactionBuilder.fromXDR(signed.signedTxXdr, networkPassphrase);
  const expected = tx.hash();
  if (!result.hash().every((byte, i) => byte === expected[i]) || !result.signatures.length) {
    throw new Error("Varial returned an unexpected transaction.");
  }
  return result;
}

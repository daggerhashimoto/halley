// Offline adapter checks with an isolated SDK double. No installed extension,
// external account, stored keys or network requests are used.
import assert from "node:assert/strict";
import test from "node:test";
import { Account, Keypair, TransactionBuilder } from "@stellar/stellar-sdk/base";
import { contracts, networkPassphrase, WalletCanceled } from "../lib/model.ts";
import { invocation, rpc } from "../lib/rpc.ts";
import { connectWallet, sign } from "../lib/wallet.ts";

const signer = Keypair.random();
const address = signer.publicKey();
const other = Keypair.random().publicKey();
const wallet = { kind: "freighter", address };
const transaction = () => invocation(new Account(address, "0"), contracts.elasticVault, "sync_rebase", []);
const connect = () => connectWallet("freighter", () => {});

function extension(t, changes = {}) {
  const account = t.mock.method(rpc, "getAccount", async id => {
    assert.equal(id, address);
    return new Account(address, "0");
  });
  const api = {
    isConnected: async () => ({ isConnected: true }),
    getNetwork: async () => ({ network: "TESTNET", networkPassphrase }),
    requestAccess: async () => ({ address }),
    getAddress: async () => ({ address }),
    signTransaction: async (envelope, options) => {
      assert.deepEqual(options, { address, networkPassphrase });
      const tx = TransactionBuilder.fromXDR(envelope, networkPassphrase);
      tx.sign(signer);
      return { signerAddress: address, signedTxXdr: tx.toXDR() };
    },
    ...changes,
  };
  const access = t.mock.method(api, "requestAccess");
  const signing = t.mock.method(api, "signTransaction");
  t.mock.module("@stellar/freighter-api", { namedExports: api });
  return { account, access, signing };
}

test("Freighter adapter connects, requests a signature for the selected Testnet account and preserves the transaction", async t => {
  const { account, signing } = extension(t);
  const user = await connect();
  assert.deepEqual(user, wallet);
  assert.equal(account.mock.callCount(), 1);
  const tx = transaction();
  const result = await sign(tx, user);
  assert.deepEqual(result.hash(), tx.hash());
  assert.equal(result.signatures.length, 1);
  assert.equal(signing.mock.callCount(), 1);
});

test("new extension accounts require explicit funding and reuse their public address on retry", async t => {
  const { account, access } = extension(t);
  let active = false;
  account.mock.mockImplementation(async () => {
    if (!active) throw new Error("Account not found");
    return new Account(address, "1");
  });
  const funding = t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, "https://friendbot.stellar.org/?addr=" + address);
    active = true;
    throw new Error("Friendbot reply lost");
  });
  assert.deepEqual(await connect(), { kind: "unfunded", address });
  assert.equal(funding.mock.callCount(), 0);
  await assert.rejects(connectWallet("freighter", () => {}, other), /account changed/);
  assert.equal(funding.mock.callCount(), 0);
  assert.deepEqual(await connectWallet("freighter", () => {}, address), wallet);
  assert.deepEqual(await connectWallet("freighter", () => {}, address), wallet);
  assert.equal(funding.mock.callCount(), 1);
  assert.equal(access.mock.callCount(), 1);
});

test("wrong network blocks both access and a later signature", async t => {
  const { access, signing } = extension(t, { getNetwork: async () => ({ networkPassphrase: "another network" }) });
  await assert.rejects(connect(), /Switch Varial to Stellar Testnet/);
  await assert.rejects(connectWallet("freighter", () => {}, address), /Switch Varial to Stellar Testnet/);
  await assert.rejects(sign(transaction(), wallet), /Switch Varial to Stellar Testnet/);
  assert.equal(access.mock.callCount(), 0);
  assert.equal(signing.mock.callCount(), 0);
});

test("denying access prevents the account query", async t => {
  const { account } = extension(t, { requestAccess: async () => ({ address: "", error: { message: "Access declined" } }) });
  await assert.rejects(connect(), /Access declined/);
  assert.equal(account.mock.callCount(), 0);
});

test("the live Varial cancellation response is distinct from a failed transaction", async t => {
  const error = { message: "The user rejected this request." };
  const { account } = extension(t, {
    requestAccess: async () => ({ address: "", error }),
    signTransaction: async () => ({ signedTxXdr: "", error }),
  });
  await assert.rejects(connect(), e => e instanceof WalletCanceled && /Connection canceled/.test(e.message));
  assert.equal(account.mock.callCount(), 0);
  await assert.rejects(sign(transaction(), wallet), e => e instanceof WalletCanceled && /No transaction/.test(e.message));
});

test("switching accounts stops the request before signing", async t => {
  const { signing } = extension(t, { getAddress: async () => ({ address: other }) });
  await assert.rejects(sign(transaction(), wallet), /account changed/);
  assert.equal(signing.mock.callCount(), 0);
});

test("a declined signature returns the extension message", async t => {
  extension(t, { signTransaction: async () => ({ signedTxXdr: "", error: { message: "Signature declined" } }) });
  await assert.rejects(sign(transaction(), wallet), /Signature declined/);
});

test("an unsigned response cannot proceed", async t => {
  extension(t, { signTransaction: async envelope => ({ signerAddress: address, signedTxXdr: envelope }) });
  await assert.rejects(sign(transaction(), wallet), /unexpected transaction/);
});

import assert from "node:assert/strict";
import test from "node:test";
import { Account, Keypair } from "@stellar/stellar-sdk/base";
import { contracts } from "../lib/model.ts";
import { invocation, rpc } from "../lib/rpc.ts";
import { connectWallet, disconnect, restoreDemo, sign } from "../lib/wallet.ts";

test("demo keys persist after disconnect and can sign only for the active Testnet source", async t => {
  const saved = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: key => saved.get(key) ?? null,
      setItem: (key, value) => saved.set(key, value),
      removeItem: key => saved.delete(key),
    },
  });
  t.after(() => { delete globalThis.localStorage; });
  const funding = t.mock.method(globalThis, "fetch", async () => ({ ok: true }));
  t.mock.method(rpc, "getAccount", async id => new Account(id, "1"));
  const connect = () => connectWallet("demo", () => {});
  assert.equal(restoreDemo(), null);
  const wallet = await connect();
  assert.equal(funding.mock.calls[0].arguments[0], "https://friendbot.stellar.org/?addr=" + wallet.address);
  assert.deepEqual(restoreDemo(), wallet);

  const tx = invocation(new Account(wallet.address, "1"), contracts.elasticVault, "sync_rebase", []);
  const signed = await sign(tx, wallet);
  assert.equal(signed.signatures.length, 1);
  assert.ok(Keypair.fromPublicKey(wallet.address).verify(signed.hash(), signed.signatures[0].signature));
  await assert.rejects(sign({ source: wallet.address, networkPassphrase: "different" }, wallet), /does not match/);
  await assert.rejects(sign(tx, { ...wallet, address: Keypair.random().publicKey() }), /does not match/);

  disconnect();
  assert.equal(restoreDemo(), null);
  await assert.rejects(sign(tx, wallet), /wallet changed/);
  assert.deepEqual(await connect(), wallet);
  assert.equal(funding.mock.callCount(), 1);
});

// Exercise both live reserves using a single, unfunded, temporary browser wallet.
// The two saved receipts are local fixtures. Only read-only RPC calls are allowed.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { Keypair } from "@stellar/stellar-sdk/base";
import { activeWalletKey, contracts, rpcUrl } from "../lib/model.ts";
import previous from "../lib/legacy-testnet.json" with { type: "json" };

const base = new URL(process.env.APP_URL || "http://127.0.0.1:3000");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 }, reducedMotion: "reduce" });
  const errors = [];
  page.setDefaultTimeout(20000);
  page.on("pageerror", e => errors.push(e.message));
  await page.route(rpcUrl + "/**", route => {
    const request = route.request();
    if (request.method() === "OPTIONS" || request.postDataJSON().method === "simulateTransaction") return route.continue();
    errors.push(request.postDataJSON().method);
    return route.abort();
  });
  const wallet = Keypair.random();
  await page.addInitScript(({ origin, activeWalletKey, key, address, id }) => {
    if (location.origin !== origin || localStorage.getItem(activeWalletKey)) return;
    localStorage.setItem("elastic.testnet.demo.v1", key);
    localStorage.setItem(activeWalletKey, "demo");
    for (const [prefix, name, count] of [["", "Legacy", 5], [id + ".", "All-Weather", 4]]) {
      localStorage.setItem("elastic.testnet.receipts." + prefix + address, JSON.stringify([{
        time: Date.now(), label: name + " receipt", method: "redeem_all", phase: "Confirmed",
        hash: String(count).repeat(64), returned: Array(count).fill("1000000"),
      }]));
    }
  }, { origin: base.origin, activeWalletKey, key: wallet.secret(), address: wallet.publicKey(), id: contracts.elasticVault });

  const open = view => page.locator('[data-do="' + view + '"]').first().click();
  const close = () => page.keyboard.press("Escape");
  async function check(vault, name) {
    const symbols = Object.keys(vault.tokens);
    await page.locator(".portfolio-task").first().waitFor();
    await open("activity");
    const history = page.locator("dialog[open] .history-item");
    await history.filter({ hasText: name + " receipt" }).waitFor();
    assert.equal(await history.count(), 1);
    await history.click();
    await page.locator("dialog[open] .result-basket").waitFor();
    const receipt = await page.locator("dialog[open] .result-basket").innerText();
    for (const symbol of symbols) assert.ok(receipt.includes(symbol));
    await close();
    await open("Overview");
    await page.locator(".ingredient:not(:disabled)").first().waitFor();
    const rows = await page.locator("#assets .asset").allInnerTexts();
    assert.equal(rows.length, symbols.length);
    symbols.forEach((symbol, i) => assert.ok(rows[i].includes(symbol)));
    const logos = await page.locator("#assets .asset .token-art").evaluateAll(images =>
      Promise.all(images.map(async image => {
        await image.decode();
        return image.getAttribute("src");
      })));
    assert.deepEqual(logos, symbols.map(symbol => "/tokens/velorum/" + symbol.replace(/^t/, "") + ".svg"));
    await open("details");
    await page.getByText("Testnet contracts", { exact: true }).click();
    await page.locator('dialog[open] a[href*="' + vault.elasticVault + '"]').first().waitFor();
    await close();
    await open("Simulator");
    await page.locator(".sim-band").waitFor();
    assert.equal(await page.locator(".sim-band label").count(), symbols.length);
    await open("Portfolio");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    assert.deepEqual(errors, []);
    console.log(name, "verified", symbols.join(", "), "and isolated activity");
  }

  await page.goto(new URL("/#portfolio", base).href);
  await check(contracts, "All-Weather");
  await page.getByRole("link", { name: /Open legacy/ }).click();
  await page.getByText(/Legacy vault ·/).waitFor();
  await check(previous.contracts, "Legacy");
  await page.getByRole("link", { name: "All-Weather vault" }).click();
  await page.getByRole("link", { name: /Open legacy/ }).waitFor();
  await check(contracts, "All-Weather");
} finally {
  await browser.close();
}

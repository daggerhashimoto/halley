// Drop selected public reads at the browser boundary. All successful results are real RPC responses.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { chromium } from "playwright";
import { openAction } from "./navigation.mjs";
import { scValToNative, TransactionBuilder } from "@stellar/stellar-sdk/base";
import { contracts, networkPassphrase, rpcUrl } from "../lib/model.ts";
import { address } from "../lib/rpc.ts";
import { omnichainYieldVault as omni } from "../lib/vaults.ts";

const base = process.env.APP_URL || "http://127.0.0.1:3000";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  page.setDefaultTimeout(18000);
  const faults = [];
  page.on("pageerror", e => faults.push(e.message));
  const blocked = new Set(["preview_zap_in", "preview_mint_shares"]);
  let omitOmniTvl = false;
  let slowQuote;
  let delayPool = false;
  let releasePool;
  const poolRead = new Promise(resolve => { releasePool = resolve; });
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let requestStarted;
  const started = new Promise(resolve => { requestStarted = resolve; });
  await page.route(rpcUrl + "/**", async route => {
    if (route.request().method() !== "POST") return route.continue();
    const data = route.request().postDataJSON();
    if (data.method !== "simulateTransaction") {
      faults.push(data.method);
      return route.abort();
    }
    const tx = TransactionBuilder.fromXDR(data.params.transaction, networkPassphrase);
    const method = new TextDecoder().decode(tx.operations[0].func.invokeContract.functionName.bytes);
    if (omitOmniTvl && method === "total_supply" && isDeepStrictEqual(address(omni.contracts.elasticVault).address,
      tx.operations[0].func.invokeContract.contractAddress)) return route.abort();
    if (method === "tranche_state" && isDeepStrictEqual(address(omni.riskSplit.trancheVault).address,
      tx.operations[0].func.invokeContract.contractAddress)) return route.continue();
    if (delayPool && method === "tranche_state") await poolRead;
    if (blocked.has(method)) return route.abort();
    if (method === "lastprice" && blocked.has(scValToNative(tx.operations[0].func.invokeContract.args[0])[1])) {
      return route.abort();
    }
    if (slowQuote && method === "preview_mint_shares") {
      slowQuote = false;
      requestStarted();
      await held;
    }
    await route.continue();
  });
  const button = name => page.getByRole("button", { name, exact: typeof name === "string" }).first();
  const open = key => openAction(page, key);
  const see = locator => locator.waitFor();
  const gone = locator => locator.waitFor({ state: "hidden" });
  const refresh = () => page.locator("footer button").click();
  const quote = page.locator(".assembly .pair b");
  await page.goto(new URL("?vault=all-weather", base).href);
  const usdcQuote = page.locator(".zap-receive strong");
  await see(page.locator(".zap-form .field-error"));
  assert.doesNotMatch(await usdcQuote.innerText(), /≈/);
  blocked.delete("preview_zap_in");
  await button("Retry").click();
  await see(usdcQuote.filter({ hasText: /≈ .*eUSD/ }));
  await page.getByRole("radio", { name: "Basket tokens" }).check();
  await see(page.getByText(/Couldn’t reach Stellar Testnet/));
  assert.ok(await button("Breakdown").isDisabled());
  assert.equal(await quote.innerText(), "—");
  blocked.clear();
  await button("Retry").click();
  await see(page.locator(".ingredient:not(:disabled)").first());
  assert.match(await quote.innerText(), /^\$50\.00/);

  slowQuote = true;
  await page.getByLabel("You mint", { exact: true }).fill("1.25");
  await Promise.race([started, page.waitForTimeout(7000).then(() => { throw new Error("No quote request"); })]);
  assert.ok(await button("Breakdown").isDisabled());
  await page.getByLabel("You mint", { exact: true }).fill("2.5");
  await see(page.locator(".ingredient:not(:disabled)").first());
  assert.equal(await quote.innerText(), "$2.50");
  const completed = page.waitForResponse(r => r.url().startsWith(rpcUrl));
  release();
  await completed;
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await quote.innerText(), "$2.50");
  console.log("Quote errors, explicit retry and a late older response passed.");

  // Losing feed metadata must leave any existing price suspension intact.
  const beforeFeedLoss = await page.locator(".notice.warning").allTextContents();
  blocked.add("is_live");
  await refresh();
  await see(page.locator(".feed-summary").filter({ hasText: "4 unavailable" }));
  assert.equal(await page.locator(".asset").count(), 4);
  assert.deepEqual(await page.locator(".notice.warning").allTextContents(), beforeFeedLoss);
  blocked.clear();
  blocked.add("snapshot_info");
  await refresh();
  await see(page.getByText(/Can’t refresh the vault/));
  await see(page.locator("footer button").filter({ hasText: "Last read" }));
  blocked.clear();
  await button("Retry").click();
  await gone(page.getByText(/Can’t refresh the vault/));
  await gone(page.getByText(/4 unavailable/));
  console.log("Missing source status and stale vault recovery passed.");

  blocked.add(contracts.tokens.XAUM);
  await open("Simulator");
  await button("Shared Testnet").click();
  await see(button("Retry readings"));
  await see(page.locator(".sync-preview p").filter({ hasText: /would/ }));
  const prices = page.locator(".market-table tbody td:last-child");
  assert.deepEqual((await prices.allTextContents()).map(v => v.startsWith("$")), [true, true, true, false]);
  assert.equal(await prices.nth(3).innerText(), "Unavailable");
  blocked.clear();
  blocked.add("lastprice");
  await button("Retry readings").click();
  await see(button("Retry readings"));
  assert.ok((await prices.allTextContents()).every(v => v === "Unavailable"));
  blocked.clear();
  blocked.add("sync_rebase");
  await button("Retry readings").click();
  await see(page.getByText("Couldn’t preview a sync."));
  await see(prices.last().filter({ hasText: /^\$/ }));
  assert.ok((await prices.allTextContents()).every(v => v.startsWith("$")));
  blocked.clear();
  blocked.add("asset_configs");
  await button("Retry").click();
  await see(page.locator(".sync-preview p").filter({ hasText: /would/ }));
  await button("Edit shared prices").click();
  await see(page.getByText(/Some price checks are unavailable/));
  blocked.clear();
  await refresh();
  await gone(page.getByText(/Some price checks are unavailable/));
  await button(/Gold.*XAUM/).click();
  await button("Decrease").click();
  await page.getByLabel("Shock size in percent").fill("99");
  await see(page.locator(".sim-editor .price-limits"));
  await button("Back to sync").click();
  blocked.add("tranche_state");
  delayPool = true;
  await open("Risk");
  const weather = page.locator('.risk-card[data-vault="all-weather"]');
  const other = page.locator('.risk-card[data-vault="omnichain-yield"]');
  await see(weather.getByText("Reading the pool…"));
  await see(other.locator(".rs-go:enabled").last());
  assert.ok(await button("Choose sUSD").isDisabled());
  assert.deepEqual(await weather.locator(".apy-button b").allInnerTexts(), ["3.77%", "11.51%"]);
  await button("Pool guide for All-Weather").click();
  await see(page.locator(".risk-main").getByText("Reading the pool…"));
  assert.equal(await page.locator(".waiting-ticket").isVisible(), false);
  await button("Token map").press("Enter");
  const map = page.getByRole("dialog", { name: "How the tokens connect" });
  await see(map);
  delayPool = false;
  releasePool();
  await see(page.getByText(/Couldn’t load the pool/));
  assert.ok(await map.isVisible(), "the token map stays open across a delayed pool read");
  await page.keyboard.press("Escape");
  await gone(map);
  await see(page.locator(".risk-main h1"));
  assert.ok(await button("Choose sUSD").isDisabled());
  assert.equal(await page.locator(".risk-task").count(), 0);
  await open("Risk");
  await see(weather.getByRole("alert"));
  await see(other.locator(".rs-go:enabled").last());
  assert.ok(await button("Choose xYIELD").isEnabled());
  assert.ok(await button("Choose sUSD").isDisabled());
  assert.equal(await weather.locator(".rs-holding").count(), 0);
  await button("Choose xYIELD").click();
  await see(page.getByRole("heading", { name: "Mint xYIELD" }));
  await button("Back to positions").click();
  await see(weather.getByRole("alert"));
  blocked.clear();
  await weather.getByRole("button", { name: "Retry" }).click();
  await see(weather.locator(".rs-go:enabled").last());
  await gone(weather.getByRole("alert"));
  await button("Pool guide for All-Weather").click();
  await see(page.locator(".rs-learn"));
  assert.ok(await button("Choose sUSD").isEnabled());
  console.log("Independent market, sync and tranche retry paths passed.");

  await open("wallet");
  await button(/Freighter/).click();
  await see(page.getByText(/Varial .*wasn’t detected/));
  assert.ok(await button(/Browser wallet/).isEnabled());
  await page.keyboard.press("Escape");
  await gone(page.getByRole("dialog"));
  console.log("Missing Varial extension handled.");

  // Reading an explanation doesn't require the archive or a fresh vault read.
  let attempts = 0;
  await page.route("**/lean-proofs.json?*", route => {
    if (++attempts === 1) return route.abort();
    if (attempts === 2) return route.fulfill({ json: { digest: "previous", entries: [] } });
    return route.continue();
  });
  blocked.add("snapshot_info");
  await refresh();
  await see(page.getByText(/Can’t refresh the vault/));
  await open("Proofs");
  await see(page.locator(".proof-answer"));
  assert.equal(attempts, 0);
  assert.equal(await page.getByText(/Can’t refresh the vault/).count(), 0);
  await button("redemption_is_always_open").click();
  await see(page.locator(".proof-error"));
  await button("Try again").click();
  await page.waitForFunction(() => document.querySelector(".proof-error"));
  await button("Try again").click();
  await see(page.locator(".proof-source pre"));
  assert.equal(attempts, 3);
  await page.keyboard.press("Escape");
  await gone(page.getByRole("dialog"));
  blocked.clear();
  console.log("Proof explanations survived an RPC failure. Missing and mismatched sources retried.");
  omitOmniTvl = true;
  await open("Overview");
  const tvl = id => page.locator('.vault-card[data-vault="' + id + '"] dd').last();
  await see(tvl(omni.id).filter({ hasText: "Unavailable" }));
  assert.match(await tvl("all-weather").innerText(), /^\$/);
  omitOmniTvl = false;
  await refresh();
  await see(tvl(omni.id).filter({ hasText: /^\$/ }));
  await page.locator('.vault-card[data-vault="all-weather"] a').click();
  await see(page.locator(".summary .total"));
  console.log("The other card retains its TVL when one vault fails. Refresh recovers both.");


  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() { throw new DOMException("Access is denied for this document", "SecurityError"); },
    });
  });
  await page.route("https://friendbot.stellar.org/**", route => {
    faults.push("Storage was unavailable but the wallet requested funding");
    return route.abort();
  });
  await page.reload();
  await button("Switch to dark mode").click();
  await see(button("Switch to light mode"));
  await open("wallet");
  await button(/Browser wallet/).click();
  await see(page.getByRole("dialog").getByText(/Allow storage for this site or connect with Varial/));
  assert.ok(await button(/Varial \(Freighter\)/).isEnabled());
  assert.deepEqual(faults, []);
  console.log("Blocked browser storage explained before funding. No wallet connected or transaction submitted.");
} finally {
  await browser.close();
}

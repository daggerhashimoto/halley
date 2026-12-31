// Explicit opt-in. Uses isolated, Friendbot-funded demo wallets on localhost only.
// Only the separately gated prices mode edits and restores a new Testnet oracle.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { openAction } from "./navigation.mjs";
import { scValToNative, TransactionBuilder } from "@stellar/stellar-sdk/base";
import { assets, contracts, symbols, reference, epochs, explorer, networkPassphrase, outcomes, rpcUrl, riskSplit, zapper } from "../lib/model.ts";
import { targetCodes } from "../lib/zapper.ts";
import { previewEpoch, previewSync, readBalances, readMarket, readProtocol, readRisk } from "../lib/read.ts";
import { address as stellarAddress, rpc } from "../lib/rpc.ts";
import { receiptDetails } from "../lib/transactions.ts";
import { dollarValue, formatUnits, inputUnits, mintEstimate, quantity, parseUnits, portfolioValue, SHARES, USD } from "../lib/units.ts";

const base = new URL(process.env.APP_URL || "http://127.0.0.1:3000");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
assert.equal(networkPassphrase, "Test SDF Network ; September 2015");
assert.equal(rpcUrl, "https://soroban-testnet.stellar.org");
assert.equal(process.env.TESTNET_ROUNDTRIP, "1", "Set TESTNET_ROUNDTRIP=1 to submit demo transactions.");
const screenshots = process.env.SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });
const browser = await chromium.launch();
const faults = [];
const hashes = [];
const owners = [];
let submissions = 0;
let droppedHash;
const shot = async (page, label) => {
  if (screenshots) await page.screenshot({ path: screenshots + "/" + label + ".jpg", fullPage: !await page.locator("dialog[open]").count(), quality: 92 });
};
const btn = (root, name) => root.getByRole("button", { name, exact: typeof name === "string" }).first();
const dialog = page => page.getByRole("dialog");
const selectBasket = page => page.getByRole("radio", { name: "Basket tokens" }).check();
async function trade(page, name) {
  await page.getByRole("tab", { name, exact: true }).click();
  if (name === "Redeem") await selectBasket(page);
}
const amount = page => page.locator(".ticket input[inputmode=decimal]").first();
async function chooseUnit(page, name) {
  if (name === "Full balance") return btn(page, name).click();
  if (await page.locator(".ticket .amount-label .unit").first().innerText() === name) return;
  await btn(page, name === "Shares" ? /by shares$/ : /by eUSD$/).click();
}
async function nav(page, key) {
  await openAction(page, key);
  if (key === "Overview") await page.locator('.vault-card[data-vault="all-weather"] a').click();
}
const position = (page, token) => page.locator('.pf-list[data-vault="all-weather"] .pf-entry[data-symbol="' + token + '"]');
const basketFunds = page => page.locator(".pf-funds").filter({ hasText: /basket tokens/i });
async function openStarter(page) {
  await btn(page, /^Explore (All-Weather|the vault)$/).click();
  await btn(dialog(page), "Get basket tokens").click();
  await page.getByLabel("Basket packs").waitFor();
}
async function inspectExit(page) {
  await position(page, "xBASKET").click();
  await btn(page, "Redeem").click();
  await page.getByText("How to return to basket tokens", { exact: true }).click();
  await page.locator(".token-steps").getByText(/Receive ≈ .* weUSD/).waitFor();
}
async function pickPosition(page, token) {
  if (await btn(page, "Change").isVisible()) {
    await btn(page, "Change").click();
    await btn(page.locator(".rs-picker"), new RegExp(token)).click();
  } else {
    await btn(page, "Choose " + token).click();
  }
}
async function checkUI(page, step) {
  const issues = await page.evaluate(async () => {
    const result = (await window.axe.run(document)).violations.map(v => [v.id, v.nodes.map(n => n.target)]);
    const panel = document.querySelector("dialog[open]");
    if (document.documentElement.scrollWidth > innerWidth) result.push("page overflow");
    if (panel && panel.scrollWidth > panel.clientWidth + 1) result.push("dialog overflow");
    return result;
  });
  if (issues.length) faults.push([step, issues]);
  await shot(page, step);
}
async function wallet(width, fromStarter = false) {
  const page = await browser.newPage({ viewport: { width, height: 884 }, reducedMotion: "reduce" });
  page.on("pageerror", e => faults.push(e.message));
  page.on("request", request => {
    if (request.url().startsWith(rpcUrl) && request.method() === "POST" &&
        request.postDataJSON().method === "sendTransaction") submissions++;
  });
  page.setDefaultTimeout(40000);
  await page.goto(new URL("?vault=all-weather", base).href);
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  if (fromStarter) {
    await selectBasket(page);
    await btn(page, "Get starter basket").click();
    await dialog(page).getByText(/Connect to review your starter basket/).waitFor();
  } else if (width < 600) {
    await nav(page, "Portfolio");
    await openStarter(page);
    await page.getByLabel("Basket packs").fill("2");
    await btn(page.locator(".ticket"), "Connect wallet").click();
  } else await nav(page, "wallet");
  await btn(dialog(page), /Browser wallet/).click();
  if (fromStarter) {
    await btn(dialog(page), "Confirm starter basket").waitFor({ timeout: 65000 });
    assert.equal(submissions, 0, "connecting must only show a review");
    await checkUI(page, "starter-after-connect");
    await page.keyboard.press("Escape");
  }
  await dialog(page).waitFor({ state: "hidden", timeout: 65000 });
  if (width < 600 && !fromStarter) {
    await btn(page, "Get starter basket").waitFor();
    assert.equal(await page.getByLabel("Basket packs").inputValue(), "2");
    await nav(page, "Overview");
  }
  await page.locator("#liquid").getByText("0", { exact: true }).first().waitFor();
  await nav(page, "wallet");
  const address = await dialog(page).locator(".address-text").innerText();
  assert.match(address, /^G[A-Z2-7]{55}$/);
  await page.keyboard.press("Escape");
  const owner = { address, page };
  owners.push(owner);
  return owner;
}

// Interrupt only confirmation reads. The browser still makes one real submission.
// Reopen the restored receipt after a reload and query the same hash.
async function reloadDuringConfirmation(page) {
  const panel = dialog(page);
  let attempts = 0;
  const blockReads = async route => {
    const request = route.request();
    if (request.method() === "POST" && request.postDataJSON().method === "getTransaction") {
      attempts++;
      return route.abort();
    }
    await route.continue();
  };
  await page.route(rpcUrl + "/**", blockReads);
  await panel.getByText("Waiting for confirmation").waitFor();
  const href = await panel.locator("a").getAttribute("href");
  await page.reload();
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  await page.locator(".receipt-brief").filter({ hasText: "Check confirmation" }).click();
  assert.ok(attempts > 0);
  assert.equal(await panel.locator("a").getAttribute("href"), href);
  await panel.getByText(/Check this transaction before trying again/).waitFor();
  await btn(panel, "Check later in Activity").waitFor();
  await checkUI(page, "interrupted-confirmation");
  await page.unroute(rpcUrl + "/**", blockReads);
  const hash = href.split("/").at(-1);
  for (let i = 0; i < 24; i++) {
    if ((await rpc.getTransaction(hash)).status !== "NOT_FOUND") break;
    await new Promise(resolve => setTimeout(resolve, 1250));
  }
  await btn(panel, "Check again").click();
  await panel.getByText("Confirmed", { exact: true }).waitFor();
  return hash;
}

async function confirm(owner, method, { minimize = false, reload = false, token, next, expectedOutcome, bps } = {}) {
  const { page, address } = owner;
  const panel = dialog(page);
  const step = String(hashes.length + 1).padStart(2, "0") + "-" + method;
  await btn(panel, /^Confirm /).waitFor();
  const full = btn(panel, "Show exact amounts");
  const roundedReview = await panel.innerText();
  if (method === "zap_in") {
    assert.ok(roundedReview.includes("Review " + token + " mint"));
    assert.equal(await panel.locator(".rs-purchases[open] dt").count(), symbols.length);
  }
  await checkUI(page, step + "-review");
  if (await full.isVisible()) await full.click();
  const preview = await panel.innerText();
  const sync = method === "sync_rebase" || method === "sync_epoch";
  if (sync) {
    assert.ok(expectedOutcome && preview.includes(expectedOutcome), "check the sync outcome before signing");
    if (method === "sync_rebase") assert.equal(expectedOutcome, "Applied", "only apply a live price update");
  }
  if (await btn(panel, "Show rounded amounts").isVisible()) await btn(panel, "Show rounded amounts").click();
  await btn(panel, /^Confirm /).click();
  const interruptedHash = reload && await reloadDuringConfirmation(page);
  if (minimize) {
    await btn(panel, "Minimize").click();
    await page.locator(".receipt-brief").click();
  }
  await panel.locator(".receipt-title strong, .rs-success .good").filter({ hasText: /confirmed|failed|Check confirmation/i }).waitFor({ timeout: 110000 });
  await checkUI(page, step + "-result");
  const roundedReceipt = await panel.innerText();
  const detailsToggle = panel.locator("details:not([open]) > summary").filter({ hasText: "Transaction details" });
  if (await detailsToggle.isVisible()) await detailsToggle.click();
  if (await full.isVisible()) await full.click();
  const result = await panel.innerText();
  assert.match(result, /confirmed/i);
  const href = await panel.locator("a").getAttribute("href");
  assert.ok(href.startsWith(explorer + "/tx/"));
  const hash = href.split("/").at(-1);
  if (reload) assert.equal(hash, interruptedHash);
  assert.ok(!hashes.includes(hash));
  assert.equal(submissions, hashes.length + 1, "one submission per reviewed action");
  const record = await rpc.getTransaction(hash);
  assert.equal(record.status, "SUCCESS");
  assert.ok(result.includes(record.ledger.toLocaleString("en-US")));
  const tx = TransactionBuilder.fromXDR(record.envelopeXdr, networkPassphrase);
  assert.equal(tx.source, address);
  assert.equal(tx.operations.length, 1);
  const invocation = tx.operations[0].func.invokeContract;
  assert.equal(new TextDecoder().decode(invocation.functionName.bytes), method);
  const contract = method === "mint_basket_pack" ? contracts.basketFaucet :
    method === "faucet_mint" ? zapper.usdc : method === "zap_in" || method === "zap_out" ? zapper.contract :
    method === "move_asset" || method === "demo_reset" ? contracts.stressOracle :
    method === "sync_epoch" || /_(senior|junior)$/.test(method) ? riskSplit.trancheVault :
    method.startsWith("wrap_") || method === "unwrap" ? contracts.weUsd : contracts.elasticVault;
  assert.deepEqual(invocation.contractAddress, stellarAddress(contract).address);
  const args = invocation.args.map(arg => scValToNative(arg));
  if (sync) assert.deepEqual(args, []);
  else assert.equal(args[0], address);
  if (method === "move_asset") assert.deepEqual(args, [address, ["Stellar", contracts.tokens[token]], bps]);
  if (method === "demo_reset") assert.deepEqual(args, [address]);
  if (method.startsWith("redeem_")) assert.equal(args[method === "redeem_all" ? 1 : 2], address);
  const actual = record.returnValue ? scValToNative(record.returnValue) : undefined;
  const details = receiptDetails(record, method, address);
  if (method === "mint_basket_pack") {
    assert.equal(details.returned?.length, symbols.length);
    for (const [i, raw] of details.returned.entries()) {
      const units = formatUnits(BigInt(raw), assets[symbols[i]].decimals);
      const compact = quantity(BigInt(raw), assets[symbols[i]].decimals);
      assert.ok(roundedReview.includes(compact) && roundedReceipt.includes(compact));
      if (units !== compact) assert.ok(!roundedReview.includes(units) && !roundedReceipt.includes(units));
      assert.ok(preview.includes(units) && result.includes(units), "show each funded token in review and receipt");
    }
  }
  if (method === "mint_shares" || method === "mint_senior") {
    const received = formatUnits(BigInt(details.minted)) + (method === "mint_shares" ? " eUSD" : " sUSD");
    if (method === "mint_senior") assert.equal(await panel.locator(".rs-success h3").textContent(), received);
    else await panel.locator(".pair").filter({ hasText: "Received" }).getByText(received, { exact: true }).waitFor();
    if (method === "mint_shares") {
      assert.equal(BigInt(details.mintedShares), args[1]);
      assert.ok(result.includes(formatUnits(args[1], SHARES)), "show exact minted shares");
    }
  }
  if (method === "unwrap") {
    assert.ok(result.includes(formatUnits(BigInt(details.unwrapped)) + " eUSD"), "show both eUSD and returned shares");
  }
  if (method === "zap_in" || method === "zap_out") {
    assert.equal(args[1], targetCodes[token]);
    assert.equal(actual.usdc_per_leg.length, symbols.length);
    assert.equal(actual.usdc_per_leg.reduce((sum, n) => sum + n, 0n), actual.usdc_spent ?? actual.usdc_out);
    if (method === "zap_in") {
      assert.equal(actual.usdc_spent + actual.usdc_refunded, args[3]);
      assert.ok(actual.target_out >= args[5]);
      assert.ok(result.includes(formatUnits(actual.usdc_spent, USD) + " USDC"));
      assert.ok(result.includes(formatUnits(actual.usdc_refunded, USD) + " USDC"));
      assert.ok(result.includes(formatUnits(actual.target_out, SHARES)));
    } else {
      assert.ok(actual.usdc_out >= args[3]);
      assert.ok(result.includes(formatUnits(actual.usdc_out, USD) + " USDC"));
    }
  } else if (method === "faucet_mint") {
    assert.equal(args[1], 1_000n * 10_000_000n);
  } else if (sync) {
    assert.equal(typeof actual, "number");
    assert.equal((method === "sync_epoch" ? epochs : outcomes)[actual], expectedOutcome);
    assert.ok(result.includes(expectedOutcome), "receipt must show the recorded sync outcome");
  } else if (Array.isArray(actual)) {
    assert.deepEqual(actual, args.at(-1));
    for (const [i, n] of actual.entries()) {
      const units = formatUnits(n, assets[symbols[i]].decimals);
      const compact = quantity(n, assets[symbols[i]].decimals);
      assert.ok(roundedReview.includes(compact) && roundedReceipt.includes(compact));
      assert.ok(preview.includes(units), "missing reviewed leg");
      assert.ok(result.includes(units), "missing returned leg");
    }
  } else if (typeof actual === "bigint") {
    assert.ok(result.includes(formatUnits(actual, SHARES)), "missing returned amount");
    if (/_(senior|junior)$/.test(method)) {
      assert.equal(actual, args.at(-1));
      assert.ok(preview.includes(formatUnits(actual, SHARES)), "missing minimum output");
    }
  }
  hashes.push(hash);
  console.log(record.ledger, method, hash, JSON.stringify(actual, (_, n) => typeof n === "bigint" ? n.toString() : n));
  await panel.getByText("Refreshing balances…", { exact: true }).waitFor({ state: "hidden" });
  await btn(panel, next || (method === "mint_senior" || method === "mint_junior" ? "View my position" : "Done")).click();
  await page.locator("header .history:not(.pending)").waitFor();
  await panel.waitFor({ state: "hidden" });
  if (next === "Unwrap weUSD" || next === "Redeem eUSD") {
    await page.getByLabel(method === "unwrap" ? "You redeem" : "You unwrap", { exact: true }).waitFor();
    assert.equal(parseUnits(await amount(page).inputValue(), SHARES), actual, "carry forward only the confirmed return");
    await checkUI(page, step + "-continue");
  }
  return actual;
}

async function redeemAll(owner) {
  const { page } = owner;
  await trade(page, "Redeem");
  await chooseUnit(page, "Full balance");
  await btn(page, "Review redemption").click();
  await confirm(owner, "redeem_all");
}
async function unwrap(owner) {
  const { page } = owner;
  await trade(page, "Wrap");
  await page.getByRole("radio", { name: "Unwrap", exact: true }).check();
  await page.getByLabel("You unwrap", { exact: true }).waitFor();
  await btn(page, "Max").click();
  await btn(page, "Review unwrap").click();
  await confirm(owner, "unwrap", { next: "Redeem eUSD" });
}

async function checkExited(address) {
  const balances = await readBalances(address);
  assert.deepEqual([balances.eusd, balances.wrapped, balances.shares, ...balances.claims], Array(3 + symbols.length).fill(0n));
  assert.deepEqual((await readRisk(address)).account, { senior: 0n, junior: 0n, shares: 0n });
}

// A failed navigation after a successful mint must not discard the only copy
// of the demo wallet before we can exit. Never retry an unresolved submission.
async function exitAfterFailure(owner) {
  const { address, page } = owner;
  const { account } = await readRisk(address);
  const balances = await readBalances(address);
  if (!account.junior && !account.shares && !balances.wrapped && !balances.shares) return;
  console.error("Exiting confirmed demo positions through the wallet UI before closing.");
  await page.unrouteAll({ behavior: "wait" });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("about:blank");
  await page.goto(new URL("?vault=all-weather", base.origin).href);
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  await page.locator(".capacity").waitFor();
  await nav(page, "wallet");
  assert.equal(await dialog(page).locator(".address-text").innerText(), address);
  await page.keyboard.press("Escape");
  for (const [symbol, shares, method] of [
    ["sUSD", account.shares, "redeem_senior"],
    ["xBASKET", account.junior, "redeem_junior"],
  ]) {
    if (!shares) continue;
    await nav(page, "Portfolio");
    await position(page, symbol).click();
    await btn(page, "Redeem").click();
    await btn(page, "Redeem for weUSD").click();
    await btn(page, "Review " + symbol + " redemption").waitFor();
    assert.equal(parseUnits(await amount(page).inputValue(), SHARES), shares);
    await btn(page, "Review " + symbol + " redemption").click();
    await confirm(owner, method);
  }
  await nav(page, "Overview");
  if ((await readBalances(address)).wrapped) await unwrap(owner);
  if ((await readBalances(address)).shares) await redeemAll(owner);
  await checkExited(address);
  console.error("All demo positions closed. The original test failure still applies.");
}

async function verifyEmpty(owner, activityCount) {
  const { address, page } = owner;
  await checkExited(address);
  await page.reload();
  await page.locator(".history.populated").waitFor();
  await nav(page, "activity");
  assert.equal(await page.locator(".history-item").count(), activityCount);
  await shot(page, "activity-" + activityCount);
  await page.locator(".history-item").first().click();
  await btn(dialog(page), "Back to activity").click();
  await page.keyboard.press("Escape");
  await nav(page, "wallet");
  await btn(dialog(page), "Disconnect").click();
  await page.reload();
  await page.locator('header [aria-label="Connect wallet"]').waitFor();
  assert.equal(await page.locator(".history.populated").count(), 0);
}

// Only run these two permissionless shared actions in the explicit sync mode.
// No price edits. Abort if the vault would freeze or accept stale prices.
async function syncAndSettle(owner) {
  const { page } = owner;
  await nav(page, "Simulator");
  await btn(page, "Shared Testnet").click();
  const [before, preview] = await Promise.all([readProtocol(), previewSync()]);
  assert.equal(preview.outcome, "Applied");
  assert.equal(preview.rebase?.before, before.supply);
  assert.equal(preview.rebase?.shares, before.totalShares);
  await btn(page, "Review sync").click();
  await dialog(page).getByText("Applied", { exact: true }).waitFor();
  await confirm(owner, "sync_rebase", { expectedOutcome: "Applied", next: "Go to Tranches" });
  const after = await readProtocol();
  assert.equal(after.status, "Live");
  assert.equal(after.pending, null);
  assert.equal(after.totalShares, before.totalShares);
  assert.equal(after.supply, preview.rebase.after);
  console.log("Accepted reserve", formatUnits(before.supply), "to", formatUnits(after.supply), "eUSD");

  await btn(page, "Pool guide for All-Weather").click();
  await btn(page, "Pool details").click();
  const epoch = await previewEpoch();
  await dialog(page).getByText("Settlement details", { exact: true }).click();
  await btn(dialog(page), "Sync epoch").click();
  await dialog(page).getByText("Epoch preview").waitFor();
  await confirm(owner, "sync_epoch", { expectedOutcome: epochs[epoch.outcome] });
  const pool = (await readRisk()).value;
  assert.equal(pool.underlying_status, 0);
  assert.equal(pool.senior_nav_usd, epoch.senior_nav_usd);
  assert.equal(pool.redeem_junior_allowed, true);
  console.log("Epoch", epochs[epoch.outcome], "with", formatUnits(pool.senior_nav_usd), "senior claim");
}

// For a newly deployed basket only, before publishing its addresses. All
// edits are below vault limits. Never sync the edited prices into the vault.
async function priceJourney() {
  assert.equal(process.env.TESTNET_PRICE_EDITS, contracts.stressOracle, "Specify the new Testnet oracle address.");
  const owner = await wallet(1280);
  const { page } = owner;
  const baseline = reference.assets.map(a => BigInt(a.price8) * 1_000_000n);
  const market = async () => (await readMarket()).map(sample => sample?.price);
  const initial = await readProtocol();
  assert.equal(initial.status, "Live");
  assert.deepEqual(initial.accepted.prices, baseline.map(n => n / 10_000_000n));
  assert.deepEqual(await market(), baseline, "The shared feed already has changes. Stop here.");
  await nav(page, "Simulator");
  await btn(page, "Shared Testnet").click();
  const expected = [...baseline];
  const steps = [["Credit", -25], ["T-bills", 10], ["Peso", -50], ["Gold", 50]];
  try {
    for (const [i, [name, bps]] of steps.entries()) {
      const token = symbols[i];
      assert.deepEqual(await market(), expected);
      await btn(page, "Edit shared prices").click();
      await page.locator(".sim-editor .sim-presets button").filter({ hasText: token }).click();
      await btn(page, bps < 0 ? "Decrease" : "Increase").click();
      await page.locator("#price-size").fill(String(Math.abs(bps) / 100));
      await btn(page, "Review " + name).click();
      await dialog(page).getByText(token, { exact: true }).waitFor();
      assert.equal(await dialog(page).locator(".price-limits li").count(), 0);
      await confirm(owner, "move_asset", { bps, token, next: "View sync preview" });
      expected[i] = baseline[i] * (10_000n + BigInt(bps)) / 10_000n;
      assert.deepEqual(await market(), expected);
      const preview = await previewSync();
      assert.equal(preview.outcome, "Applied");
      const projected = initial.basket.reduce((sum, row, j) =>
        sum + row.pool_balance * (expected[j] / 10_000_000n) / 10n ** BigInt(row.token_decimals), 0n);
      assert.equal(preview.rebase.after, projected);
      assert.equal(preview.rebase.before, initial.supply);
      console.log(token, bps, "bps, verified prospective NAV", formatUnits(projected));
    }
  } finally {
    const current = await market();
    if (!current.every((v, i) => v === baseline[i])) {
      assert.deepEqual(current, expected, "Unrecognized concurrent changes, leaving the shared feed alone.");
      await btn(page, "Edit shared prices").click();
      await btn(page, "Review reset").click();
      await confirm(owner, "demo_reset", { next: "View sync preview" });
    }
  }
  assert.deepEqual(await market(), baseline);
  const final = await readProtocol();
  assert.deepEqual(final.accepted, initial.accepted);
  assert.equal(final.supply, initial.supply);
  assert.equal((await previewSync()).rebase.after, initial.supply);
  await verifyEmpty(owner, 5);
  assert.deepEqual(faults, []);
  console.log("Verified four independent Testnet moves and reset. Original readings and accepted NAV preserved.");
}

async function reloadJourney() {
  const owner = await wallet(375);
  const { page } = owner;
  await selectBasket(page);
  await btn(page, "Get starter basket").click();
  await confirm(owner, "mint_basket_pack", { reload: true, next: "Go to mint" });
  await btn(page, "Review mint").waitFor();
  assert.ok((await readBalances(owner.address)).collateral.every(n => n > 0n));
  await verifyEmpty(owner, 1);
  assert.deepEqual(faults, []);
  console.log("Verified one submission and the same confirmed receipt after a reload and a lost lookup.");
}

// Start with the action rather than the wallet menu. Cancel the resumed
// review, request two packs in Portfolio, then wrap only the second mint.
async function starterJourney() {
  const owner = await wallet(375, true);
  const { page, address } = owner;
  await nav(page, "Portfolio");
  await openStarter(page);
  await page.getByLabel("Basket packs").fill("2");
  await btn(page, "Get starter basket").click();
  await confirm(owner, "mint_basket_pack", { next: "Preview a mint" });
  await page.getByLabel("You mint", { exact: true }).fill("10");
  await btn(page, "Review mint").click();
  await confirm(owner, "mint_shares");
  const existing = (await readBalances(address)).shares;
  assert.ok(existing > 0n);
  await basketFunds(page).click();
  await btn(dialog(page), "Mint eUSD").click();
  await page.getByLabel("You mint", { exact: true }).fill("3");
  await btn(page, "Review mint").click();
  await confirm(owner, "mint_shares", { next: "Wrap eUSD" });
  const added = (await readBalances(address)).shares - existing;
  assert.ok(added > 0n && added < existing);
  await page.locator(".wrap-prefill").waitFor();
  await chooseUnit(page, "Shares");
  assert.equal(parseUnits(await amount(page).inputValue(), SHARES), added);
  await chooseUnit(page, "eUSD");
  await chooseUnit(page, "Shares");
  assert.equal(parseUnits(await amount(page).inputValue(), SHARES), added);
  await checkUI(page, "only-new-shares");
  await btn(page, "Review wrap").click();
  assert.equal(await confirm(owner, "wrap_shares"), added);
  assert.equal((await readBalances(address)).shares, existing, "earlier eUSD stays in the wallet");
  await nav(page, "Overview");
  await unwrap(owner);
  await redeemAll(owner);
  await verifyEmpty(owner, 6);
  assert.deepEqual(faults, []);
  console.log("Verified", hashes.length, "confirmed operations, starter review and exact second-mint wrapping.");
}

// Exercise both one-step routes with a new demo wallet. No price or sync calls.
async function riskJourney() {
  const [vault, { value: pool }] = await Promise.all([readProtocol(), readRisk()]);
  assert.ok(zapper && !vault.mintPaused && vault.status === "Live");
  assert.ok(!pool.underlying_status && pool.mint_senior_allowed && pool.redeem_junior_allowed);
  const owner = await wallet(1180);
  const { page, address } = owner;
  await checkExited(address);
  assert.equal((await readBalances(address)).usdc, 0n);
  await nav(page, "Risk");
  await btn(page, "Choose sUSD").click();
  await btn(page, "Request 1,000 USDC").click();
  await confirm(owner, "faucet_mint", { next: "Return to mint" });
  let balance = 1_000n * 10_000_000n;
  for (const token of ["sUSD", "xBASKET"]) {
    if (token === "xBASKET") {
      await page.setViewportSize({ width: 390, height: 844 });
      await btn(page, "Choose xBASKET").click();
    }
    const budget = page.getByLabel("Pay up to", { exact: true });
    await budget.fill("10");
    await page.locator(".rs-personal .rs-change").last().filter({ hasText: /^\+/ }).waitFor();
    await checkUI(page, token + "-quote");
    await btn(page, "Review mint").click();
    const entry = await confirm(owner, "zap_in", { token, next: "View my position" });
    assert.ok(entry.usdc_spent > 0n && entry.usdc_spent <= 10n * 10_000_000n);
    balance -= entry.usdc_spent;
    const { account } = await readRisk(address);
    assert.equal(token === "sUSD" ? account.shares : account.junior, entry.target_out);
    assert.equal((await readBalances(address)).usdc, balance);
    await btn(page, "Redeem " + token).waitFor();
    await checkUI(page, token + "-position");
    await btn(page, "Redeem " + token).click();
    await btn(page, "Max").click();
    await btn(page, "Review redemption").click();
    const exit = await confirm(owner, "zap_out", { token });
    balance += exit.usdc_out;
    assert.equal((await readBalances(address)).usdc, balance);
    await checkExited(address);
    await btn(page, "Back to positions").click();
    await btn(page, "Choose " + token).waitFor();
  }
  await verifyEmpty(owner, 5);
  assert.deepEqual(faults, []);
  console.log("Verified both risk positions from USDC and back, including exact receipts and zero remaining shares.");
}

async function guidedJourney(syncFirst = false) {
  const owner = await wallet(390);
  const { page } = owner;
  if (syncFirst) {
    await syncAndSettle(owner);
    await btn(page, "Choose xBASKET").click();
  } else {
    await nav(page, "Risk");
    await pickPosition(page, "xBASKET");
  }
  await btn(page, "Mint with weUSD").click();
  await btn(page, "Get started").click();
  await page.locator(".entry-path").waitFor();
  await checkUI(page, "get-started");
  await btn(page, "Get starter basket").click();
  const proceed = { next: "Continue in Tranches" };
  await confirm(owner, "mint_basket_pack", proceed);
  await page.getByLabel("You mint", { exact: true }).fill("10");
  await btn(page, "Review mint").click();
  await confirm(owner, "mint_shares", proceed);
  await page.getByLabel("You wrap", { exact: true }).waitFor();
  await btn(page, "Max").click();
  await btn(page, "Review wrap").click();
  const wrapped = await confirm(owner, "wrap_amount", proceed);
  await page.locator(".rs-order-head h2").filter({ hasText: "Mint xBASKET" }).waitFor();
  await btn(page, "Max").click();
  assert.equal(parseUnits(await amount(page).inputValue(), SHARES), wrapped);
  await page.locator(".rs-personal").waitFor();
  await checkUI(page, "deposit");
  if (syncFirst) {
    assert.equal(await btn(page, "Basket grows 10%").getAttribute("aria-pressed"), "true");
    await btn(page, "Basket falls 10%").click();
    await page.locator(".rs-personal").getByText("Estimated value after settlement").waitFor();
    await checkUI(page, "local-deposit-example");
    assert.equal(parseUnits(await amount(page).inputValue(), SHARES), wrapped);
  }
  await btn(page, "Review xBASKET mint").click();
  const junior = await confirm(owner, "mint_junior", { next: "View my position" });
  await btn(page, "View full portfolio").click();
  await inspectExit(page);
  await checkUI(page, "exit");
  await btn(page, "Redeem for weUSD").click();
  await page.getByLabel("You redeem", { exact: true }).waitFor();
  assert.equal(parseUnits(await amount(page).inputValue(), SHARES), junior);
  await btn(page, "Review xBASKET redemption").click();
  const proceeds = await confirm(owner, "redeem_junior", { next: "Unwrap weUSD" });
  if (!syncFirst) {
    // Only weUSD remains. Portfolio should offer the entire position to unwrap.
    const balances = await readBalances(owner.address);
    assert.equal(balances.eusd, 0n);
    assert.equal(balances.wrapped, proceeds);
    await nav(page, "Portfolio");
    await position(page, "weUSD").waitFor();
    assert.equal(await btn(page, "Send").count(), 0);
    await checkUI(page, "only-weUSD");
    await position(page, "weUSD").click();
    await btn(page, "Unwrap weUSD").click();
    await page.getByLabel("You unwrap", { exact: true }).waitFor();
    await btn(page, "Max").click();
    assert.equal(parseUnits(await amount(page).inputValue(), SHARES), proceeds);
    await checkUI(page, "portfolio-unwrap");
  }
  await btn(page, "Review unwrap").click();
  await confirm(owner, "unwrap", { next: "Redeem eUSD" });
  await btn(page, "Review redemption").click();
  await confirm(owner, "redeem_shares", { next: "View portfolio" });
  await basketFunds(page).waitFor();
  assert.equal(await page.locator(".pf-entry").count(), 0);
  await checkUI(page, "back-to-basket");
  await verifyEmpty(owner, syncFirst ? 9 : 7);
  assert.deepEqual(faults, []);
  console.log("Verified", hashes.length, "confirmed operations from an empty mobile wallet to xBASKET and back to the basket.");
}

async function vaultJourney() {
  const a = await wallet(1376);
  const { page } = a;
  await checkUI(page, "fresh");
  await nav(page, "Portfolio");
  await openStarter(page);
  await btn(page, "Get starter basket").click();
  // Drop only the successful HTTP acknowledgment. The single, real submission
  // must still resolve to the same hash via ordinary Testnet polling.
  const dropReply = async route => {
    const request = route.request();
    if (request.method() !== "POST" || request.postDataJSON().method !== "sendTransaction") {
      return route.continue();
    }
    const response = await route.fetch();
    const { result } = await response.json();
    if (result?.status !== "PENDING") return route.fulfill({ response });
    droppedHash = result.hash;
    await route.abort();
  };
  await page.route(rpcUrl + "/**", dropReply);
  await confirm(a, "mint_basket_pack", { minimize: true, next: "Preview a mint" });
  await page.unroute(rpcUrl + "/**", dropReply);
  assert.equal(droppedHash, hashes[0]);
  console.log("Confirmed the original hash after dropping the faucet submission response.");
  assert.equal(new URL(page.url()).hash, "#portfolio");
  await page.locator(".mint-changes").waitFor();
  const starter = await page.locator(".mint-changes tbody tr").filter({ hasText: "Basket tokens" }).locator("td").first().innerText();
  assert.notEqual(starter, "$0.00", "the mint preview must show the available collateral");
  await btn(page, "Max").click();
  await amount(page).waitFor();
  assert.ok(Number(await amount(page).inputValue()) > 10);
  const maxMint = parseUnits(await amount(page).inputValue(), USD);
  assert.equal(await page.locator(".capacity b").innerText(), mintEstimate(maxMint) + " eUSD");
  const roundedMax = mintEstimate(maxMint);
  if (roundedMax.startsWith("≈")) {
    assert.equal(await page.locator(".short-amount").innerText(), roundedMax);
    await amount(page).focus();
    assert.equal(await amount(page).inputValue(), inputUnits(maxMint, USD));
  }
  await checkUI(page, "mint-limit");
  await amount(page).fill(inputUnits(maxMint + 1n, USD));
  await page.getByRole("alert").filter({ hasText: "Choose Max" }).first().waitFor();
  await btn(page, "50%").click();
  assert.equal(parseUnits(await amount(page).inputValue(), 7), maxMint / 2n);
  await btn(page, "Max").click();
  assert.equal(parseUnits(await amount(page).inputValue(), 7), maxMint);
  await amount(page).fill("10");
  await btn(page, "See exact deposits").click();
  assert.equal(await dialog(page).locator("tbody tr").count(), symbols.length);
  await page.keyboard.press("Escape");
  await checkUI(page, "portfolio-before-mint");
  await btn(page, "Review mint").click();
  await page.keyboard.press("Escape");
  assert.equal(await amount(page).inputValue(), "10");
  await amount(page).press("Enter");
  await confirm(a, "mint_shares", { next: "Wrap eUSD" });
  assert.equal(new URL(page.url()).hash, "#portfolio");
  await page.locator(".pf-editor .wrap-form").waitFor();
  await amount(page).fill("5");
  await checkUI(page, "portfolio-before-wrap");
  await btn(page, "Review wrap").click();
  await confirm(a, "wrap_amount");
  await nav(page, "Overview");
  await trade(page, "Wrap");
  await chooseUnit(page, "Shares");
  await amount(page).fill("0.5");
  await btn(page, "Review wrap").click();
  await confirm(a, "wrap_shares");
  await nav(page, "Risk");
  for (const token of ["sUSD", "xBASKET"]) {
    await pickPosition(page, token);
    await btn(page, "Mint with weUSD").click();
    await amount(page).fill("1");
    await page.locator(".rs-personal").waitFor();
    assert.equal(await page.locator(".rs-personal .rs-result").count(), 2);
    await checkUI(page, "deposit-" + token);
    await btn(page, "Review " + token + " mint").click();
    await confirm(a, token === "sUSD" ? "mint_senior" : "mint_junior");
  }
  await nav(page, "Portfolio");
  await inspectExit(page);
  await page.keyboard.press("Escape");
  await page.locator(".pf-summary").waitFor();
  await page.keyboard.press("Escape");
  const total = page.locator(".pf-total");
  const [balances, reserve, tranches] = await Promise.all([readBalances(a.address), readProtocol(), readRisk(a.address)]);
  const { account, value: pool } = tranches;
  const junior = account.junior * pool.junior_nav_usd / pool.total_junior_shares;
  const expected = portfolioValue(balances, reserve.basket, account.senior, junior);
  assert.equal(await total.innerText(), dollarValue(expected.positions));
  await basketFunds(page).click();
  assert.equal(await dialog(page).locator(".breakdown tfoot td").innerText(), dollarValue(expected.collateral));
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "hidden" });
  assert.ok([balances.eusd, balances.wrapped, account.senior, account.junior].every(n => n > 0n));
  await checkUI(page, "all-positions");
  await page.setViewportSize({ width: 375, height: 812 });
  await checkUI(page, "all-positions-mobile");
  for (const name of ["eUSD", "weUSD", "sUSD", "xBASKET"]) {
    await position(page, name).click();
    await page.locator(".pf-summary h2").filter({ hasText: name }).waitFor();
    await checkUI(page, "position-" + name);
    if (name === "xBASKET") {
      await btn(page, "Redeem").click();
      await btn(page, "Redeem for weUSD").click();
    }
    else await page.keyboard.press("Escape");
  }
  await page.locator(".risk.ordering .ticket").waitFor();
  await page.locator(".rs-order-head h2").filter({ hasText: "Redeem xBASKET" }).waitFor();
  await amount(page).waitFor();
  assert.equal(parseUnits(await amount(page).inputValue(), SHARES), account.junior);
  await btn(page, /Pool details/).click();
  await dialog(page).getByText("Settlement details", { exact: true }).click();
  await btn(dialog(page), "Sync epoch").click();
  await dialog(page).getByText("Epoch preview").waitFor();
  await page.keyboard.press("Escape");
  for (const token of ["xBASKET", "sUSD"]) {
    if (token !== "xBASKET") await pickPosition(page, token);
    await btn(page, "Max").click();
    await btn(page, "Review " + token + " redemption").click();
    if (token === "sUSD") await confirm(a, "redeem_senior", { next: "Unwrap weUSD" });
    else await confirm(a, "redeem_junior");
  }
  await nav(page, "Overview");
  await trade(page, "Redeem");
  for (const [unit, n] of [["eUSD", "0.75"], ["Shares", "0.25"]]) {
    await chooseUnit(page, unit);
    await amount(page).fill(n);
    await btn(page, "Review redemption").click();
    await confirm(a, unit === "Shares" ? "redeem_shares" : "redeem_amount");
  }
  assert.equal(await page.getByRole("tab", { name: "Send" }).count(), 0);
  await unwrap(a);
  await redeemAll(a);
  await nav(page, "Simulator");
  await btn(page, "Shared Testnet").click();
  await btn(page, "Review sync").click();
  await dialog(page).getByText("Sync preview").waitFor();
  await checkUI(page, "sync-preview");
  await page.keyboard.press("Escape");
  await btn(page, "Edit shared prices").click();
  await btn(page, /Gold.*XAUM/).click();
  await btn(page, "Decrease").click();
  await page.locator("#price-size").fill("25");
  await btn(page, "Review Gold").click();
  await dialog(page).locator(".pair").getByText("−25%", { exact: true }).waitFor();
  await dialog(page).locator(".price-limits li").first().waitFor();
  await page.keyboard.press("Escape");
  await verifyEmpty(a, 12);
  assert.deepEqual(faults, []);
  console.log("Verified", hashes.length, "confirmed operations, all positions closed and wallet disconnected.");
}

try {
  if (process.argv[2] === "prices") await priceJourney();
  else if (process.argv[2] === "reload") await reloadJourney();
  else if (process.argv[2] === "starter") await starterJourney();
  else if (process.argv[2] === "guided") await guidedJourney();
  else if (process.argv[2] === "risk") await riskJourney();
  else if (process.argv[2] === "sync") await guidedJourney(true);
  else if (!process.argv[2]) await vaultJourney();
  else throw new Error("Unknown Testnet journey");
} catch (error) {
  for (const owner of owners) {
    if (submissions !== hashes.length) {
      console.error("Submission not verified. Skipping additional transactions.");
      break;
    }
    if (hashes.length) await exitAfterFailure(owner).catch(e => console.error("Could not exit demo positions:", e.message));
  }
  throw error;
} finally {
  await browser.close();
}

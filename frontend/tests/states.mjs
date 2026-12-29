// Synthetic UI states, never ledger evidence. Use a fresh, unfunded, local-only
// account. Reject every RPC method except public reads in this browser context.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { chromium, firefox, webkit } from "playwright";
import { Keypair, nativeToScVal, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk/base";
import { activeWalletKey, assets, contracts, networkPassphrase, rpcUrl, riskSplit, zapper } from "../lib/model.ts";
import { address, integer } from "../lib/rpc.ts";
import { readProtocol, readRisk } from "../lib/read.ts";
import { assetsFor, DOLLAR, ONE_SHARE } from "../lib/units.ts";

const base = new URL(process.env.APP_URL || "http://127.0.0.1:3000");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const engine = { chromium, firefox, webkit }[process.argv[2] || "chromium"];
assert.ok(engine, "Choose chromium, webkit or firefox");
const browser = await engine.launch({ executablePath: process.env.BROWSER_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 640 }, reducedMotion: "reduce" });
  const errors = [];
  page.setDefaultTimeout(16000);
  page.on("pageerror", e => errors.push(e.message));
  // Only the throwaway test profile and local frontend see these fixtures.
  const fixture = Keypair.random();
  await page.addInitScript(({ seed, address, walletKey, origin, vault }) => {
    if (location.origin !== origin) return;
    localStorage.setItem("elastic.testnet.demo.v1", seed);
    localStorage.setItem(walletKey, "demo");
    const now = Date.now();
    const activity = Array.from({ length: 12 }, (_, index) => ({
      label: "Wrap " + (index + 1) + " eUSD", method: "wrap_amount", time: now - 60000 * index,
      phase: index % 2 ? "Failed" : "Confirmed", hash: index.toString(16).repeat(64),
    }));
    Object.assign(activity[0], { method: "redeem_all", label: "Redeem all eUSD", ledger: 1,
      returned: ["1234567800000000000", "1256012300000000000", "789123456", "2500000"], claimsCreated: ["deJAAA", "deJTRSY"] });
    localStorage.setItem("elastic.testnet.receipts." + vault + "." + address, JSON.stringify(activity));
  }, { vault: contracts.elasticVault, seed: fixture.secret(), address: fixture.publicKey(), walletKey: activeWalletKey, origin: base.origin });

  let status = 0;
  let manualPause = true;
  let syncOutcome;
  let claim = 1_234_567_800_000_000_000n;
  let pending;
  const holdings = new Map();
  let paused = false;
  let openPool;
  const ids = [zapper.usdc, contracts.elasticVault, contracts.weUsd, riskSplit.trancheVault, riskSplit.xBasket, ...Object.values(contracts.tokens)];
  const changed = new Set(["valuation_status", "snapshot_info", "mint_paused", "pending_snapshot", "claim_of"]);
  const u32 = n => nativeToScVal(n, { type: "u32" });
  await page.route(rpcUrl + "/**", async route => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    const data = request.postDataJSON();
    if (data.method !== "simulateTransaction") {
      errors.push("Unexpected RPC " + data.method);
      return route.abort();
    }
    const tx = TransactionBuilder.fromXDR(data.params.transaction, networkPassphrase);
    const { functionName, args, contractAddress } = tx.operations[0].func.invokeContract;
    const method = new TextDecoder().decode(functionName.bytes);
    // An open-pool UI fixture must work even while Testnet prices are frozen.
    // Reuse the RPC envelope with a proportional test quote. No signatures.
    if (openPool && !paused && ["preview_mint_senior", "preview_mint_junior", "preview_redeem_junior"].includes(method)) {
      const { pool, result } = openPool;
      const amount = scValToNative(args[0]);
      const senior = method === "preview_mint_senior";
      const shares = (senior ? pool.total_senior_shares : pool.total_junior_shares) * pool.current_weusd_rate;
      const backing = (senior ? pool.senior_nav_usd : pool.junior_nav_usd) * ONE_SHARE;
      const quote = method === "preview_redeem_junior" ? amount * backing / shares : amount * shares / backing;
      const results = [{ auth: [], xdr: integer(quote).toXdr("base64") }];
      return route.fulfill({ headers: { "access-control-allow-origin": base.origin },
        json: { jsonrpc: "2.0", id: data.id, result: { ...result, results } } });
    }
    if (!changed.has(method)) return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    const row = json.result?.results?.[0];
    if (!row) return route.fulfill({ response });
    let value;
    if (method === "balance" || method === "shares_of") {
      const id = ids.find(token => isDeepStrictEqual(address(token).address, contractAddress));
      value = integer(holdings.get(id)?.[method] ?? 0n);
    }
    if (method === "tranche_state") {
      const state = xdr.ScVal.fromXdr(row.xdr, "base64");
      const fields = Object.fromEntries(state.map.map(({ key, val }) => [scValToNative(key), val]));
      const pool = scValToNative(state);
      openPool = !status && pool.underlying_status !== 0 ? { pool, result: json.result } : undefined;
      if (!paused && !openPool && !status) return route.fulfill({ response });
      value = paused ? nativeToScVal({
        ...fields, cr_bps: u32(11000), underlying_status: u32(0), mint_senior_allowed: nativeToScVal(false),
        redeem_junior_allowed: nativeToScVal(false), total_nav_usd: integer(110n * DOLLAR),
        senior_nav_usd: integer(100n * DOLLAR), eff_senior_nav_usd: integer(100n * DOLLAR),
        junior_nav_usd: integer(10n * DOLLAR),
      }) : nativeToScVal({
        ...fields, underlying_status: u32(status), mint_senior_allowed: nativeToScVal(!status),
        redeem_junior_allowed: nativeToScVal(!status),
      });
    }
    if (method === "claim_of") value = integer(scValToNative(args[1]) === contracts.tokens.deJAAA ? claim : 0n);
    if (method === "sync_rebase") value = u32(syncOutcome);
    if (method === "valuation_status") value = u32(status);
    if (method === "mint_paused") value = nativeToScVal(status === 2 && manualPause);
    if (method === "pending_snapshot") value = pending ?? nativeToScVal(null);
    if (method === "snapshot_info") {
      const snapshot = xdr.ScVal.fromXdr(row.xdr, "base64");
      const fields = Object.fromEntries(snapshot.map.map(({ key, val }) => [scValToNative(key), val]));
      value = nativeToScVal({ ...fields, status: u32(status) });
      if (!pending && status === 0) {
        const { prices, obs_ts } = scValToNative(fields.accepted);
        pending = nativeToScVal({
          prices: nativeToScVal(prices.map(p => integer(p * 2n))),
          obs_ts: nativeToScVal(obs_ts.map(t => nativeToScVal(t, { type: "u64" }))),
          new_nav: integer(scValToNative(fields.nav_usd) * 2n),
          tripped_at: fields.min_obs_ts, partial: nativeToScVal(false),
        });
      }
    }
    if (method === "pending_snapshot" && status !== 2) value = nativeToScVal(null);
    row.xdr = value.toXdr("base64");
    return route.fulfill({ response, json });
  });

  const btn = (label, root = page) => root.getByRole("button", { name: label, exact: true }).first();
  const panel = page.getByRole("dialog");
  const refresh = async () => {
    await page.locator("footer button:not(:disabled)").click();
    await page.locator("footer button:not(:disabled)").waitFor();
  };
  const audit = async (state) => {
    const result = await page.evaluate(async () => {
      const issues = (await window.axe.run(document)).violations.map(v => [v.id, v.nodes.map(n => n.target)]);
      const dialog = document.querySelector("dialog[open]");
      if (document.documentElement.scrollWidth > innerWidth) issues.push("overflow");
      if (dialog && dialog.scrollWidth > dialog.clientWidth + 1) issues.push("dialog overflow");
      for (const input of document.querySelectorAll(".number-slot input")) {
        if (input.clientWidth && input.scrollWidth > input.clientWidth + 1) issues.push("clipped amount " + input.value);
      }
      return issues;
    });
    if (state && process.env.SCREENSHOTS) {
      await mkdir(process.env.SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: process.env.SCREENSHOTS + "/" + state + ".png", fullPage: !await panel.isVisible() });
    }
    assert.deepEqual(result, [], state && state + " " + JSON.stringify(result));
  };
  await page.goto(base.href);
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  // On a short screen the previous receipt must still be visible when the list reopens.
  await page.getByRole("link", { name: "View claims" }).waitFor();
  await page.locator('[data-do="activity"]').press("Enter");
  const lastReceipt = panel.locator(".history-item").last();
  await lastReceipt.waitFor();
  assert.equal(await panel.locator(".history-item").count(), 12);
  await audit("activity");
  await panel.getByRole("button", { name: /Redeem all eUSD Confirmed with claims/ }).click();
  await panel.getByText("Confirmed with claims", { exact: true }).waitFor();
  assert.equal(await panel.getByText("Set aside to claim", { exact: true }).count(), 2);
  await audit("claims-receipt");
  await btn("Back to activity", panel).click();
  await lastReceipt.press("Enter");
  await panel.getByText("Transaction failed").first().waitFor();
  await audit("failed-receipt");
  await btn("Back to activity", panel).press("Enter");
  await panel.locator(".history-item:focus").waitFor();
  assert.ok(await lastReceipt.evaluate(row => {
    const rect = row.getBoundingClientRect();
    const dialog = row.closest("dialog");
    const header = dialog.querySelector(".section-title").getBoundingClientRect();
    return row === document.activeElement && rect.top >= header.bottom - 1 &&
      rect.bottom <= dialog.getBoundingClientRect().bottom + 1;
  }), "the last receipt must regain focus below the pinned title");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await page.getByRole("link", { name: "View claims" }).click();
  await page.locator(".value-parts").getByText(/To claim/).waitFor();
  assert.equal(await page.locator(".claim").count(), 1);
  await audit();
  await btn("Claim deJAAA").click();
  const owner = await panel.locator(".address-text").innerText();
  assert.match(owner, /^G[A-Z2-7]{55}$/);
  await panel.getByText("1.2346 deJAAA", { exact: false }).waitFor();
  await btn("Show exact amounts", panel).click();
  await panel.getByText("1.2345678 deJAAA", { exact: false }).waitFor();
  await page.keyboard.press("Escape");
  await btn("Change address for deJAAA").click();
  const destination = page.getByLabel("Deliver deJAAA to");
  await btn("Claim deJAAA").click();
  await page.getByText("Enter a Stellar account or contract address.").waitFor();
  await destination.fill("invalid");
  await btn("Claim deJAAA").click();
  await page.getByText("Enter a Stellar account or contract address.").waitFor();
  const other = Keypair.random().publicKey();
  await destination.fill(other);
  await btn("Use my wallet for deJAAA").click();
  assert.equal(await destination.count(), 0);
  await btn("Claim deJAAA").click();
  await panel.getByText("Claim to your wallet").waitFor();
  assert.equal(await panel.locator(".address-text").innerText(), owner);
  await page.keyboard.press("Escape");
  await btn("Change address for deJAAA").click();
  assert.equal(await destination.inputValue(), "");
  await destination.fill(other);
  await btn("Claim deJAAA").click();
  await panel.getByText(other, { exact: true }).waitFor();
  await btn("Confirm claim", panel).waitFor();
  await audit();
  claim = 0n;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await btn("Back to latest amounts", panel).waitFor();
  assert.equal(await btn("Confirm claim", panel).count(), 0);
  await btn("Back to latest amounts", panel).click();
  assert.equal(await page.locator(".claim").count(), 0);
  console.log("Fixture checks passed for selective claims, alternate destinations and stale reviews.");

  await page.locator('[data-do="Overview"]').click();
  const route = name => page.getByRole("radio", { name, exact: true });
  const tab = name => page.getByRole("tab", { name, exact: true });
  const escape = () => page.keyboard.press("Escape");
  const amount = page.locator(".ticket input[inputmode=decimal]").first();
  changed.add("balance");
  changed.add("shares_of");
  assert.ok(await route("USDC").isChecked());
  await btn("Request 1,000 USDC").click();
  await btn("Confirm USDC request", panel).waitFor();
  await escape();
  await tab("Redeem").click();
  assert.ok(await route("USDC").isChecked());
  await page.getByText(/You have no positions to redeem/).waitFor();
  await audit("empty-usdc-redemption");
  await tab("Wrap").click();
  assert.ok(await route("Wrap").isChecked());
  await btn("Mint weUSD with USDC").click();
  assert.ok(await route("weUSD").isChecked());
  await tab("Wrap").click();
  await route("Unwrap").check();
  await btn("Mint eUSD with USDC").click();
  assert.ok(await route("eUSD").isChecked());
  await tab("Wrap").click();
  await route("Wrap").check();
  await tab("Redeem").click();
  await btn("Mint with USDC").click();
  holdings.set(zapper.usdc, { balance: 120n * DOLLAR });
  holdings.set(contracts.elasticVault, { balance: assetsFor(34n * ONE_SHARE, await readProtocol()), shares_of: 34n * ONE_SHARE });
  await refresh();
  await btn("50%").click();
  assert.equal(await amount.inputValue(), "60");
  await btn("Max").click();
  assert.equal(await amount.inputValue(), "120");
  await amount.fill("121");
  await page.getByText("This exceeds your available balance.").waitFor();
  assert.ok(await btn("Review mint").isDisabled());
  await amount.fill("10");
  await btn("Review mint").click();
  await btn("Confirm mint with USDC", panel).waitFor();
  await btn("Show exact amounts", panel).click();
  await panel.getByText("Vault shares to mint").waitFor();
  await audit("usdc-mint-review");
  await escape();
  await tab("Redeem").click();
  await amount.fill("5");
  await btn("Review redemption").click();
  await btn("Confirm redemption to USDC", panel).waitFor();
  await panel.getByText("Redeem 5 eUSD", { exact: true }).waitFor();
  await btn("Show exact amounts", panel).click();
  await panel.getByText("Vault shares to redeem").waitFor();
  await audit("usdc-redeem-review");
  await escape();
  await tab("Wrap").click();
  await amount.fill("99");
  assert.ok(await btn("Review wrap").isDisabled());
  assert.equal(await page.locator(".wrap-form .zap-receive strong").innerText(), "— weUSD");
  await btn("Max").click();
  const fullEusd = await amount.inputValue();
  await btn("Wrap by shares").click();
  assert.equal(await amount.inputValue(), "34");
  await btn("50%").click();
  assert.equal(await amount.inputValue(), "17");
  await btn("Review wrap").click();
  await btn("Confirm wrap", panel).waitFor();
  await panel.getByText("Wrap 17 eUSD shares").waitFor();
  await audit("wrap-by-shares");
  await escape();
  await btn("Max").click();
  await btn("Wrap by eUSD").click();
  assert.equal(await amount.inputValue(), fullEusd);
  await btn("Review wrap").click();
  await btn("Show exact amounts", panel).click();
  await panel.getByText("Shares wrapped").waitFor();
  await panel.getByText("34", { exact: true }).waitFor();
  await audit("wrap-review");
  await escape();
  holdings.set(contracts.weUsd, { balance: 2n * ONE_SHARE + 1n });
  await refresh();
  await route("Unwrap").check();
  await btn("Max").click();
  assert.equal(await amount.inputValue(), "2.0000000000001");
  const currentOutput = await page.locator(".wrap-form .zap-receive strong").innerText();
  await btn("Review unwrap").click();
  await btn("Confirm unwrap", panel).waitFor();
  assert.ok((await panel.locator(".order-hero").innerText()).startsWith(currentOutput));
  await btn("Show exact amounts", panel).click();
  await panel.getByText("Shares returned").waitFor();
  const shareLines = await panel.getByText("2.0000000000001", { exact: true }).evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set(Array.from(range.getClientRects(), rect => rect.top)).size;
  });
  assert.equal(shareLines, 1, "Keep the final share digit on the same line at 320px");
  await audit("unwrap-review");
  holdings.set(contracts.weUsd, { balance: ONE_SHARE });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await btn("Back to latest amounts", panel).click();
  assert.ok(await btn("Review unwrap").isDisabled());
  await route("Wrap").check();
  assert.equal(await amount.inputValue(), fullEusd);
  console.log("Wrap, exact shares, full balance unwrap and stale review passed without signing.");
  holdings.clear();
  await tab("Mint").click();
  console.log("USDC request, empty wallet, spending limits and funded reviews passed without signing.");
  await route("Basket tokens").check();
  status = 1;
  await refresh();
  await page.getByText(/Some prices are out of date/).waitFor();
  status = 2;
  assert.ok(pending);
  await refresh();
  await page.getByText(/A large price move needs confirmation/).waitFor();
  await page.getByText("Minting is paused. You can still redeem.").waitFor();
  assert.ok(await btn("Review mint").isDisabled());
  assert.equal(await page.getByRole("link", { name: "Check price sync" }).getAttribute("href"), "#simulator/shared");
  await btn("Vault details").click();
  await panel.getByRole("heading", { name: "Pending snapshot" }).waitFor();
  assert.equal(await panel.locator(".snapshot-line").count(), 8);
  await audit();
  await page.keyboard.press("Escape");

  // Simulate two different limits without touching the shared price feed.
  const live = await readProtocol();
  const moved = live.accepted.prices.map((p, i) => i >= 2 ? p * 11575n / 10000n : p);
  const trippedAt = BigInt(Math.floor(Date.now() / 1000)) - 901n;
  const priceMove = time => nativeToScVal({
    prices: nativeToScVal(moved.map(integer)),
    obs_ts: nativeToScVal(live.accepted.obs_ts.map(t => nativeToScVal(t, { type: "u64" }))),
    new_nav: integer(live.basket.reduce((sum, r, i) => sum + r.pool_balance * moved[i] / (10n ** BigInt(r.token_decimals)), 0n)),
    tripped_at: nativeToScVal(time, { type: "u64" }), partial: nativeToScVal(false),
  });
  manualPause = false;
  pending = priceMove(trippedAt);
  changed.add("tranche_state");
  changed.add("sync_rebase");
  syncOutcome = 2;
  await refresh();
  await page.locator('[data-do="Risk"]').click();
  await page.locator(".position-guide .lesson-links").waitFor();
  assert.equal(await page.locator(".risk-notice").getAttribute("href"), "#simulator/shared");
  await audit("risk-frozen");
  await btn("Choose sUSD").click();
  await page.locator(".paused-trade .check-sync").waitFor();
  await audit("risk-frozen-order");
  await page.locator(".paused-trade .check-sync").click();
  const verdict = page.locator(".sync-preview .status");
  await verdict.filter({ hasText: "Still on hold" }).waitFor();
  const reasons = page.locator(".sync-recovery .price-limits li");
  await reasons.nth(1).waitFor();
  assert.equal(await reasons.count(), 2);
  for (const [i, token] of ["CETES", "XAUM"].entries()) {
    const row = reasons.nth(i);
    await row.getByText(token, { exact: true }).waitFor();
    await row.getByText("+15.75%", { exact: true }).waitFor();
    await row.getByText(i ? "10% limit" : "5% limit", { exact: true }).waitFor();
  }
  await page.getByText(/Earliest confirmation/).waitFor();
  const beforePrices = () => page.evaluate(() =>
    document.querySelector(".ticket").getBoundingClientRect().bottom <=
    document.querySelector(".oracle-prices").getBoundingClientRect().top);
  assert.ok(await beforePrices(), "mobile recovery takes priority over price details");
  assert.equal(await page.locator(".oracle-prices thead th:visible").count(), 3);
  assert.equal(await page.locator(".oracle-prices th .feed-source:visible").count(), 4);
  await audit("price-waiting");
  await page.setViewportSize({ width: 1366, height: 884 });
  assert.equal(await page.locator(".oracle-prices thead th:visible").count(), 4);
  await audit("price-waiting-wide");
  await btn("Review sync").click();
  await panel.getByText(/would leave Risk split deposits/).waitFor();
  await page.keyboard.press("Escape");
  syncOutcome = 0;
  await btn("Check again").click();
  await verdict.filter({ hasText: "Ready to sync" }).waitFor();
  await audit("price-ready");
  await page.setViewportSize({ width: 320, height: 640 });
  assert.ok(await beforePrices());
  await audit("price-ready-mobile");
  await btn("Review sync").click();
  await panel.getByText(/restore live prices/).waitFor();
  await btn("Confirm price sync", panel).waitFor();
  await audit("price-review");
  pending = priceMove(trippedAt + 1n);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await btn("Back to latest amounts", panel).waitFor();
  assert.equal(await btn("Confirm price sync", panel).count(), 0);
  await btn("Back to latest amounts", panel).click();
  changed.delete("sync_rebase");
  manualPause = true;
  await page.setViewportSize({ width: 320, height: 640 });
  await page.locator('[data-do="Overview"]').click();
  console.log("Price hold, ready preview and changed pending snapshot passed without signing.");
  pending = undefined;
  await refresh();
  await page.getByText(/A large price move needs confirmation/).waitFor();
  await page.getByRole("tab", { name: "Redeem" }).click();
  await page.getByLabel("You redeem", { exact: true }).waitFor();
  console.log("Partial, paused and tripped fixtures passed with and without a pending snapshot. No transactions submitted.");

  status = 0;
  const open = view => page.locator('[data-do="' + view + '"]').click();
  const pick = async token => {
    if (await btn("Change position").isVisible()) await btn("Change position").click();
    await btn(new RegExp(token), page.locator(".tranche-options")).click();
  };
  const position = token => page.locator('.position-row[data-symbol="' + token + '"]');
  await refresh();
  await open("Risk");
  await btn("Choose a position").click();
  await pick("xBASKET");
  await btn("Get started").click();
  await btn("Get starter basket").waitFor();
  await audit("starter");
  await btn("Get starter basket").click();
  await btn("Confirm starter basket", panel).waitFor();
  await escape();
  assert.equal(await page.locator(".entry-path li[aria-current]").count(), 1);
  for (const [sym, id] of Object.entries(contracts.tokens)) holdings.set(id, { balance: 1000n * 10n ** BigInt(assets[sym].decimals) });
  await refresh();
  await btn("Review mint").waitFor();
  await audit("from-basket");
  await amount.fill("5");
  await btn("Review mint").click();
  assert.equal(await panel.locator("tbody tr").count(), 4);
  await escape();
  assert.equal(await amount.inputValue(), "5");
  holdings.set(contracts.elasticVault, { balance: 20n * DOLLAR, shares_of: 22n * ONE_SHARE });
  await refresh();
  await btn("Review wrap").waitFor();
  await audit("from-eUSD");
  await escape();
  await btn("Continue with xBASKET").waitFor();
  holdings.set(contracts.weUsd, { balance: 12n * ONE_SHARE + 2345678901234n });
  holdings.set(riskSplit.trancheVault, { balance: 6n * DOLLAR, shares_of: 6n * ONE_SHARE + 1n });
  holdings.set(riskSplit.xBasket, { balance: 2n * ONE_SHARE + 1n });
  await refresh();
  await btn("Continue with xBASKET").click();
  await amount.fill("15");
  assert.ok(await btn("Review xBASKET mint").isDisabled());
  await btn("Get more weUSD").click();
  await btn("Review wrap").waitFor();
  await escape();
  await btn("Continue with xBASKET").click();
  assert.equal(await amount.inputValue(), "15");
  await btn("Max").click();
  assert.equal(await amount.inputValue(), "12.2345678901234");
  await page.locator(".compact-impact").waitFor();
  assert.equal(await page.locator(".deposit-scenario").count(), 0);
  await audit("risk-deposit");
  await btn("Try a price change with my deposit").click();
  await page.locator(".deposit-scenario h1:focus").waitFor();
  assert.equal(await btn("No change").getAttribute("aria-pressed"), "true");
  await btn("+10%").click();
  await page.locator(".deposit-scenario").getByText(/rises 10%/).waitFor();
  await audit("risk-example");
  await btn("Back to your deposit").click();
  await page.locator(".order-heading h2:focus").waitFor();
  assert.equal(await page.locator(".deposit-scenario").count(), 0);
  assert.equal(await amount.inputValue(), "12.2345678901234");
  await btn("Review xBASKET mint").click();
  await panel.getByText("Minimum return").waitFor();
  await panel.getByText(/You can lose your entire deposit/).waitFor();
  await panel.getByText("Receive in your wallet").click();
  await panel.getByText(owner, { exact: true }).waitFor();
  await audit("risk-review");
  await escape();
  await btn("Change position").click();
  await btn("Redeem").click();
  await escape();
  assert.equal(await amount.inputValue(), "12.2345678901234");
  await pick("sUSD");
  assert.equal(await amount.inputValue(), "");
  assert.equal(await page.locator(".deposit-scenario").count(), 0);
  await amount.fill("1");
  await page.locator(".compact-impact").waitFor();
  assert.equal(await page.locator(".deposit-scenario").count(), 0);
  await audit("risk-senior-deposit");
  await btn("Review sUSD mint").click();
  await panel.getByText(/You can lose your entire deposit/).waitFor();
  await btn("Confirm sUSD mint", panel).waitFor();
  await escape();
  await pick("xBASKET");
  await amount.fill("1");
  await page.locator(".compact-impact").waitFor();
  // Simulate a pool value that no longer matches the accepted vault price.
  paused = true;
  await refresh();
  await btn("Refresh prices").waitFor();
  assert.ok(await btn("Review xBASKET mint").isDisabled());
  assert.equal(await page.locator(".deposit-scenario").count(), 0);
  paused = false;
  await btn("Refresh prices").click();
  await page.locator(".compact-impact").waitFor();
  assert.equal(await amount.inputValue(), "1");
  await open("Portfolio");
  await position("xBASKET").waitFor();
  await audit("portfolio");
  for (const token of ["eUSD", "weUSD", "sUSD", "xBASKET"]) {
    await position(token).click();
    await page.locator(".portfolio-task h2").filter({ hasText: token }).first().waitFor();
    if (token === "sUSD" || token === "xBASKET") {
      await page.locator(".redemption-quote").getByText(/≈ .* weUSD/).waitFor();
      const steps = page.getByText("How to return to basket tokens", { exact: true });
      await steps.click();
      await page.locator(".token-steps").getByText(/Receive ≈/).waitFor();
      await steps.click();
    }
    await audit("holding-" + token);
    await escape();
    await position(token).waitFor();
  }
  await btn("How the tokens connect").click();
  assert.equal(await panel.getByText("In your wallet", { exact: true }).count(), 5);
  await audit("map");
  await escape();

  status = 2;
  await refresh();
  await position("xBASKET").click();
  const checkPrices = page.locator(".portfolio-task").getByRole("link", { name: "Check price sync" });
  await checkPrices.waitFor();
  assert.equal(await checkPrices.getAttribute("href"), "#simulator/shared");
  assert.equal(await btn("Add to xBASKET").count(), 0);
  assert.equal(await btn("Preview redemption").count(), 0);
  await audit("held-xBASKET");
  await escape();
  await position("sUSD").click();
  await page.getByText(/You can redeem sUSD at the last accepted prices/).waitFor();
  assert.ok(await btn("Preview redemption").isEnabled());
  assert.equal(await btn("Add to sUSD").count(), 0);
  await audit("held-sUSD");
  await escape();
  status = 0;
  paused = true;
  await refresh();
  await position("xBASKET").click();
  await btn("Check pool backing").click();
  await page.locator(".pause-notice").getByText("110%").waitFor();
  assert.equal(await btn("Review xBASKET redemption").count(), 0);
  await audit("paused");
  await pick("sUSD");
  await btn("Max").click();
  assert.equal(await amount.inputValue(), "6.0000000000001");
  await audit("senior-exit");
  paused = false;
  await pick("xBASKET");
  await btn("Refresh pool").click();
  await btn("Max").click();
  await btn("Review xBASKET redemption").click();
  await btn("Confirm xBASKET redemption", panel).waitFor();
  await escape();
  console.log("Guided entry, funded holdings, precision, mobile review and paused exits passed.",
    openPool ? "Used synthetic open-pool quotes." : "Used Testnet quotes.", "No transactions submitted.");

  // Mismatched vault reads must never present a plausible looking wallet total.
  await open("Simulator");
  await btn("Use my wallet").click();
  await btn("Refresh balances").waitFor();
  assert.equal(await page.locator(".sim-outcome").count(), 0);
  await audit("sim-mismatch");
  holdings.clear();
  await btn("Refresh balances").click();
  await page.getByText("Your wallet has no Velorum holdings yet.").waitFor();
  await audit("sim-empty");

  // Give the synthetic account exact contract-consistent shares in all four
  // positions, one loose token and a claim. Compare the two pages directly.
  const [vault, { value: pool }] = await Promise.all([readProtocol(), readRisk()]);
  const senior = 6n * ONE_SHARE + 1n;
  holdings.set(contracts.elasticVault, { balance: assetsFor(22n * ONE_SHARE, vault), shares_of: 22n * ONE_SHARE });
  holdings.set(contracts.weUsd, { balance: 12n * ONE_SHARE + 2345678901234n });
  holdings.set(riskSplit.trancheVault, { balance: senior * pool.eff_senior_nav_usd / pool.total_senior_shares, shares_of: senior });
  holdings.set(riskSplit.xBasket, { balance: 2n * ONE_SHARE + 1n });
  holdings.set(contracts.tokens.XAUM, { balance: 100_000_000n });
  claim = 1_234_567_800_000_000_000n;
  await refresh();
  await page.locator(".wallet-deltas .effect-row").nth(5).waitFor();
  assert.equal(await page.locator(".wallet-deltas .effect-row").count(), 6);
  const value = page.locator(".sim-outcome b");
  const total = await value.first().innerText();
  await audit("sim-wallet-320");
  const breakdown = page.locator(".wallet-deltas");
  await breakdown.locator("summary").filter({ hasText: "Basket tokens" }).click();
  await breakdown.locator("summary").filter({ hasText: "Claims" }).press("Enter");
  await breakdown.getByText("0.1 XAUM", { exact: true }).waitFor();
  await breakdown.getByText("1.2346 deJAAA", { exact: true }).waitFor();
  await page.locator(".wallet-impact").waitFor();
  await page.locator(".sim-wallet-action").evaluate(el => el.scrollIntoView({ block: "start" }));
  await page.locator(".mobile-estimate").waitFor({ state: "hidden" });
  await audit("sim-breakdown-320");
  await page.setViewportSize({ width: 1440, height: 900 });
  await audit("sim-wallet");
  await btn("Reset").click();
  assert.equal(await value.last().innerText(), total);
  assert.equal(await page.locator(".wallet-impact").count(), 0);
  await btn("All").click();
  await page.getByRole("slider").press("Home");
  await audit("sim-loss");
  await open("Portfolio");
  await page.locator(".value-parts").waitFor();
  assert.equal(await page.locator(".portfolio-top .position-value").innerText(), total);
  console.log("Empty, incomplete and mixed wallets passed. Simulator and Portfolio totals agree.");

  await open("Simulator");
  await btn("Shared Testnet").click();
  await page.locator(".sync-preview .status").waitFor();
  await btn("Review sync").click();
  await btn("Confirm price sync", panel).waitFor();
  await audit("sim-review-sync");
  await escape();
  await btn("Edit shared prices").click();
  await page.getByRole("button", { name: /Gold.*XAUM/ }).click();
  await btn("Decrease").click();
  const percent = page.getByLabel("Shock size in percent");
  await percent.fill("99");
  await page.locator(".sim-editor .price-limits li").first().waitFor();
  await audit("price-warning");
  await percent.fill("99.01");
  assert.ok(await btn("Review Gold").isDisabled());
  await percent.fill("12.35");
  await btn("Review Gold").click();
  await panel.getByText("−12.35%", { exact: true }).first().waitFor();
  await panel.locator(".price-limits li").first().waitFor();
  await panel.getByText("1,235 basis points").waitFor();
  await audit("sim-review-crash");
  await escape();
  assert.equal(await percent.inputValue(), "12.35");
  await btn("Review reset").click();
  await btn("Confirm reset", panel).waitFor();
  await escape();
  await btn("Back to sync").click();

  changed.add("sync_rebase");
  await page.setViewportSize({ width: 375, height: 812 });
  for (const [code, label] of [[1, "Some prices would stay"], [2, "Prices would freeze"]]) {
    syncOutcome = code;
    await btn("Local preview").click();
    await btn("Shared Testnet").click();
    await page.locator(".sync-preview .status").filter({ hasText: label }).waitFor();
    await audit("sim-outcome-" + code);
    await btn("Review sync").click();
    await btn("Confirm price sync", panel).waitFor();
    await panel.getByText(code === 1 ? "Partial" : "Tripped", { exact: true }).waitFor();
    await escape();
  }
  console.log("Shared outcomes and canceled price, reset and sync reviews passed. No transactions submitted.");

  holdings.clear();
  holdings.set(contracts.weUsd, { balance: 5n * ONE_SHARE });
  claim = 0n;
  await refresh();
  await open("Portfolio");
  await position("weUSD").waitFor();
  assert.equal(await btn("Send").count(), 0);
  await audit("wrapped-only-portfolio");
  await open("Overview");
  assert.equal(await page.getByRole("tab", { name: "Send" }).count(), 0);
  await tab("Wrap").click();
  assert.ok(await route("Unwrap").isChecked());
  await page.getByRole("tab", { name: "Redeem" }).click();
  await route("USDC").check();
  await page.locator(".zap-targets input[value=weUSD]:checked").waitFor();
  await btn("Max").click();
  assert.equal(await amount.inputValue(), "5");
  await route("Basket tokens").check();
  await btn("Unwrap weUSD").click();
  await page.getByLabel("You unwrap", { exact: true }).waitFor();
  await btn("Max").click();
  assert.equal(await amount.inputValue(), "5");
  await refresh();
  assert.equal(await amount.inputValue(), "5");
  await audit("wrapped-only-unwrap");
  assert.deepEqual(errors, []);
  console.log("Wrapped-only redemption guides the user to unwrap. No transactions submitted.");
} finally {
  await browser.close();
}

// Synthetic UI states, never ledger evidence. Use a fresh, unfunded, local-only
// account. Reject every RPC method except public reads in this browser context.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { chromium, firefox, webkit } from "playwright";
import { openAction } from "./navigation.mjs";
import { Keypair, nativeToScVal, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk/base";
import { activeWalletKey, assets, contracts, networkPassphrase, rpcUrl, riskSplit, zapper } from "../lib/model.ts";
import { omnichainYieldVault as omni } from "../lib/vaults.ts";
import { address, integer } from "../lib/rpc.ts";
import { readProtocol, readRisk } from "../lib/read.ts";
import { assetsFor, dollarValue, DOLLAR, ONE_SHARE, portfolioValue } from "../lib/units.ts";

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
    Object.assign(activity[2], { method: "zap_in", token: "sUSD", ledger: 3, nominal: "9934700000",
      positionBefore: "1254000000", positionAfter: "11188700000",
      zap: { kind: "in", usdc: "9950200000", refunded: "49800000", targetOut: "9934700000000001",
        perLeg: ["5474000000", "2486400000", "1194000000", "795800000"] } });
    Object.assign(activity[4], { method: "mint_senior", ledger: 4, returned: ["10000000000001"] });
    Object.assign(activity[6], { method: "mint_junior", ledger: 5, input: "20400000000000", returned: ["20000000000001"] });
    localStorage.setItem("elastic.testnet.receipts." + vault + "." + address, JSON.stringify(activity));
  }, { vault: contracts.elasticVault, seed: fixture.secret(), address: fixture.publicKey(), walletKey: activeWalletKey, origin: base.origin });

  let status = 0;
  let manualPause = true;
  let syncOutcome;
  let claim = 1_234_567_800_000_000_000n;
  let secondClaim = 0n;
  let pending;
  const holdings = new Map();
  let paused = false;
  let seniorClosed = false;
  let openPool;
  const ids = [zapper.usdc, contracts.elasticVault, contracts.weUsd, riskSplit.trancheVault, riskSplit.xBasket, ...Object.values(contracts.tokens)];
  const otherIds = [omni.contracts.elasticVault, omni.contracts.weUsd, omni.riskSplit.trancheVault,
    omni.riskSplit.xBasket, ...Object.values(omni.contracts.tokens)].filter(id => !ids.includes(id));
  ids.push(...otherIds);
  const changed = new Set(["valuation_status", "snapshot_info", "mint_paused", "pending_snapshot", "claim_of"]);
  const u32 = n => nativeToScVal(n, { type: "u32" });
  let prices;
  let historyError = false;
  let loseWalletRead = false;
  await page.route(rpcUrl + "/**", async route => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    const data = request.postDataJSON();
    // These prices belong only to this synthetic wallet. All non-read
    // methods remain blocked, including transaction submission.
    if (data.method === "getEvents") {
      if (historyError || !prices) return route.abort();
      const now = Math.floor(Date.now() / 1000);
      const { startLedger, endLedger } = data.params;
      const events = [96, 103, 99, 101].map((before, i) => ({
        type: "contract", ledger: prices.ledger - (4 - i) * 4200,
        ledgerClosedAt: new Date((now - (4 - i) * 21_000) * 1000).toISOString(),
        contractId: contracts.elasticVault, txHash: (i + 1).toString().repeat(64), id: String(i),
        transactionIndex: 1, operationIndex: 1,
        topic: [nativeToScVal("rebase", { type: "symbol" }).toXdr("base64")],
        value: nativeToScVal({ old_nav_usd: integer(prices.supply * BigInt(before) / 100n),
          new_nav_usd: integer(prices.supply * BigInt([103, 99, 101, 100][i]) / 100n),
          total_shares: integer(prices.totalShares) }).toXdr("base64"),
      })).filter(e => startLedger <= e.ledger && e.ledger < endLedger);
      return route.fulfill({ headers: { "access-control-allow-origin": base.origin },
        json: { jsonrpc: "2.0", id: data.id, result: { latestLedger: prices.ledger + 3000,
          oldestLedger: prices.ledger - 120000, latestLedgerCloseTime: String(now),
          oldestLedgerCloseTime: String(now - 600000), events, cursor: "" } } });
    }
    if (data.method !== "simulateTransaction") {
      errors.push("Unexpected RPC " + data.method);
      return route.abort();
    }
    const tx = TransactionBuilder.fromXDR(data.params.transaction, networkPassphrase);
    const { functionName, args, contractAddress } = tx.operations[0].func.invokeContract;
    const method = new TextDecoder().decode(functionName.bytes);
    if (loseWalletRead && method === "shares_of") return route.abort();
    const otherVault = otherIds.some(id => isDeepStrictEqual(address(id).address, contractAddress));
    // A simulated All-Weather price hold or redemption claim must stay in that vault.
    if (otherVault && method !== "balance" && method !== "shares_of") return route.continue();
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
      if (!paused && !seniorClosed && !openPool && !status) return route.fulfill({ response });
      value = paused ? nativeToScVal({
        ...fields, cr_bps: u32(11000), underlying_status: u32(0), mint_senior_allowed: nativeToScVal(false),
        redeem_junior_allowed: nativeToScVal(false), total_nav_usd: integer(110n * DOLLAR),
        senior_nav_usd: integer(100n * DOLLAR), eff_senior_nav_usd: integer(100n * DOLLAR),
        junior_nav_usd: integer(10n * DOLLAR),
      }) : nativeToScVal({
        ...fields, underlying_status: u32(status), mint_senior_allowed: nativeToScVal(!status && !seniorClosed),
        redeem_junior_allowed: nativeToScVal(!status),
      });
    }
    if (method === "claim_of") {
      const id = scValToNative(args[1]);
      value = integer(id === contracts.tokens.deJAAA ? claim : id === contracts.tokens.deJTRSY ? secondClaim : 0n);
    }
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
      for (const cell of document.querySelectorAll(".pf-entry strong, .pf-count, .pf-position-value, .pf-total")) {
        if (!cell.clientWidth) continue;
        const range = document.createRange();
        range.selectNodeContents(cell.lastChild);
        if (new Set([...range.getClientRects()].map(rect => rect.top)).size > 1) issues.push("split number " + cell.innerText);
      }
      for (const label of document.querySelectorAll(".pf-entry .apy-label")) {
        if (!label.clientWidth) continue;
        const name = document.createRange();
        name.selectNodeContents(label.previousSibling);
        const box = label.getBoundingClientRect();
        const count = label.closest(".pf-entry").querySelector(".pf-count").getBoundingClientRect();
        if (Math.abs(box.left - name.getBoundingClientRect().left) > 1) issues.push("misaligned APY");
        if (count.top < box.bottom && count.left > box.left && count.left < box.right) issues.push("crowded APY");
      }
      return issues;
    });
    if (state && process.env.SCREENSHOTS) {
      await mkdir(process.env.SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: process.env.SCREENSHOTS + "/" + state + ".png", fullPage: !await panel.isVisible() });
    }
    assert.deepEqual(result, [], state && state + " " + JSON.stringify(result));
  };
  const chooseAllWeather = () => page.locator('.vault-card[data-vault="all-weather"] a').click();
  await page.goto(new URL("?vault=all-weather", base).href);
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  // On a short screen the previous receipt must still be visible when the list reopens.
  await page.getByRole("link", { name: "View claims" }).waitFor();
  await page.locator('[data-do="activity"]').press("Enter");
  const lastReceipt = panel.locator(".history-item").last();
  await lastReceipt.waitFor();
  assert.equal(await panel.locator(".history-item").count(), 12);
  await audit("activity");
  await panel.getByRole("button", { name: /Minted 993.47 sUSD/ }).click();
  await panel.getByText("Mint confirmed").waitFor();
  assert.equal(await panel.locator(".receipt-title .receipt-value").textContent(), "993.47 sUSD");
  assert.equal(await panel.locator(".receipt-title img").getAttribute("src"), "/tokens/velorum/sUSD.svg");
  await panel.getByText("1,118.87 sUSD").waitFor();
  await panel.getByText("125.4 sUSD").waitFor();
  await panel.getByText("4.98 USDC").waitFor();
  await audit("risk-receipt");
  await panel.getByText("How your USDC was spent").click();
  assert.equal(await panel.locator(".rs-purchases dt").count(), 4);
  await panel.getByText("Transaction details").click();
  await panel.getByText("All-Weather", { exact: true }).waitFor();
  await btn("Show exact amounts", panel).click();
  await panel.getByText("993.4700000000001 sUSD shares").waitFor();
  assert.ok((await panel.getByRole("link").getAttribute("href")).endsWith("2".repeat(64)));
  await audit("risk-receipt-exact");
  await btn("Back to activity", panel).click();
  await panel.locator(".history-item").nth(4).click();
  await panel.locator(".rs-success h3").filter({ hasText: "1 sUSD shares" }).waitFor();
  assert.equal(await panel.getByText("New balance").count(), 0);
  await btn("Back to activity", panel).click();
  await panel.getByRole("button", { name: /Minted 2 xBASKET/ }).click();
  await panel.getByText("2.04 weUSD").waitFor();
  assert.equal(await panel.locator(".receipt-title img").getAttribute("src"), "/tokens/velorum/xBASKET.svg");
  await audit("risk-junior-receipt");
  await btn("Back to activity", panel).click();
  await panel.getByRole("button", { name: /Redeemed eUSD Tokens set aside/ }).click();
  await panel.getByText("Confirmed · Claim available", { exact: true }).waitFor();
  await panel.getByText("Set aside at redemption").waitFor();
  assert.equal(await panel.locator(".claim-created ~ .pair").count(), 2);
  assert.ok(await btn("Review claim", panel).isVisible(), "only one of the two historical claims remains");
  await audit("claims-receipt");
  await btn("Back to activity", panel).click();
  await lastReceipt.press("Enter");
  await panel.getByText("Transaction failed").first().waitFor();
  assert.equal(await panel.locator(".receipt-value").textContent(), "12 eUSD");
  assert.equal(await panel.locator(".receipt-title img").getAttribute("src"), "/tokens/velorum/eUSD.svg");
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
  secondClaim = 2_500_000_000_000_000_000n;
  await refresh();
  await page.locator('[data-do="activity"]').click();
  await panel.locator(".history-item").first().click();
  await btn("Review claims", panel).click();
  assert.equal(await panel.locator(".claim-front").count(), 2);
  await audit("multiple-claims");
  await panel.locator(".claim-front").filter({ hasText: "deJTRSY" }).click();
  await panel.getByRole("heading", { name: "Claim deJTRSY" }).waitFor();
  await page.keyboard.press("Escape");
  secondClaim = 0n;
  await refresh();
  await page.getByRole("link", { name: "View claims" }).click();
  const claimButton = page.locator(".claim-front");
  await claimButton.getByText(/deJAAA to claim/).waitFor();
  assert.equal(await claimButton.count(), 1);
  await audit("claim-no-positions");
  await claimButton.click();
  await audit("claim-detail");
  await btn("Review claim", panel).click();
  const owner = await panel.locator(".address-text").innerText();
  assert.match(owner, /^G[A-Z2-7]{55}$/);
  await panel.getByText("1.2346 deJAAA", { exact: false }).waitFor();
  await btn("Show exact amounts", panel).click();
  await panel.getByText("1.2345678 deJAAA", { exact: false }).waitFor();
  await page.keyboard.press("Escape");
  await claimButton.click();
  await btn("Change address", panel).click();
  const destination = page.getByLabel("Deliver deJAAA to");
  await btn("Review claim", panel).click();
  await page.getByText("Enter a Stellar account or contract address.").waitFor();
  await destination.fill("invalid");
  await btn("Review claim", panel).click();
  await page.getByText("Enter a Stellar account or contract address.").waitFor();
  const other = Keypair.random().publicKey();
  await destination.fill(other);
  await btn("Use my wallet", panel).click();
  assert.equal(await destination.count(), 0);
  await btn("Review claim", panel).click();
  await panel.getByText("Claim to your wallet").waitFor();
  assert.equal(await panel.locator(".address-text").innerText(), owner);
  await page.keyboard.press("Escape");
  await claimButton.click();
  await btn("Change address", panel).click();
  assert.equal(await destination.inputValue(), "");
  await destination.fill(other);
  await btn("Review claim", panel).click();
  await panel.getByText(other, { exact: true }).waitFor();
  await btn("Confirm claim", panel).waitFor();
  await audit();
  claim = 0n;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await btn("Back to latest amounts", panel).waitFor();
  assert.equal(await btn("Confirm claim", panel).count(), 0);
  await btn("Back to latest amounts", panel).click();
  await claimButton.waitFor({ state: "hidden" });
  console.log("Fixture checks passed for selective claims, alternate destinations and stale reviews.");

  await page.getByText("No positions yet").waitFor();
  await btn("Request 1,000 USDC").click();
  await btn("Confirm USDC request", panel).waitFor();
  await page.keyboard.press("Escape");
  const route = name => page.getByRole("radio", { name, exact: true });
  const tab = name => page.getByRole("tab", { name, exact: true });
  const escape = () => page.keyboard.press("Escape");
  const amount = page.locator(".ticket input[inputmode=decimal]").first();
  changed.add("balance");
  changed.add("shares_of");
  holdings.set(zapper.usdc, { balance: 120n * DOLLAR });
  await refresh();
  await page.locator(".pf-picker").waitFor();
  await audit("funded-portfolio");
  const switcher = root => root.getByRole("group", { name: "Choose a vault" });
  await btn(omni.name, switcher(page)).click();
  await btn("Mint hyUSD").waitFor();
  await route("hYIELD").check();
  await btn("Mint hYIELD").waitFor();
  await btn("All-Weather", switcher(page)).click();
  await btn("Mint eUSD").waitFor();
  await btn("About APY").click();
  await panel.locator(".apy-study").waitFor();
  await escape();
  await route("weUSD").check();
  await btn("Mint weUSD").click();
  await btn("25%").click();
  assert.equal(await amount.inputValue(), "30");
  await btn("Review mint").click();
  await btn("Confirm mint with USDC", panel).waitFor();
  await audit("portfolio-first-mint-review");
  await escape();
  assert.equal(await amount.inputValue(), "30");
  await escape();
  assert.ok(await route("weUSD").isChecked());
  prices = await readProtocol();
  holdings.set(contracts.elasticVault, { balance: assetsFor(34n * ONE_SHARE, prices), shares_of: 34n * ONE_SHARE });
  historyError = true;
  await refresh();
  await btn("Performance unavailable").click();
  await panel.getByText(/couldn’t verify/).waitFor();
  historyError = false;
  await btn("Try again", panel).click();
  await page.locator(".pf-change").waitFor();
  await audit("portfolio-performance");
  assert.equal(await page.locator(".pf-entry .apy-label").first().innerText(), "5.32% est. APY");
  assert.equal(await page.locator(".pf-performance .apy-label").count(), 0);
  await btn("24h").click();
  await btn("30d").click();
  await page.getByText("Available history").waitFor();
  await page.locator(".pf-change").click();
  await panel.locator(".pf-math").waitFor();
  await btn("7d", panel).click();
  const scrubber = panel.getByRole("slider");
  await scrubber.press("Home");
  assert.match(await scrubber.getAttribute("aria-valuetext"), /\$0.00/);
  await scrubber.press("End");
  await panel.getByText("How this is calculated").click();
  await audit("performance-report");
  await escape();
  await page.locator(".pf-entry").first().click();
  await btn("Wrap eUSD").click();
  await btn("50%").click();
  await btn("Review wrap").click();
  await btn("Confirm wrap", panel).waitFor();
  await escape();
  await escape();
  await page.locator(".pf-summary").waitFor();
  await escape();
  await page.locator(".pf-entry:focus").waitFor();
  await page.locator(".pf-funds").filter({ hasText: "USDC" }).click();
  await panel.locator(".pf-choices button").filter({ hasText: "weUSD" }).click();
  await btn("75%").click();
  assert.equal(await amount.inputValue(), "90");
  await page.setViewportSize({ width: 1140, height: 820 });
  await page.locator(".pf-editor").waitFor();
  assert.equal(await amount.inputValue(), "90", "a draft survives resizing from phone to desktop");
  await audit("positions-choose-mint");
  await escape();
  const large = 12345679n * ONE_SHARE / 100n;
  holdings.set(contracts.elasticVault, { balance: assetsFor(large, prices), shares_of: large });
  holdings.set(contracts.weUsd, { balance: 1n });
  await refresh();
  await page.locator(".pf-tiny").waitFor();
  await audit("large-holding");
  await page.setViewportSize({ width: 320, height: 640 });
  await page.locator(".pf-tiny").click();
  await page.locator('.pf-entry[data-symbol="weUSD"]').waitFor();
  await audit("small-balances");
  await page.locator('.pf-entry[data-symbol="weUSD"]').click();
  await page.locator(".pf-equation summary").click();
  await btn("Show exact balance").click();
  await page.locator(".pf-precise").getByText("0.0000000000001 weUSD").waitFor();
  await escape();
  await page.locator(".pf-tiny").click();
  await page.locator('.pf-entry[data-symbol="weUSD"]').waitFor({ state: "hidden" });
  holdings.clear();
  await refresh();
  await page.getByText("No positions yet").waitFor();
  await page.locator('[data-do="Overview"]').click();
  await chooseAllWeather();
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
  const weatherRisk = page.locator('.risk-card[data-vault="all-weather"]');
  const omniRisk = page.locator('.risk-card[data-vault="omnichain-yield"]');
  await weatherRisk.locator(".risk-notice").waitFor();
  await audit("risk-comparison-frozen");
  await btn("Pool guide for All-Weather").click();
  await page.locator(".rs-learn").waitFor();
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
  await panel.getByText(/would leave Tranches deposits/).waitFor();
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
  await chooseAllWeather();
  console.log("Price hold, ready preview and changed pending snapshot passed without signing.");
  pending = undefined;
  await refresh();
  await page.getByText(/A large price move needs confirmation/).waitFor();
  await page.getByRole("tab", { name: "Redeem" }).click();
  await page.getByLabel("You redeem", { exact: true }).waitFor();
  console.log("Partial, paused and tripped fixtures passed with and without a pending snapshot. No transactions submitted.");

  status = 0;
  const open = view => openAction(page, view);
  const pick = async token => {
    await btn("Change").click();
    await btn(new RegExp(token), page.locator(".rs-picker")).click();
  };
  const position = token => page.locator('.pf-entry[data-symbol="' + token + '"]');
  await refresh();
  await open("Risk");
  await btn("Choose xBASKET").click();
  assert.equal(await page.locator(".rs-order-head .apy-button b").innerText(), "11.51%");
  await btn("Request 1,000 USDC").click();
  await btn("Confirm USDC request", panel).waitFor();
  await escape();
  await btn("Mint with weUSD").click();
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
  await page.locator(".rs-order-head h2").filter({ hasText: "Mint xBASKET" }).waitFor();
  holdings.set(contracts.weUsd, { balance: 12n * ONE_SHARE + 2345678901234n });
  holdings.set(riskSplit.trancheVault, { balance: 6n * DOLLAR, shares_of: 6n * ONE_SHARE + 1n });
  holdings.set(riskSplit.xBasket, { balance: 2n * ONE_SHARE + 1n });
  await refresh();
  await page.locator(".rs-order-head").waitFor();
  await amount.fill("15");
  assert.ok(await btn("Review xBASKET mint").isDisabled());
  await btn("Get more weUSD").click();
  await btn("Review wrap").waitFor();
  await escape();
  await page.locator(".rs-order-head").waitFor();
  assert.equal(await amount.inputValue(), "15");
  await btn("Max").click();
  assert.equal(await amount.inputValue(), "12.2345678901234");
  await page.locator(".rs-personal").waitFor();
  await audit("risk-deposit");
  await btn("Basket falls 10%").click();
  assert.equal(await btn("Basket falls 10%").getAttribute("aria-pressed"), "true");
  await page.locator(".rs-math summary").click();
  await audit("risk-example");
  await btn("Basket grows 10%").click();
  assert.equal(await amount.inputValue(), "12.2345678901234");
  await btn("Review xBASKET mint").click();
  await panel.getByText("Minimum return").waitFor();
  await panel.getByText(/You can lose your entire deposit/).waitFor();
  await panel.getByText("Receive in your wallet").click();
  await panel.getByText(owner, { exact: true }).waitFor();
  await audit("risk-review");
  await escape();
  await btn("Change").click();
  await escape();
  assert.equal(await amount.inputValue(), "12.2345678901234");
  await pick("sUSD");
  assert.equal(await amount.inputValue(), "12.2345678901234");
  await amount.fill("1");
  await page.locator(".rs-personal").waitFor();
  await audit("risk-senior-deposit");
  await btn("Review sUSD mint").click();
  await panel.getByText(/You can lose your entire deposit/).waitFor();
  await btn("Confirm sUSD mint", panel).waitFor();
  await escape();
  await pick("xBASKET");
  await amount.fill("1");
  await page.locator(".rs-personal").waitFor();
  // Retrying a paused comparison must reread the pool while retaining the draft.
  seniorClosed = true;
  await refresh();
  const comparison = page.locator(".rs-personal");
  await btn("Retry", comparison).waitFor();
  seniorClosed = false;
  await btn("Retry", comparison).click();
  await comparison.locator('[data-symbol="sUSD"] .rs-result').filter({ hasText: "$" }).waitFor();
  assert.equal(await amount.inputValue(), "1");
  // Simulate a pool value that no longer matches the accepted vault price.
  paused = true;
  await refresh();
  await btn("Refresh prices").waitFor();
  assert.equal(await btn("Review xBASKET mint").count(), 0);
  assert.equal(await page.locator(".rs-personal").count(), 0);
  paused = false;
  await btn("Refresh prices").click();
  await page.locator(".rs-personal").waitFor();
  assert.equal(await amount.inputValue(), "1");
  await btn("Back to positions").click();
  await btn("Mint more sUSD").waitFor();
  assert.equal(await weatherRisk.locator(".rs-holding").count(), 2);
  await omniRisk.locator(".rs-go:enabled").last().waitFor();
  assert.ok(await btn("Choose syUSD", omniRisk).isEnabled());
  assert.equal(await omniRisk.locator(".risk-balance button").count(), 0);
  assert.deepEqual(await omniRisk.locator(".rs-holding strong").allInnerTexts(), ["$0.00", "$0.00"]);
  await audit("risk-holdings");
  const { value: omniPool } = await readRisk(undefined, omni);
  const omniShares = 9n * ONE_SHARE;
  const seniorBalance = omniShares * omniPool.eff_senior_nav_usd / omniPool.total_senior_shares;
  holdings.set(omni.riskSplit.trancheVault, { balance: seniorBalance, shares_of: omniShares });
  holdings.set(omni.riskSplit.xBasket, { balance: 3n * ONE_SHARE });
  await refresh();
  await btn("Redeem xYIELD", omniRisk).waitFor();
  assert.deepEqual(await omniRisk.locator(".rs-holding strong").allInnerTexts(), [
    dollarValue(seniorBalance), dollarValue(3n * ONE_SHARE * omniPool.junior_nav_usd / omniPool.total_junior_shares),
  ]);
  assert.equal(await page.locator(".risk-balance button").count(), 4);
  await audit("risk-both-vaults");
  await btn("Redeem syUSD", omniRisk).click();
  await page.locator(".rs-order-head h2").filter({ hasText: "Redeem syUSD" }).waitFor();
  assert.equal(await page.locator(".rs-order-head .rs-seal").getAttribute("src"), "/tokens/velorum/syUSD.svg");
  assert.equal(await page.locator(".vault-list [aria-current]").innerText(), omni.name);
  await page.locator(".risk-task :is(.rs-route, .pause-notice)").first().waitFor();
  if (!await page.locator(".risk-task .pause-notice").count()) {
    await btn("Redeem by shares").click();
    await btn("Max").click();
    assert.equal(await amount.inputValue(), "9");
    await btn("Redeem for hYIELD").waitFor();
  }
  await btn("Back to positions").click();
  await btn("Mint more sUSD").waitFor();
  holdings.delete(omni.riskSplit.trancheVault);
  holdings.delete(omni.riskSplit.xBasket);
  holdings.set(zapper.usdc, { balance: 120n * DOLLAR });
  await refresh();
  await btn("Mint more sUSD").click();
  await btn("25%").click();
  assert.equal(await amount.inputValue(), "30");
  if (!openPool) {
    await btn("Review mint").click();
    await btn("Confirm sUSD mint", panel).waitFor();
    assert.equal(await panel.locator(".rs-purchases[open] dt").count(), 4);
    assert.equal(await panel.locator(".position-seal img").getAttribute("src"), "/tokens/velorum/sUSD.svg");
    await panel.getByText("At most").waitFor();
    await panel.getByText("At least").waitFor();
    await audit("risk-usdc-review");
    await btn("What are sUSD shares?", panel).click();
    await panel.getByText(/Shares track your portion/).waitFor();
    await btn("Show exact amounts", panel).click();
    await audit("risk-usdc-exact");
    await escape();
    assert.equal(await amount.inputValue(), "30");
    await btn("Switch to xBASKET").click();
    await btn("Review mint").click();
    await btn("Confirm xBASKET mint", panel).waitFor();
    await panel.getByText(/Withdrawals can pause/).waitFor();
    await audit("risk-junior-review");
    await escape();
  }
  await btn("Back to positions").click();
  await btn("Redeem sUSD").click();
  await btn("Max").click();
  assert.equal(await amount.inputValue(), "6");
  await page.locator(".rs-units summary").click();
  await page.locator(".rs-units").getByText("6.0000000000001").waitFor();
  await page.locator(".rs-units summary").click();
  if (!openPool) {
    await btn("Review redemption").click();
    await btn("Confirm redemption to USDC", panel).waitFor();
    await btn("Show exact amounts", panel).click();
    await panel.getByText(/6\.0000000000001 sUSD shares/).waitFor();
    await escape();
  }
  await btn("Redeem by shares").click();
  await btn("Max").click();
  assert.equal(await amount.inputValue(), "6.0000000000001");
  await btn("Redeem for weUSD").click();
  assert.equal(await amount.inputValue(), "6.0000000000001");
  await btn("Review sUSD redemption").click();
  await btn("Confirm sUSD redemption", panel).waitFor();
  await escape();
  await btn("Back to positions").click();
  await btn("View full portfolio").click();
  await position("xBASKET").waitFor();
  await audit("portfolio");
  for (const token of ["eUSD", "weUSD", "sUSD", "xBASKET"]) {
    await position(token).click();
    await page.locator(".pf-summary h2").filter({ hasText: token }).first().waitFor();
    await page.locator(".pf-equation summary").click();
    await page.getByRole("button", { name: /Show exact (shares|balance)/ }).click();
    await page.locator(".pf-precise").waitFor();
    await btn("Redeem").click();
    await btn("Max").click();
    if (token === "sUSD") {
      assert.equal(await amount.inputValue(), "6.0000000000001");
      await page.locator(".pf-share-value").getByText(/shares ≈ .* sUSD/).waitFor();
    }
    if (token === "xBASKET") {
      assert.equal(await amount.inputValue(), "2.0000000000001");
      await page.getByText("How to return to basket tokens", { exact: true }).click();
      await page.locator(".token-steps").getByText(/Receive ≈ .* weUSD/).waitFor();
      await audit("basket-exit");
    }
    await escape();
    await page.locator(".pf-summary").waitFor();
    await audit("holding-" + token);
    await escape();
    await position(token).waitFor();
  }
  await btn("Value of your positions").click();
  await btn("How the tokens connect").click();
  assert.equal(await panel.getByText("In your wallet", { exact: true }).count(), 5);
  await audit("map");
  await escape();

  status = 2;
  await refresh();
  await position("xBASKET").click();
  const checkPrices = page.locator(".pf-inspector").getByRole("link", { name: "Check price sync" });
  await checkPrices.waitFor();
  assert.equal(await checkPrices.getAttribute("href"), "#simulator/shared");
  assert.equal(await btn("Mint more").count(), 0);
  assert.equal(await btn("Redeem").count(), 0);
  await audit("held-xBASKET");
  await escape();
  await position("sUSD").click();
  await page.getByText(/You can redeem sUSD at the last accepted prices/).waitFor();
  assert.ok(await btn("Redeem").isEnabled());
  assert.equal(await btn("Mint more").count(), 0);
  await audit("held-sUSD");
  assert.equal(await page.locator(".pf-intro .apy-button b").innerText(), "3.77%");
  await escape();
  await page.locator('.pf-entry[data-symbol="sUSD"]:focus').waitFor();
  status = 0;
  paused = true;
  await refresh();
  await position("xBASKET").click();
  await btn("Check pool backing").click();
  await page.locator(".pause-notice").getByText("110%").waitFor();
  assert.equal(await btn("Review xBASKET redemption").count(), 0);
  await audit("paused");
  await pick("sUSD");
  await btn("Redeem for USDC").waitFor();
  await btn("Redeem by shares").click();
  await btn("Max").click();
  assert.equal(await amount.inputValue(), "6.0000000000001");
  await audit("senior-exit");
  await pick("xBASKET");
  // Keep the simulated pool paused through selection and any automatic refresh.
  await btn("Refresh pool").waitFor();
  paused = false;
  await btn("Refresh pool").click();
  await btn("Redeem for USDC").waitFor();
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
  await page.getByText("Your wallet has no All-Weather holdings yet.").waitFor();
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
  await page.locator(".pf-total").waitFor();
  const expected = portfolioValue({
    eusd: assetsFor(22n * ONE_SHARE, vault), underlying: assetsFor(12n * ONE_SHARE + 2345678901234n, vault),
    collateral: [0n, 0n, 0n, 100_000_000n], claims: [claim, 0n, 0n, 0n],
  }, vault.basket, senior * pool.eff_senior_nav_usd / pool.total_senior_shares,
    (2n * ONE_SHARE + 1n) * pool.junior_nav_usd / pool.total_junior_shares);
  assert.equal(await page.locator(".pf-total").innerText(), dollarValue(expected.positions));
  assert.deepEqual(await page.locator(".pf-money.optical-cover > .optical-vault").evaluateAll(nodes => nodes.map(n => n.dataset.vault)),
    ["all-weather", "omnichain-yield"]);
  assert.equal(total, dollarValue(expected.total));
  await claimButton.waitFor();
  await page.locator(".pf-funds").filter({ hasText: dollarValue(expected.collateral) }).waitFor();
  await audit("full-portfolio");
  console.log("Portfolio shows positions, claims and collateral separately. Simulator includes all three.");

  const omniPrices = await readProtocol(true, omni);
  const omniBase = { balance: assetsFor(48n * ONE_SHARE, omniPrices), shares_of: 48n * ONE_SHARE };
  const previousCash = holdings.get(zapper.usdc);
  holdings.set(omni.contracts.elasticVault, omniBase);
  holdings.set(omni.contracts.weUsd, { balance: 12n * ONE_SHARE });
  holdings.set(zapper.usdc, { balance: 100n * DOLLAR });
  holdings.set(contracts.tokens.deJAAA, { balance: 1_500_000_000_000_000_000n });
  await refresh();
  const combined = expected.positions + omniBase.balance + assetsFor(12n * ONE_SHARE, omniPrices);
  const allocation = id => page.locator('.pf-allocation-list > [data-vault="' + id + '"] > strong');
  const omniRow = page.locator('.pf-list[data-vault="omnichain-yield"] .pf-entry[data-symbol=eUSD]');
  await omniRow.waitFor();
  assert.equal(await omniRow.locator("img").getAttribute("src"), "/tokens/velorum/hyUSD.svg");
  assert.equal(await page.locator('.pf-list[data-vault="all-weather"] .pf-entry[data-symbol=eUSD] img').getAttribute("src"),
    "/tokens/velorum/eUSD.svg");
  assert.equal(await page.locator(".pf-total").innerText(), dollarValue(combined));
  assert.equal(await allocation("all-weather").innerText(), dollarValue(expected.positions));
  assert.equal(await allocation(omni.id).innerText(), dollarValue(combined - expected.positions));
  assert.equal(await page.locator(".pf-funds").filter({ hasText: "100.00 USDC" }).count(), 1);
  assert.equal(await claimButton.count(), 1);
  assert.equal(await page.locator(".pf-overview .pf-ranges").count(), 1);
  await audit("both-vaults");
  const sharedToken = panel.locator(".breakdown tbody tr").filter({ hasText: "deJAAA" }).locator("td").first();
  const basketFunds = page.locator(".pf-funds").filter({ hasText: "Basket tokens in your wallet" });
  await basketFunds.click();
  assert.equal(await sharedToken.innerText(), "1.5");
  await btn(omni.name, switcher(panel)).click();
  await panel.locator(".breakdown").getByText("hSUSDAI").waitFor();
  assert.equal(await sharedToken.innerText(), "1.5");
  await audit("shared-token-omnichain");
  await btn("All-Weather", switcher(panel)).click();
  await escape();
  await omniRow.click();
  await page.locator(".pf-summary h2").filter({ hasText: "hyUSD" }).waitFor();
  assert.equal(await page.locator(".pf-intro .position-seal img").getAttribute("src"), "/tokens/velorum/hyUSD.svg");
  assert.match(page.url(), /vault=omnichain-yield#portfolio/);
  await btn("Mint more").click();
  await page.locator(".pf-editor h2").filter({ hasText: "Mint hyUSD" }).waitFor();
  await btn("25%").click();
  assert.equal(await amount.inputValue(), "25");
  await escape();
  await escape();
  await page.locator(".pf-activity").click();
  await panel.getByText("No activity in this browser").waitFor();
  await btn("All-Weather", switcher(panel)).click();
  await panel.locator(".history-item").last().waitFor();
  assert.equal(await panel.locator(".history-item").count(), 12);
  assert.equal(await page.evaluate(key => localStorage.getItem(key),
    "elastic.testnet.receipts." + omni.contracts.elasticVault + "." + fixture.publicKey()), null);
  await escape();
  await page.setViewportSize({ width: 320, height: 640 });
  await audit("both-vaults-320");
  await omniRow.click();
  await btn("Wrap hyUSD").waitFor();
  await escape();
  await page.locator('.pf-list[data-vault="all-weather"] .pf-entry[data-symbol=eUSD]').click();
  await btn("Wrap eUSD").waitFor();
  loseWalletRead = true;
  await refresh();
  await btn("Refresh balances").waitFor();
  assert.equal(await page.locator(".pf-total").innerText(), "—");
  await audit("wallet-unavailable-on-phone");
  loseWalletRead = false;
  await btn("Refresh balances").click();
  await omniRow.waitFor();
  assert.equal(await page.locator(".pf-total").innerText(), dollarValue(combined));
  holdings.set(omni.contracts.elasticVault, { ...omniBase, balance: omniBase.balance + 1n });
  await refresh();
  await page.getByText(/Prices changed while your balances loaded/).waitFor();
  assert.equal(await page.locator(".pf-total").innerText(), "—");
  assert.equal(await allocation(omni.id).innerText(), "—");
  assert.equal(await allocation("all-weather").innerText(), dollarValue(expected.positions));
  holdings.delete(omni.contracts.elasticVault);
  holdings.delete(omni.contracts.weUsd);
  holdings.delete(contracts.tokens.deJAAA);
  if (previousCash) holdings.set(zapper.usdc, previousCash);
  else holdings.delete(zapper.usdc);
  await refresh();
  assert.equal(await page.locator(".pf-total").innerText(), dollarValue(expected.positions));
  await page.setViewportSize({ width: 1440, height: 900 });
  console.log("Both vaults share one wallet total and USDC balance. History, mint and recovery stay scoped.");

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
  await chooseAllWeather();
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
  for (const context of browser.contexts()) {
    for (const page of context.pages()) await page.unrouteAll({ behavior: "wait" });
  }
  await browser.close();
}

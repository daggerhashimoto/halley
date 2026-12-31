// Against a running Halley frontend. No wallet access or submitted transactions.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import report from "../verification/proofs.json" with { type: "json" };
import allWeather from "../lib/testnet.json" with { type: "json" };
import omnichain from "../lib/omnichain-yield.json" with { type: "json" };
import { chromium, firefox, webkit } from "playwright";
import { openAction } from "./navigation.mjs";

const base = process.env.APP_URL || "http://127.0.0.1:3000";
const name = process.argv[2] || "chromium";
const engine = { chromium, firefox, webkit }[name];
assert.ok(engine, "Choose chromium, webkit or firefox");
const browser = await engine.launch({ executablePath: process.env.BROWSER_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 800 }, reducedMotion: "reduce", colorScheme: "dark" });
  const errors = [];
  const calls = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("request", r => {
    if (r.url().startsWith("https://soroban-testnet.stellar.org/") && r.method() === "POST") {
      calls.push(r.postDataJSON().method);
    }
  });
  page.setDefaultTimeout(25000);
  const item = s => page.locator(s);
  const tab = type => page.getByRole("tab", { name: type, exact: true });
  const unit = name => page.getByRole("radio", { name, exact: true });
  const button = name => page.getByRole("button", { name, exact: typeof name === "string" }).first();
  const open = target => openAction(page, target);
  const modal = page.getByRole("dialog");
  const weatherTokens = ["eUSD", "weUSD", "sUSD", "xBASKET"];
  const omniTokens = ["hyUSD", "hYIELD", "syUSD", "xYIELD"];
  const checkMarks = async (selector, symbols) => {
    const sources = await item(selector).evaluateAll(images => images.map(img =>
      img.getAttribute("src") || img.getAttribute("href")));
    assert.deepEqual(sources, symbols.map(symbol => "/tokens/velorum/" + symbol + ".svg"), selector);
  };
  const checkContracts = async ({ contracts, riskSplit, zapper }) => {
    await modal.locator("summary").click();
    const expected = [contracts.elasticVault, contracts.weUsd, contracts.crossChainRateOracle,
      contracts.stressOracle, contracts.basketFaucet, riskSplit.trancheVault, riskSplit.xBasket, zapper?.contract].filter(Boolean);
    const links = await modal.locator("details a").evaluateAll(anchors => anchors.map(a => a.href));
    assert.deepEqual(links.sort(), expected.map(id => "https://stellar.expert/explorer/testnet/contract/" + id).sort());
  };
  const escape = async () => {
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "hidden" });
  };
  const capture = async label => {
    if (!process.env.SCREENSHOTS) return;
    await mkdir(process.env.SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: process.env.SCREENSHOTS + "/" + label + ".png", fullPage: !await modal.isVisible() });
  };
  const layouts = new Map();
  const fit = async (label, workspace = false) => {
    for (const width of [320, 375, 430, 768, 861, 1024, 1366]) {
      await page.setViewportSize({ width, height: 800 });
      const issues = await page.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        const errors = [];
        if (document.documentElement.scrollWidth > innerWidth) errors.push("horizontal page overflow");
        const scope = document.querySelector("dialog[open]") || document;
        if (scope instanceof HTMLDialogElement && scope.scrollWidth > scope.clientWidth + 1) errors.push("horizontal dialog overflow");
        for (const coin of scope.querySelectorAll(".medal, .tranche-coin, .token, .position-seal, .rs-seal")) {
          const outer = coin.getBoundingClientRect();
          if (!outer.width || !outer.height) {
            if (coin.closest(".gain-key")) errors.push("hidden gains icon");
            continue;
          }
          const mark = coin.matches("img") ? coin : coin.querySelector("img");
          if (!mark) { errors.push("missing logo " + coin.dataset.token); continue; }
          try { await mark.decode(); } catch { errors.push("broken logo " + mark.src); }
          const inner = mark.getBoundingClientRect();
          if (mark.getAttribute("src") !== "/tokens/velorum/" + coin.dataset.token + ".svg") {
            errors.push("wrong artwork for " + coin.dataset.token);
          }
          if (Math.abs(inner.width - inner.height) > 1 || getComputedStyle(mark).maskImage !== "none") {
            errors.push("cropped or distorted logo " + coin.dataset.token);
          }
          const dx = inner.left + inner.width / 2 - outer.left - outer.width / 2;
          const dy = inner.top + inner.height / 2 - outer.top - outer.height / 2;
          if (Math.abs(dx) > 0.6 || Math.abs(dy) > 0.6) {
            errors.push("off-center icon " + coin.className + " " + dx.toFixed(2) + ", " + dy.toFixed(2));
          }
        }
        for (const payout of scope.querySelectorAll(".gain-key > span")) {
          const value = payout.querySelector("b");
          if (value.clientHeight > parseFloat(getComputedStyle(value).lineHeight) + 1) {
            errors.push("wrapped payout " + value.textContent);
          }
        }
        const diagram = scope.querySelector(".token-merge");
        if (diagram?.clientWidth) {
          const label = diagram.querySelector("strong").getBoundingClientRect();
          const token = diagram.querySelector(".output-token").getBoundingClientRect();
          const below = diagram.nextElementSibling.getBoundingClientRect();
          if (below.top - label.bottom < 12 || label.top - token.bottom < 4 ||
              Math.abs((label.left + label.right - token.left - token.right) / 2) > 1) {
            errors.push("crowded or off-center eUSD caption");
          }
        }
        for (const cell of scope.querySelectorAll(".breakdown tbody td, .breakdown tfoot td, .result-basket .pair > b")) {
          if (!cell.clientWidth || !cell.firstChild || cell.querySelector("small")) continue;
          const value = document.createRange();
          value.selectNodeContents(cell);
          if (value.getClientRects().length > 1) errors.push("wrapped amount " + cell.textContent);
        }
        for (const control of scope.querySelectorAll("button, a, input, summary")) {
          const { width, height } = control.getBoundingClientRect();
          if (!width || !height || !control.checkVisibility() || control.disabled) continue;
          if (width < 43.8 || height < 43.8) {
            errors.push("small target " + (control.getAttribute("aria-label") || control.textContent).trim().slice(0, 30) + " " + width + "×" + height);
          }
        }
        for (const element of scope.querySelectorAll("button, h1, h2, select, input, .pair, .pf-position-value, .pf-total, table")) {
          const rect = element.getBoundingClientRect();
          if (!rect.width || !rect.height || getComputedStyle(element).visibility === "hidden") continue;
          if (rect.left < -1 || rect.right > innerWidth + 1) errors.push(element.outerHTML.slice(0, 100));
          if (element.matches(".number-slot input") && (element.scrollWidth > element.clientWidth + 1 ||
            element.scrollHeight > element.clientHeight + 1)) errors.push("clipped amount");
        }
        return errors;
      });
      assert.deepEqual(issues, [], label + " at " + width + "px: " + issues.join(", "));
      if (workspace && width >= 861) {
        const geometry = await page.evaluate(() => {
          const box = selector => document.querySelector(selector).getBoundingClientRect();
          const ticket = box("main .ticket");
          return [ticket.left, ticket.width, ticket.top - box("main .spread").top,
            Math.abs(ticket.right - box(".mast").right), Math.abs(ticket.right - box("footer").right)].map(Math.round);
        });
        if (!layouts.has(width)) {
          assert.deepEqual(geometry.slice(-2), [0, 0], "align ticket, header and footer");
          layouts.set(width, geometry);
        }
        assert.deepEqual(geometry, layouts.get(width), label + " workspace alignment at " + width);
      }
    }
    const issues = await page.evaluate(async () => (await window.axe.run(document)).violations.map(v =>
      [v.id, v.nodes.map(n => n.target)]));
    assert.deepEqual(issues, [], label + " accessibility issues: " + JSON.stringify(issues));
    console.log(name, label, "fits 320–1366px, no axe violations");
  };

  await page.goto(base);
  const cards = item(".vault-card");
  const enterVault = id => item('.vault-card[data-vault="' + id + '"] .vault-entry');
  await cards.last().waitFor();
  const docs = page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Docs" });
  assert.equal(await docs.getAttribute("href"), "/docs");
  assert.equal(await docs.getAttribute("target"), "_blank");
  const theme = () => item("html").evaluate(root => getComputedStyle(root).colorScheme);
  assert.equal(await theme(), "light", "start in light mode even on a dark system");
  await button("Switch to dark mode").press("Enter");
  assert.equal(await theme(), "dark");
  await page.reload();
  await cards.last().waitFor();
  assert.equal(await theme(), "dark", "remember the explicit dark preference");
  await button("Switch to light mode").click();
  assert.equal(await theme(), "light");
  await page.mouse.move(0, 0);
  const brand = page.getByRole("button", { name: "Halley vault", exact: true });
  assert.equal(await brand.innerText(), "Halley");
  await brand.locator('img[src="/halley.svg"]').evaluate(image => image.decode());
  assert.equal(await item('link[rel="canonical"]').evaluate(link => link.href), "https://halley.finance/");
  for (const selector of ['meta[property="og:image"]', 'meta[name="twitter:image"]']) {
    assert.equal(await item(selector).getAttribute("content"), "https://halley.finance/halley-share.jpg");
  }
  await page.evaluate(() => document.fonts.ready);
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  assert.deepEqual(await cards.locator("h2").allTextContents(), ["All-Weather", "Omnichain Yield"]);
  assert.deepEqual(await cards.locator("dl > div:first-child dd").allTextContents(), ["5.32%", "5.71%"]);
  assert.equal(await item(".ticket").count(), 0);
  for (const card of await cards.all()) {
    assert.match(await card.locator("dd").last().innerText(), /^\$[\d,]+\.\d{2}$/);
  }
  const images = await cards.evaluateAll(nodes => nodes.map(n => n.querySelector(".optical image").getAttribute("href")));
  assert.equal(new Set(images).size, 2);
  await fit("vault comparison");
  const proofMenu = item(".proofs-trigger");
  const proofLinks = item("#proofs-links");
  await proofMenu.press("ArrowDown");
  await proofLinks.locator('[data-do="Proofs"]:focus').waitFor();
  await page.keyboard.press("ArrowDown");
  await proofLinks.locator('[data-do="Simulator"]:focus').waitFor();
  await page.keyboard.press("Escape");
  await item(".proofs-trigger:focus").waitFor();
  assert.equal(await proofMenu.getAttribute("aria-expanded"), "false");
  await proofMenu.click();
  await fit("Proofs dropdown");
  await item("main h1").click({ position: { x: 10, y: 12 } });
  await proofLinks.waitFor({ state: "hidden" });
  for (const width of [320, 390, 700, 701, 1024, 1440]) {
    await page.setViewportSize({ width, height: 810 });
    const [a, b] = await cards.evaluateAll(nodes => nodes.map(card => {
      const box = card.getBoundingClientRect();
      return { right: box.right, left: box.left, heights: [...card.querySelectorAll("dt, dd, .primary")].map(n => n.getBoundingClientRect().top) };
    }));
    assert.ok(a.right < b.left, "side by side at " + width);
    // Grid tracks can differ by a fractional layout unit in WebKit.
    assert.ok(a.heights.every((top, i) => Math.abs(top - b.heights[i]) < .25),
      "aligned APY, TVL and buttons at " + width);
  }
  for (const motion of ["no-preference", "reduce"]) {
    await page.emulateMedia({ reducedMotion: motion });
    for (const card of await cards.all()) {
      const art = card.locator(".optical");
      const figures = card.locator(".vault-figures");
      const before = await figures.boundingBox();
      const box = await art.boundingBox();
      await page.mouse.move(box.x + box.width * .8, box.y + box.height * .3);
      if (motion === "reduce") {
        await page.evaluate(() => new Promise(requestAnimationFrame));
        assert.equal(await cards.locator("[data-lit]").count(), 0);
      } else {
        await card.locator('.optical[data-lit="upper"]').waitFor();
        assert.equal(await cards.locator("[data-lit]").count(), 1);
      }
      assert.deepEqual(await figures.boundingBox(), before, "hover keeps both metrics stationary");
      await page.mouse.move(1, 1);
      await card.locator(".optical[data-lit]").waitFor({ state: "hidden" });
    }
  }
  await enterVault("omnichain-yield").press("Enter");
  await page.getByRole("heading", { name: "Omnichain Yield basket" }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("vault"), "omnichain-yield");
  await page.goBack();
  await cards.last().waitFor();
  await page.goForward();
  await page.getByRole("heading", { name: "Omnichain Yield basket" }).waitFor();
  await button("All vaults").click();
  await enterVault("all-weather").click();
  await item(".asset").first().waitFor();
  assert.equal(new URL(page.url()).searchParams.get("vault"), "all-weather");
  assert.ok(await unit("USDC").isChecked());
  assert.ok(await unit("eUSD").isChecked());
  assert.equal(await page.getByLabel("Pay up to", { exact: true }).inputValue(), "50");
  const positions = item(".zap-targets");
  const lesson = item(".position-explanations [aria-hidden=false]");
  await item(".zap-receive strong").filter({ hasText: /≈ .*eUSD/ }).waitFor();
  await checkMarks(".summary .medal img", weatherTokens.slice(0, 2));
  await checkMarks(".vault-option img", weatherTokens);
  await checkMarks(".position-seal img", ["eUSD"]);
  await fit("default USDC mint");
  assert.deepEqual(await positions.locator(".apy-label").allInnerTexts(),
    ["5.32% est. APY", "5.32% est. APY", "3.77% est. APY", "11.51% est. APY"]);
  await capture("apy-vault");
  await page.setViewportSize({ width: 375, height: 812 });
  await capture("apy-vault-mobile");
  await button("About APY").press("Enter");
  await modal.locator(".apy-study summary").click();
  await modal.getByText(/3,000 one-year/).waitFor();
  assert.equal(await modal.locator('a[href^="/docs/"]').getAttribute("href"), "/docs/apy#all-weather");
  assert.deepEqual(await modal.locator("td:last-child").allInnerTexts(),
    ["$1,053.20", "$1,053.20", "$1,037.70", "$1,115.10"]);
  await fit("APY methodology");
  await capture("apy-details");
  await escape();
  assert.ok(await button("About APY").evaluate(el => el === document.activeElement));
  assert.equal(await page.getByLabel("Pay up to", { exact: true }).inputValue(), "50");
  for (const width of [320, 375, 1366]) {
    await page.setViewportSize({ width, height: 800 });
    const option = positions.getByRole("radio");
    assert.equal(await option.count(), 4);
    const [first, second, third, last] = await option.evaluateAll(nodes =>
      nodes.map(node => node.getBoundingClientRect().top));
    assert.equal(first, second);
    assert.equal(third, last);
    assert.ok(third > first);
  }
  const budget = page.getByLabel("Pay up to", { exact: true });
  const vaults = page.getByRole("group", { name: "Vaults", exact: true });
  assert.equal(await vaults.locator("[aria-current]").innerText(), "All-Weather");
  await budget.fill("24.50");
  await vaults.getByRole("button", { name: "Omnichain Yield" }).press("Enter");
  await page.getByRole("heading", { name: "Omnichain Yield basket" }).waitFor();
  assert.equal(await vaults.locator("[aria-current]").innerText(), "Omnichain Yield");
  assert.equal(await page.title(), "Vault · Omnichain Yield · Halley");
  assert.equal(await item(".summary .optical-vault").getAttribute("data-vault"), "omnichain-yield");
  assert.match(await item(".summary h1").innerText(), /hyUSD/);
  await checkMarks(".summary .medal img", omniTokens.slice(0, 2));
  await checkMarks(".vault-option img", omniTokens);
  await checkMarks(".position-seal img", ["hyUSD"]);
  assert.deepEqual(await item(".asset .token img").evaluateAll(images => images.map(img => img.getAttribute("src"))),
    ["hSUSDAI", "hSUSDE", "hSYRUPUSDC", "deJAAA"].map(symbol => "/tokens/velorum/" + symbol + ".svg"));
  await fit("Omnichain Yield");
  await vaults.getByRole("button", { name: "Omnichain Yield" }).click();
  await modal.locator(".vault-sheet .optical-vault[data-vault='omnichain-yield']").waitFor();
  assert.equal(await modal.locator(".vault-sheet dd").innerText(), await item(".summary .total").innerText());
  await checkContracts(omnichain);
  await fit("Omnichain Yield details");
  await escape();
  await open("Risk");
  const riskCards = item(".risk-card");
  await riskCards.locator(".rs-go:enabled").nth(3).waitFor();
  assert.equal(await page.title(), "Tranches · Halley");
  assert.equal(await item(".vault-list, .risk-task").count(), 0);
  assert.deepEqual(await riskCards.locator("h2").allInnerTexts(), ["All-Weather", "Omnichain Yield"]);
  assert.deepEqual(await riskCards.locator("h3").allInnerTexts(), ["sUSD", "xBASKET", "syUSD", "xYIELD"]);
  await checkMarks(".risk-row .rs-seal", [...weatherTokens.slice(2), ...omniTokens.slice(2)]);
  assert.deepEqual(await riskCards.locator(".apy-button b").allInnerTexts(), ["3.77%", "11.51%", "4.28%", "11.42%"]);
  assert.deepEqual(await riskCards.evaluateAll(nodes => nodes.map(n => n.querySelector(".optical image").getAttribute("href"))), images);
  await fit("both risk pools");
  await page.setViewportSize({ width: 768, height: 950 });
  await item(".history").hover();
  await item(".mast .tip").filter({ hasText: "Activity" }).waitFor();
  await button("Switch to dark mode").click();
  assert.equal(await theme(), "dark");
  await checkMarks(".risk-row .rs-seal", [...weatherTokens.slice(2), ...omniTokens.slice(2)]);
  await page.mouse.move(0, 0);
  await button("Switch to light mode").click();
  assert.equal(await theme(), "light");
  await page.mouse.move(0, 0);
  for (const width of [320, 390, 600, 701, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    const [a, b] = await riskCards.evaluateAll(cards => cards.map(card => {
      const { left, right } = card.getBoundingClientRect();
      const rows = [...card.querySelectorAll(".risk-cover, h3, .apy-button b, .rs-go, .risk-links")];
      return { left, right, heights: rows.map(el => el.getBoundingClientRect().height), tops: rows.map(el => el.getBoundingClientRect().top) };
    }));
    assert.ok(a.right < b.left && a.heights[0] > 70 && b.heights[0] > 70, "two illustrated pools at " + width);
    assert.ok(a.tops.every((top, i) => Math.abs(top - b.tops[i]) < 1), "aligned positions and APYs at " + width);
  }
  const firstRiskRow = riskCards.first().locator(".risk-row").first();
  await firstRiskRow.hover();
  const [firstTier, secondTier, paired, remaining] = await riskCards.locator(".risk-row")
    .evaluateAll(rows => rows.map(row => getComputedStyle(row).backgroundColor));
  assert.equal(firstTier, paired);
  assert.equal(secondTier, remaining);
  assert.notEqual(firstTier, secondTier, "hover pairs the same tier across vaults");
  await page.mouse.move(0, 0);
  await riskCards.last().locator(".apy-button").last().click();
  assert.deepEqual(await modal.locator(".apy-study tbody th").allInnerTexts(), ["hyUSD", "hYIELD", "syUSD", "xYIELD"]);
  await checkMarks(".apy-study tbody th img", omniTokens);
  assert.equal(await modal.locator('a[href^="/docs/"]').getAttribute("href"), "/docs/apy#omnichain-yield");
  await escape();
  for (const [token, name, apy] of [["sUSD", "All-Weather", "3.77%"], ["syUSD", "Omnichain Yield", "4.28%"],
    ["xBASKET", "All-Weather", "11.51%"], ["xYIELD", "Omnichain Yield", "11.42%"]]) {
    await button("Choose " + token).click();
    await item(".rs-order-head").getByRole("heading", { name: "Mint " + token }).waitFor();
    await checkMarks(".rs-order-head .rs-seal", [token]);
    assert.equal(await vaults.locator("[aria-current]").innerText(), name);
    await item(".risk-task :is(.rs-route, .pause-notice)").first().waitFor();
    if (!await item(".pause-notice").count()) {
      assert.equal(await item(".rs-order-head .apy-button b").innerText(), apy);
      assert.ok(await page.getByLabel("Pay up to", { exact: true }).isVisible());
    }
    if (token === "sUSD") {
      await page.goBack();
      await riskCards.last().waitFor();
      await page.goForward();
      await item(".rs-order-head").getByRole("heading", { name: "Mint sUSD" }).waitFor();
      await page.goBack();
    }
    else if (token === "syUSD") await page.keyboard.press("Escape");
    else await button("Back to positions").click();
    await riskCards.last().waitFor();
    assert.equal(new URL(page.url()).hash, "#tranches");
  }
  await button("Compare $10 in Omnichain Yield").click();
  await item(".rs-reference").waitFor();
  assert.equal(await vaults.locator("[aria-current]").innerText(), "Omnichain Yield");
  assert.deepEqual(await item(".rs-option h2").allInnerTexts(), ["syUSD", "xYIELD"]);
  await checkMarks(".rs-option .rs-seal", omniTokens.slice(2));
  await button("Back to positions").click();
  await button("Pool guide for Omnichain Yield").click();
  await item(".rs-learn").waitFor();
  assert.deepEqual(await item(".optical-callout text").allTextContents(), ["syUSD", "xYIELD"]);
  await fit("Omnichain Yield risk split");
  await open("Simulator");
  await button("Simulate hSYRUPUSDC only").waitFor();
  assert.equal(new URL(page.url()).hash, "#simulator");
  assert.equal(await proofMenu.getAttribute("aria-expanded"), "false");
  await checkMarks(".sim-rows .effect-row .medal img", omniTokens.slice(0, 2));
  await fit("Omnichain Yield simulator");
  await proofMenu.click();
  assert.equal(await proofLinks.locator("[aria-current=page]").getAttribute("data-do"), "Simulator");
  await open("Proofs");
  assert.equal(new URL(page.url()).hash, "#proofs");
  await proofLinks.waitFor({ state: "hidden" });
  await item(".proof-topics").getByRole("button", { name: "Wrap" }).click();
  await checkMarks(".proof-plate image", omniTokens.slice(0, 2));
  await item(".proof-topics").getByRole("button", { name: "Tranches" }).click();
  await item(".proof-answer h2").filter({ hasText: "xYIELD absorbs the first loss" }).waitFor();
  await checkMarks(".proof-plate image", omniTokens.slice(1));
  await open("Overview");
  await enterVault("omnichain-yield").click();
  await item(".summary .total").waitFor();
  await vaults.getByRole("button", { name: "All-Weather" }).click();
  await page.getByRole("heading", { name: "All-Weather basket" }).waitFor();
  assert.equal(await item(".summary .optical-vault").getAttribute("data-vault"), "all-weather");
  assert.equal(await budget.inputValue(), "50", "a vault switch starts a fresh order");
  await button("Request 1,000 USDC").click();
  await modal.getByText(/Connect to review your request for 1,000 USDC/).waitFor();
  await escape();
  await item(".zap-form .primary").click();
  await modal.getByText("Choose a wallet to use on Stellar Testnet.").waitFor();
  await escape();
  await unit("eUSD").press("ArrowRight");
  assert.ok(await unit("weUSD").isChecked());
  await checkMarks(".position-seal img", ["weUSD"]);
  await unit("weUSD").press("ArrowLeft");
  assert.ok(await unit("eUSD").isChecked());
  await item("html").evaluate(el => { el.style.fontSize = "200%"; });
  for (const width of [320, 491, 861, 1366]) {
    await page.setViewportSize({ width, height: 800 });
    const fits = await item(".ticket").evaluate(async ticket => {
      await new Promise(requestAnimationFrame);
      const contents = ticket.querySelectorAll(".option-name, .option-purpose, .number-slot input, .position-explanations p");
      return document.documentElement.scrollWidth <= innerWidth && Array.from(contents).every(el =>
        el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1);
    });
    assert.ok(fits, "fit the USDC amount and position copy at 200% text and " + width + "px");
    const clear = await item(".summary").evaluate(summary => {
      const cover = summary.querySelector(".optical-vault");
      const art = cover.getBoundingClientRect();
      // Only the shaded side of the photograph may sit behind enlarged text.
      if (getComputedStyle(cover).maskImage === "none") return false;
      const labels = summary.querySelectorAll(".total, .apy-button, .rates > span, .token-difference");
      return Array.from(labels).every(el => {
        const box = el.getBoundingClientRect();
        return !box.width || box.right <= art.left + art.width * .73 || box.top >= art.bottom - 1;
      });
    });
    assert.ok(clear, "keep enlarged labels on the shaded part of the vault cover at " + width + "px");
  }
  await item("html").evaluate(el => el.style.removeProperty("font-size"));
  await budget.fill("24.50");
  const buttonTop = () => item(".ticket .primary").evaluate(el => el.getBoundingClientRect().top + scrollY);
  const submitTop = await buttonTop();
  for (const [token, phrase] of [["weUSD", "price"], ["sUSD", "new highs"], ["xBASKET", "outpace the basket"], ["eUSD", "balance"]]) {
    await unit(token).check();
    assert.ok((await lesson.locator("em").innerText()).includes(phrase));
    assert.ok(await lesson.locator(".cover-frame").isVisible());
    assert.equal(await lesson.locator(".cover-frame svg:visible").count(), 0, "skip beams with reduced motion");
    assert.equal(await budget.inputValue(), "24.50");
    assert.equal(await buttonTop(), submitTop);
  }
  await budget.fill("50");
  await unit("Basket tokens").check();
  await item(".ingredient:not(:disabled)").first().waitFor();
  assert.equal(await item(".asset").count(), 4);
  const logos = ["deJAAA", "deJTRSY", "CETES", "XAUM"].map(symbol => "/tokens/velorum/" + symbol + ".svg");
  for (const selector of [".asset", ".ingredient"]) {
    assert.deepEqual(await item(selector + " .token img").evaluateAll(images => images.map(img => img.getAttribute("src"))), logos);
  }
  const overview = page.getByRole("region", { name: "Vault overview" });
  const basket = page.getByRole("region", { name: "All-Weather basket" });
  assert.match(await overview.getByRole("heading").innerText(), /Assets backing eUSD/);
  assert.equal(await overview.locator(".backing-copy").count(), 0);
  assert.equal(await basket.locator(".backing-copy").innerText(),
    "The basket tracks corporate loans, US Treasury bills, Mexican government bills and gold.");
  assert.deepEqual(await page.getByRole("tablist", { name: "Transaction type" }).getByRole("tab").allInnerTexts(),
    ["Mint", "Redeem", "Wrap"]);
  assert.equal(await page.title(), "Vault · All-Weather · Halley");
  const originalRoute = page.url();
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await skip.focus();
  assert.ok((await skip.boundingBox()).y >= 0);
  await skip.press("Enter");
  assert.ok(await item("main").evaluate(el => el === document.activeElement));
  assert.equal(page.url(), originalRoute);
  const art = item(".optical-vault");
  assert.equal(await art.evaluate(el => getComputedStyle(el).animationName), "none");
  assert.equal(await art.evaluate(el => getComputedStyle(el).pointerEvents), "none");
  assert.equal(await art.locator(".optical-piece").count(), 4);
  await art.evaluate(async el => {
    const image = new Image();
    const url = el.querySelector(".optical-piece image")?.getAttribute("href");
    if (!url || !el.clientWidth || !el.clientHeight) throw Error("Missing vault artwork");
    image.src = url;
    await image.decode();
  });
  const box = await art.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await art.getAttribute("data-lit"), null, "skip pointer motion when reduced");
  await page.mouse.move(0, 0);
  // On a landscape phone, tabbing to a partly visible row must reveal its whole outline.
  await page.setViewportSize({ width: 844, height: 390 });
  await item('[data-do="details"]').focus();
  const firstAsset = item('[data-asset="0"]');
  await firstAsset.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().bottom - innerHeight - 7));
  await page.keyboard.press(name === "webkit" ? "Alt+Tab" : "Tab");
  assert.ok(await firstAsset.evaluate(el => el === document.activeElement && el.getBoundingClientRect().bottom <= innerHeight - 5));
  // The focus highlight inserts a span before the asset name on compact screens.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const row of await item("#assets .asset").all()) {
    await row.focus();
    await row.locator(".hover-effect").waitFor({ state: "attached" });
    assert.ok(await row.locator(".asset-name img").isVisible(), "keep the active logo visible");
    assert.ok(await row.locator(".unit-price").isHidden(), "hide only the unit price");
  }
  await page.setViewportSize({ width: 1366, height: 800 });
  await item('[data-asset="1"]').focus();
  assert.equal(await item(".ray[data-lit=true]").count(), 1);
  assert.equal(await item(".ingredient[data-current=true]").count(), 1);
  await fit("vault", true);
  const amount = item(".ticket input[inputmode=decimal]").first();
  // Enlarged text can crop a number vertically even when the row fits horizontally.
  await item("html").evaluate(el => { el.style.fontSize = "200%"; });
  for (const width of [320, 375, 490, 491, 861, 985, 986, 1100, 1101, 1120, 1121, 1180, 1240, 1241, 1280, 1366, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const visible = await amount.evaluate(async el => {
      await new Promise(requestAnimationFrame);
      const right = selector => document.querySelector(selector).getBoundingClientRect().right;
      return el.scrollHeight <= el.clientHeight + 1 && el.clientHeight >= parseFloat(getComputedStyle(el).fontSize) &&
        Math.abs(right(".mast") - right(".wallet")) <= 1;
    });
    assert.ok(visible, "show the complete amount and wallet button at 200% text and " + width + "px");
  }
  await page.setViewportSize({ width: 491, height: 800 });
  await page.evaluate(() => window.scrollTo(0, 0));
  for (const trigger of ["activity", "about"]) {
    await item('[data-do="' + trigger + '"]').hover();
    const tip = item(".tip");
    await tip.waitFor();
    const box = await tip.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 491, "fit the enlarged tooltip");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
    assert.ok(await tip.isVisible(), "allow moving the pointer onto the tooltip");
    await page.keyboard.press("Escape");
    await tip.waitFor({ state: "hidden" });
    await page.mouse.move(0, 0);
  }
  await item("html").evaluate(el => el.style.removeProperty("font-size"));
  await page.setViewportSize({ width: 1366, height: 800 });
  assert.ok(await unit("Basket tokens").isChecked());
  assert.equal(await item(".amount-label .unit").innerText(), "eUSD");
  assert.equal(await item(".conversion").innerText(), "≈\u00a0$50.00");
  const explainShares = button("What are shares?");
  await explainShares.hover();
  await page.getByRole("tooltip").getByText(/share count stays the same/).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("tooltip").waitFor({ state: "hidden" });
  await page.mouse.move(0, 0);
  await button("Mint by shares").focus();
  await page.keyboard.press(name === "webkit" ? "Alt+Tab" : "Tab");
  await page.getByRole("tooltip").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await item(".ticket select").count(), 0);
  const deposits = await item(".ingredient b").allTextContents();
  await button("Mint by shares").click();
  assert.equal(await item(".amount-label .unit").innerText(), "Shares");
  assert.ok(Number(await amount.inputValue()) > 0);
  assert.deepEqual(await item(".ingredient b").allTextContents(), deposits);
  await fit("mint by exact shares");
  await button("Mint by eUSD").click();
  assert.equal(await amount.inputValue(), "50");
  await button("Mint by shares").click();
  await amount.fill("1.2345678901234");
  await button("Mint by eUSD").click();
  assert.notEqual(await amount.inputValue(), "50");
  await button("Mint by shares").click();
  assert.equal(await amount.inputValue(), "1.2345678901234");
  await button("Mint by eUSD").click();
  await amount.fill("1.00000001");
  await item(".field-error").waitFor();
  assert.ok(await amount.evaluate(el => el.getAttribute("aria-describedby").split(" ").some(id =>
    document.getElementById(id)?.matches(".field-error"))));
  await amount.fill("3.5");
  await button("Breakdown").click();
  assert.equal(await modal.locator("tbody tr").count(), 4);
  const deposit = modal.locator(".breakdown tbody td:nth-child(2)").first();
  const short = await deposit.innerText();
  assert.match(short, /^\d+(?:\.\d{1,4})?$/);
  await button("Show exact amounts").click();
  assert.equal(await deposit.innerText(), await deposit.getAttribute("title"));
  await fit("exact basket quantities");
  await button("Show rounded amounts").click();
  assert.equal(await deposit.innerText(), short);
  await escape();
  await unit("USDC").check();
  assert.equal(await tab("Mint").getAttribute("aria-selected"), "true");
  assert.equal(await amount.inputValue(), "50");
  await item(".zap-targets").waitFor();
  await item('.zap-form [data-token="USDC"] img[src="/tokens/velorum/USDC.svg"]').first().waitFor();
  await item(".zap-receive strong").filter({ hasText: /≈ .*eUSD/ }).waitFor();
  await fit("mint with USDC");
  await item(".zap-details summary").click();
  await fit("USDC route and slippage");
  await item(".zap-details summary").click();
  await tab("Mint").press("ArrowRight");
  assert.equal(await tab("Redeem").getAttribute("aria-selected"), "true");
  assert.ok(await unit("USDC").isChecked());
  assert.ok(await unit("eUSD").isChecked());
  assert.equal(await amount.inputValue(), "");
  await amount.fill("7");
  await unit("sUSD").check();
  assert.equal(await amount.inputValue(), "");
  assert.match(await lesson.innerText(), /sUSD shares/);
  await unit("weUSD").check();
  await amount.fill("1");
  await item(".zap-receive strong").filter({ hasText: /≈ .*USDC/ }).waitFor();
  await unit("eUSD").check();
  assert.equal(await amount.inputValue(), "");
  assert.doesNotMatch(await item(".zap-receive strong").innerText(), /≈/);
  await amount.fill("10");
  await item(".zap-receive strong").filter({ hasText: /≈ .*USDC/ }).waitFor();
  await fit("redeem for USDC");
  assert.equal(await positions.locator(".apy-label").count(), 0);
  await tab("Mint").click();
  assert.ok(await unit("USDC").isChecked());
  assert.equal(await amount.inputValue(), "50");
  await unit("Basket tokens").check();
  assert.equal(await amount.inputValue(), "3.5");
  await tab("Redeem").click();
  assert.equal(await amount.inputValue(), "10");
  await unit("Basket tokens").check();
  await button("Redeem by shares").click();
  await amount.fill("123.1234567890123");
  await fit("redeem by exact shares");
  await page.setViewportSize({ width: 320, height: 640 });
  const precise = "123456789123456789.1234567890123";
  await amount.fill(precise);
  await amount.blur();
  assert.equal(await item(".full-amount").textContent(), precise);
  assert.ok(await item(".full-amount").evaluate(el => el.clientWidth >= el.scrollWidth - 1));
  await amount.focus();
  assert.equal(await amount.inputValue(), precise);
  await amount.fill("123.1234567890123");
  await button("Full balance").click();
  assert.ok(!await amount.isEditable());
  assert.equal(await amount.getAttribute("placeholder"), "—");
  await item(".ticket").getByText("Connect your wallet to see your full balance.").waitFor();
  await button("Edit amount").click();
  assert.equal(await amount.inputValue(), "123.1234567890123");
  await amount.blur();
  const compactLabel = item(".number-slot .short-amount").first();
  await compactLabel.waitFor();
  assert.equal(await compactLabel.textContent(), "≈ 123.1235");
  await amount.focus();
  await compactLabel.waitFor({ state: "hidden" });
  assert.equal(await amount.inputValue(), "123.1234567890123");
  await button("Redeem by eUSD").click();
  assert.ok(await amount.isEditable());
  await tab("Redeem").press("End");
  assert.equal(await tab("Wrap").getAttribute("aria-selected"), "true");
  await tab("Wrap").press("Home");
  assert.equal(await amount.inputValue(), "3.5");
  await tab("Wrap").click();
  const wrapQuote = item(".wrap-form .zap-receive strong");
  const rate = item(".wrap-rate summary");
  assert.ok(await unit("Wrap").isChecked());
  assert.match(await lesson.innerText(), /token count stays fixed/);
  await amount.fill("1");
  const wrapped = (await wrapQuote.getAttribute("title")).split(" ")[0];
  assert.match(await wrapQuote.innerText(), /weUSD$/);
  await fit("wrap eUSD");
  await rate.click();
  await item(".wrap-rate").getByText(wrapped + " weUSD", { exact: true }).waitFor();
  await rate.click();
  await button("Wrap by shares").click();
  assert.equal(await amount.inputValue(), wrapped);
  await button("What are shares?").click();
  await page.getByRole("tooltip").getByText(/Wrap by shares/).waitFor();
  await page.keyboard.press("Escape");
  await button("Wrap by eUSD").click();
  assert.equal(await amount.inputValue(), "1");
  const wrapTop = await buttonTop();
  await unit("Wrap").press("ArrowRight");
  assert.ok(await unit("Unwrap").isChecked());
  assert.equal(await buttonTop(), wrapTop);
  assert.equal(await amount.inputValue(), "");
  assert.match(await lesson.innerText(), /balance follows the basket/);
  assert.equal(await wrapQuote.innerText(), "— eUSD");
  await amount.fill("0.0000000000001");
  assert.equal(await wrapQuote.innerText(), "<0.0000001 eUSD");
  await amount.fill("1.23456789012345");
  await item(".wrap-form .field-error").waitFor();
  assert.equal(await wrapQuote.innerText(), "— eUSD");
  await amount.fill("1.2345678901234");
  await rate.click();
  await item(".wrap-rate").getByText("1.2345678901234", { exact: true }).waitFor();
  await fit("unwrap details");
  await rate.click();
  await tab("Redeem").click();
  assert.equal(await item(".amount-label .unit").innerText(), "eUSD");
  await tab("Wrap").click();
  assert.equal(await page.getByLabel("You unwrap", { exact: true }).inputValue(), "1.2345678901234");
  await fit("unwrap");
  await button("Redeem weUSD for USDC").click();
  assert.equal(await tab("Redeem").getAttribute("aria-selected"), "true");
  assert.ok(await unit("USDC").isChecked());
  assert.ok(await unit("weUSD").isChecked());
  assert.equal(await amount.inputValue(), "1.2345678901234");
  await item(".zap-receive strong").filter({ hasText: /≈ .*USDC/ }).waitFor();
  await tab("Wrap").click();
  await unit("Wrap").check();
  await page.getByLabel("You wrap", { exact: true }).waitFor();
  assert.equal(await amount.inputValue(), "1");
  await tab("Mint").click();
  assert.equal(await amount.inputValue(), "3.5");
  await tab("Wrap").click();
  await button("Mint weUSD with USDC").click();
  assert.equal(await tab("Mint").getAttribute("aria-selected"), "true");
  assert.ok(await unit("USDC").isChecked());
  assert.ok(await unit("weUSD").isChecked());
  assert.equal(await budget.inputValue(), "50");
  await item(".zap-receive strong").filter({ hasText: /≈ .*weUSD/ }).waitFor();
  await unit("Basket tokens").check();
  assert.equal(await amount.inputValue(), "3.5");
  const walletTrigger = item('[data-do="wallet"]');
  await walletTrigger.press("Enter");
  await modal.waitFor();
  await fit("wallet");
  await escape();
  assert.ok(await walletTrigger.evaluate(el => el === document.activeElement));
  await open("activity");
  await modal.getByText("No activity in this browser").waitFor();
  await escape();
  await open("about");
  await modal.getByText("How eUSD works").waitFor();
  assert.deepEqual(await modal.locator(".details dd").allInnerTexts(), ["100 eUSD", "105 eUSD", "95 eUSD"]);
  await fit("eUSD balance example");
  await escape();
  await open("details");
  await checkContracts(allWeather);
  await fit("vault details");
  await escape();

  for (let i = 0; i < 4; i++) {
    await item('[data-asset="' + i + '"]').click();
    await modal.waitFor();
    if (i === 3) await fit("asset details");
    const size = await modal.locator(".compass .token").boundingBox();
    assert.ok(Math.abs(size.width - size.height) < 2);
    if (i !== 3) { await escape(); continue; }
    await button("Simulate a price change").click();
    const asset = button("Simulate XAUM only");
    await asset.waitFor();
    assert.equal(await asset.getAttribute("aria-pressed"), "true");
    assert.equal(await item(".simulator select").count(), 0);
    await fit("local simulator", true);
    const projected = item(".sim-outcome b").last();
    const prior = await projected.textContent();
    const slider = page.getByRole("slider");
    await slider.press("ArrowRight");
    assert.notEqual(await projected.textContent(), prior);
    await button("Reset").click();
    assert.equal(await slider.inputValue(), "0");
    assert.equal(await projected.innerText(), "$100.00");
    await button(/Credit dips/).click();
    assert.equal(await slider.inputValue(), "-3");
    assert.equal(await item(".sim-coins [data-affected=true]").count(), 1);
    await page.setViewportSize({ width: 320, height: 640 });
    const creditResult = await projected.innerText();
    assert.equal(await item(".sim-band label").count(), 4);
    assert.equal(await item(".sim-basket").getByRole("button", { name: /^Simulate .* only$/ }).count(), 4);
    for (const symbol of ["deJAAA", "deJTRSY", "CETES", "XAUM"]) {
      const segment = item('.sim-band label[for="sim-' + symbol + '"]');
      // A tiny or zero reserve leg may be reachable only via its token button.
      if (await segment.isVisible()) {
        await segment.click();
        assert.equal(await button("Simulate " + symbol + " only").getAttribute("aria-pressed"), "true");
        assert.equal(await item(".sim-coins [data-affected=true]").count(), 1);
      }
    }
    await button(/Credit dips/).click();
    assert.equal(await projected.innerText(), creditResult);
    await item(".simulator .scale").evaluate(el => el.scrollIntoView({ block: "center" }));
    const compact = item(".mobile-estimate strong span");
    await compact.waitFor();
    assert.equal(await compact.innerText(), await projected.innerText());
    const top = () => slider.evaluate(el => el.getBoundingClientRect().top + window.scrollY);
    const start = await top();
    for (const key of ["Home", "End"]) {
      await slider.press(key);
      assert.equal(await compact.innerText(), await projected.innerText());
      assert.ok(Math.abs(await top() - start) < 4);
    }
    await button("Reset").click();
    assert.ok(Math.abs(await top() - start) < 4);
    await page.setViewportSize({ width: 320, height: 420 });
    await item(".sim-wallet-action").evaluate(el => el.scrollIntoView({ block: "start" }));
    await compact.waitFor({ state: "hidden" });
    await item(".simulator .scale").evaluate(el => el.scrollIntoView({ block: "center" }));
    await compact.waitFor();
    assert.equal(await compact.innerText(), "$100.00");
    await page.setViewportSize({ width: 1366, height: 800 });
    await button("Basket mix and vault details").click();
    await modal.waitFor();
    await escape();
    await button(/T-bills gain/).click();
    assert.equal(await slider.inputValue(), "1");
    assert.equal(await button("Simulate deJTRSY only").getAttribute("aria-pressed"), "true");
    await button("Peso").click();
    assert.equal(await button("Simulate CETES only").getAttribute("aria-pressed"), "true");
    assert.equal(await item(".sim-coins [data-affected=true]").count(), 1);
    const wholeBasket = async () => {
      await button("All").click();
      await slider.press("Home");
      for (let i = 0; i < 30; i++) await slider.press("ArrowRight");
      assert.equal(await slider.inputValue(), "-20");
      assert.equal(await item(".sim-coins [data-affected=true]").count(), 4);
    };
    await wholeBasket();
    assert.equal(await projected.innerText(), "$80.00");
    await button(/Edit example amount/).click();
    const amount = page.getByLabel("Starting value in dollars");
    for (const invalid of ["0", "0.005", "-8", "1e5"]) {
      await amount.fill(invalid);
      assert.ok(await button("Update example").isDisabled());
    }
    await fit("example amount validation");
    await amount.fill("123,45");
    await amount.press("Enter");
    assert.equal(await projected.innerText(), "$98.76");
    await button("Compare four tokens").click();
    const chart = modal.locator(".risk-chart");
    await chart.waitFor();
    assert.equal(await chart.locator(".outcome").count(), 4);
    assert.deepEqual((await chart.locator(".outcome b").allInnerTexts()).slice(0, 2), ["$98.76", "$98.76"]);
    await modal.getByRole("slider").press("End");
    // Each asset truncates to seven decimals before the reserve is revalued.
    assert.match(await chart.locator(".outcome b").first().innerText(), /^\$185\.1[78]$/);
    await fit("compare four token values");
    await button("Back to preview").click();
    assert.equal(await slider.inputValue(), "50");
    await wholeBasket();
    await button("See all prices").click();
    assert.equal(await modal.locator("tbody tr").count(), 4);
    await modal.getByText("Exact amounts").click();
    await fit("all four price changes");
    await button("Simulate just XAUM").click();
    assert.equal(await button("Simulate XAUM only").getAttribute("aria-pressed"), "true");
    const personalDraft = await projected.textContent();
    await button("Shared Testnet").click();
    await item(".sync-preview p").filter({ hasText: /would/ }).waitFor();
    assert.equal(new URL(page.url()).hash, "#simulator/shared");
    await page.getByText("How prices are checked").click();
    assert.equal(await item(".oracle-rules dt").count(), 4);
    await fit("shared simulator", true);
    assert.ok(await item(".sync-preview").evaluate(el => {
      const middle = node => {
        const rect = node.getBoundingClientRect();
        return rect.top + rect.height / 2;
      };
      return Math.abs(middle(el.querySelector(".status")) - middle(el.querySelector("p"))) <= 1;
    }), "center the price status next to the shared preview");
    await button("Edit shared prices").click();
    await button(/Gold.*XAUM/).click();
    await button("Decrease").click();
    const percent = page.getByLabel("Shock size in percent");
    const bps = page.getByLabel("Shock size in basis points");
    assert.equal(await percent.inputValue(), "5");
    await unit("bps").check();
    assert.equal(await bps.inputValue(), "500");
    await bps.fill("1225");
    await unit("%").check();
    assert.equal(await percent.inputValue(), "12.25");
    await percent.fill("99.01");
    await item(".sim-editor .field-error").waitFor();
    await fit("shared price editor");
    await percent.press("Escape");
    await item(".shared-sim .ticket button:focus").filter({ hasText: "Edit shared prices" }).waitFor();
    await button("Local preview").click();
    await projected.waitFor();
    assert.equal(await projected.textContent(), personalDraft);
    assert.equal(await slider.inputValue(), "-20");
    assert.equal(await button("Simulate XAUM only").getAttribute("aria-pressed"), "true");
    await page.evaluate(() => window.history.back());
    await item(".shared-info").waitFor();
    await page.evaluate(() => window.history.forward());
    await projected.waitFor();
    assert.equal(await projected.textContent(), personalDraft);
    await button(/Edit example amount/).click();
    await amount.fill("0.01");
    await button("Update example").click();
    await wholeBasket();
    assert.equal(await projected.innerText(), "<$0.01");
    await button(/Edit example amount/).click();
    await amount.fill("9999999999999.99");
    await button("Update example").click();
    await slider.press("End");
    await fit("large example");
    await button("Compare four tokens").click();
    await chart.waitFor();
    await fit("large token comparison");
    await escape();
    await open("Overview");
    await enterVault("all-weather").click();
    await item(".asset").first().waitFor();
  }

  await open("Portfolio");
  await item(".pf-welcome").waitFor();
  assert.deepEqual(await item(".pf-welcome.optical-cover > .optical-vault").evaluateAll(nodes => nodes.map(node => node.dataset.vault)),
    ["all-weather", "omnichain-yield"]);
  assert.equal(await item("main > .vault-list").count(), 0);
  assert.deepEqual(await item(".pf-explore .apy-button b").allInnerTexts(), ["5.32%", "5.71%"]);
  await fit("disconnected portfolio");
  await item(".pf-message .apy-button").first().click();
  await modal.locator(".apy-study").waitFor();
  await escape();
  await button("Explore Omnichain Yield").click();
  await modal.getByRole("heading", { name: "Omnichain Yield basket" }).waitFor();
  await escape();
  await button("Explore All-Weather").click();
  await modal.getByRole("heading", { name: "All-Weather basket" }).waitFor();
  assert.equal(await item(".pf-choices b").count(), 4);
  assert.deepEqual(await item(".pf-choices strong").allInnerTexts(), ["55%", "25%", "12%", "8%"]);
  await fit("explore the vault");
  await button("Get basket tokens").click();
  await page.waitForFunction(() => document.activeElement?.matches(".pf-editor h2"));
  const packs = page.getByLabel("Basket packs");
  await packs.fill("0");
  await item(".field-error").waitFor();
  assert.equal(await item(".breakdown tbody tr").count(), 4);
  assert.equal(await item(".breakdown tfoot td").innerText(), "—");
  assert.ok(await packs.evaluate(el => document.getElementById(el.getAttribute("aria-describedby"))?.matches(".field-error")));
  await button("Add pack").press("Enter");
  assert.equal(await packs.inputValue(), "1");
  await packs.fill("1001");
  await button("Remove pack").press("Enter");
  assert.equal(await packs.inputValue(), "1000");
  await packs.fill("1000");
  assert.ok(await button("Add pack").isDisabled());
  await fit("portfolio starter packs");
  // A receipt can appear with the pointer on the new action's bottom pixel.
  // A moving hover target oscillates indefinitely when motion is reduced.
  await page.setViewportSize({ width: 390, height: 884 });
  for (const selector of [".pf-editor .primary", "header .wallet"]) {
    const action = item(selector);
    await action.scrollIntoViewIfNeeded();
    const box = await action.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height - 0.5);
    const edges = await action.evaluate(async button => {
      const bottoms = [];
      for (let i = 0; i < 8; i++) {
        await new Promise(requestAnimationFrame);
        bottoms.push(button.getBoundingClientRect().bottom);
      }
      return bottoms;
    });
    assert.equal(new Set(edges).size, 1, selector + " must stay under the pointer");
    await action.click();
    await modal.waitFor();
    await escape();
  }
  await page.mouse.move(1, 1);
  await page.setViewportSize({ width: 1366, height: 800 });
  await button("Back to portfolio").click();
  await button("Explore All-Weather").click();
  await button("How the tokens connect").click();
  await modal.getByText("Bigger price swings").waitFor();
  await checkMarks(".token-map :is(.medal, .tranche-coin) img", weatherTokens);
  await fit("token map");
  await modal.getByRole("button", { name: "Compare risks" }).click();
  await button("Pool guide for All-Weather").click();
  await item(".rs-learn").waitFor();
  await page.waitForFunction(() => document.title.startsWith("Tranches · "));
  assert.equal(await item('nav [aria-current="page"]').innerText(), "Tranches");
  assert.deepEqual(await item("nav button:visible").allInnerTexts(), ["Vaults", "Tranches", "Portfolio", "Proofs"]);
  assert.equal(await item(".risk .ticket, .risk .risk-chart, .risk .result-track").count(), 0);
  assert.equal(await item(".rs-description").count(), 2);
  assert.equal(await item('.rs-source image[href="/halley.svg"]').count(), 1);
  assert.deepEqual(await item(".rs-source .token").evaluateAll(tokens => tokens.map(t => t.dataset.token)), ["deJAAA", "deJTRSY", "CETES", "XAUM"]);
  await item(".rs-option .rs-seal").evaluateAll(images => Promise.all(images.map(image => image.decode())));
  await fit("risk split");
  assert.deepEqual(await item(".rs-option .apy-button b").allInnerTexts(), ["3.77%", "11.51%"]);
  await capture("apy-risk");
  await page.setViewportSize({ width: 320, height: 760 });
  await capture("apy-risk-mobile");
  await item(".rs-option .apy-button").last().click();
  await modal.locator(".apy-study").waitFor();
  await escape();
  const frozen = await item(".risk-notice").isVisible();
  if (frozen) {
    await item(".risk-notice").click();
    await item(".shared-info .sync-preview .status").waitFor();
    assert.equal(new URL(page.url()).hash, "#simulator/shared");
    await open("Risk");
    await button("Pool guide for All-Weather").click();
    await item(".rs-learn").waitFor();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Choose sUSD").click();
  await item(".rs-order-head").getByRole("heading", { name: "Mint sUSD" }).waitFor();
  assert.equal(await item(".risk-main").isVisible(), false);
  if (frozen) await item(".pause-notice").getByText("Minting paused").waitFor();
  else if (await budget.isVisible()) {
    await budget.fill("100");
    await item(".rs-personal").waitFor();
    await item(".zap-receive strong").filter({ hasText: /≈ .* sUSD$/ }).waitFor();
    await item(".rs-change").last().filter({ hasText: /^\+/ }).waitFor();
    await button("Basket falls 10%").click();
    await button("Switch to xBASKET").click();
    assert.equal(await budget.inputValue(), "100");
    await item(".rs-personal").waitFor();
    assert.equal(await button("Basket falls 10%").getAttribute("aria-pressed"), "true");
    await item(".rs-math summary").click();
    await fit("personalized position comparison");
    await button("Mint with weUSD").click();
    assert.equal(await page.getByLabel("You deposit").inputValue(), "");
    await button("Mint with USDC").click();
  }
  await button("Back to positions").click();
  await button("Choose xBASKET").click();
  await item(".rs-order-head").getByRole("heading", { name: "Mint xBASKET" }).waitFor();
  await button("Change").click();
  assert.equal(await item(".rs-picker button:last-child").getAttribute("aria-pressed"), "true");
  await fit("position picker");
  await page.keyboard.press("Escape");
  await item(".change-position:focus").waitFor();
  assert.equal(await item(".rs-picker").count(), 0);
  await button("Change").click();
  await item(".rs-picker button:first-child").click();
  await item(".rs-order-head").getByRole("heading", { name: "Mint sUSD" }).waitFor();
  await button("Back to positions").click();
  await button("Compare $10 in each").click();
  const exampleValue = token => item('.rs-option[data-symbol="' + token + '"] .rs-result').innerText();
  assert.equal(await button("Basket grows 10%").getAttribute("aria-pressed"), "true");
  assert.equal(await item(".rs-reference b").innerText(), "$11.00");
  assert.equal(await item(".risk-chart, .result-track").count(), 0);
  await button("Basket falls 10%").click();
  assert.equal(await item(".rs-reference b").innerText(), "$9.00");
  await fit("optional $10 comparison");
  await item(".rs-custom summary").click();
  await page.getByRole("slider").press("Home");
  assert.equal(await exampleValue("sUSD"), "$0.00");
  assert.equal(await exampleValue("xBASKET"), "$0.00");
  assert.equal(await item(".rs-reference b").innerText(), "$0.00");
  await fit("custom basket change");
  await item(".rs-custom summary").click();
  await button("Back to positions").click();
  await button("How the pool works").click();
  assert.equal(await item(".rs-assets .token").count(), 4);
  await fit("basket walkthrough");
  await button("Sharing gains").click();
  await item(".rs-explanation").filter({ hasText: /65%/ }).waitFor();
  await fit("settled gains");
  await button("Covering losses").click();
  await item(".rs-explanation").filter({ hasText: /first/ }).waitFor();
  await button("Back to positions").click();
  await button("Pool details").click();
  await modal.getByText("Next settlement", { exact: true }).waitFor();
  await button("What does coverage mean?").click();
  await button("How does settlement work?").click();
  await modal.getByText("Settlement details").click();
  assert.equal(await modal.getByRole("link").count(), 2);
  await fit("tranche details");
  await escape();

  const proofZoom = async () => {
    const previous = page.viewportSize();
    await item("html").evaluate(el => { el.style.fontSize = "200%"; });
    for (const width of [320, 375, 861, 1121, 1366]) {
      await page.setViewportSize({ width, height: 800 });
      const overflow = await page.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        const elements = document.querySelectorAll("html, dialog[open], .proof-guide, .proof-library, .proof-topics, .proof-reference, .proof-source pre");
        return Array.from(elements).filter(el => el.scrollWidth > el.clientWidth + 1)
          .map(el => el.className || el.tagName);
      });
      assert.deepEqual(overflow, [], "proof content must fit at 200% text and " + width + "px");
    }
    await item("html").evaluate(el => { el.style.fontSize = ""; });
    await page.setViewportSize(previous);
  };
  await open("Proofs");
  await item(".proof-answer").waitFor();
  assert.equal(await item("nav [aria-current]").innerText(), "Proofs");
  assert.equal(await item("main h1").innerText(), "Proofs");
  await fit("proof guide");
  await capture("proofs-desktop");
  await proofZoom();
  const reference = button("redemption_is_always_open");
  await reference.press("Enter");
  const code = modal.locator("pre code");
  await code.waitFor();
  assert.match(await code.textContent(), /^theorem redemption_is_always_open /);
  assert.ok((await modal.getByRole("link").getAttribute("href")).includes("/blob/" + report.revision + "/proofs/"));
  assert.match(await modal.getByRole("link").getAttribute("href"), /\.lean#L\d+-L\d+$/);
  await modal.getByRole("button", { name: "Copy code" }).waitFor();
  await fit("Lean source");
  // Keep the system clipboard intact when testing both clipboard outcomes.
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: { writeText: async text => { window.copied = text; } },
  }));
  await button("Copy code").click();
  await button("Copied").waitFor();
  assert.equal(await page.evaluate(() => window.copied), await code.textContent());
  await escape();
  assert.equal(await reference.evaluate(node => document.activeElement === node), true);
  await button("How we check").click();
  await modal.locator(".proof-reproduce summary").click();
  assert.equal(await modal.locator("pre").innerText(), "cd proofs && ./check.sh");
  await fit("verification scope");
  await escape();
  const topic = name => item(".proof-topics").getByRole("button", { name, exact: true });
  for (const name of ["Wrap", "Prices", "Tranches"]) {
    await topic(name).click();
    assert.equal(await topic(name).getAttribute("aria-pressed"), "true");
    assert.equal(await item(".proof-question[aria-pressed=true]").count(), 1);
  }
  await button("What does 115% coverage mean?").click();
  await checkMarks(".proof-plate image", weatherTokens.slice(1));
  assert.equal(await item(".proof-reference").count(), 3);
  await fit("coverage proofs");
  await capture("proofs-risk");
  await page.setViewportSize({ width: 375, height: 812 });
  const payout = button("When can I redeem sUSD?");
  await payout.click();
  assert.equal(await payout.getAttribute("aria-expanded"), "true");
  await capture("proofs-mobile");
  await item(".proof-reference").last().click();
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("Denied")); });
  await button("Copy code").click();
  await modal.getByRole("alert").waitFor();
  await capture("proofs-mobile-code");
  await proofZoom();
  await escape();
  await payout.click();
  assert.equal(await payout.getAttribute("aria-expanded"), "false");
  assert.equal(await item(".proof-answer").count(), 0);
  await payout.click();
  await item(".proof-links a").first().click();
  const search = page.getByRole("searchbox", { name: "Search by theorem or file" });
  await item(".proof-count").waitFor();
  assert.equal(new URL(page.url()).hash, "#proofs/library");
  assert.equal(await item(".proof-reference").count(), report.theorems);
  assert.equal(await item(".proof-file[open]").count(), 0);
  await item(".proof-file summary").first().click();
  await item(".proof-reference").first().click();
  await code.waitFor();
  await escape();
  await search.fill("losses  hit.xbasket_first");
  assert.equal(await item(".proof-reference").count(), 1);
  await button("Elastic.Tranche.losses_hit_xbasket_first").click();
  await code.waitFor();
  await escape();
  await search.fill("no-such-theorem");
  await page.getByText(/No matches/).waitFor();
  await button("Clear search").click();
  assert.equal(await search.inputValue(), "");
  assert.equal(await search.evaluate(node => document.activeElement === node), true);
  await search.fill("backing");
  await fit("theorem library");
  await capture("proofs-search");
  await proofZoom();
  await page.getByRole("link", { name: "Back to proofs" }).click();
  await item(".proof-guide").waitFor();
  assert.equal(await topic("Tranches").getAttribute("aria-pressed"), "true");
  await page.evaluate(() => { delete navigator.clipboard; });
  await item(".proof-evidence a").click();
  await search.waitFor();
  await page.reload();
  await item(".proof-count").waitFor();
  assert.equal(await page.title(), "Theorem library · All-Weather · Halley");
  assert.equal(await item(".proof-reference").count(), report.theorems);

  // A deep link must never paint the other vault's balance before hydration.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const first = document.querySelector(".vault-list [aria-current]");
      if (!first) return;
      window.firstVault = first.textContent;
      observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await page.goto(new URL("?vault=omnichain-yield", base).href);
  await item(".summary h1").filter({ hasText: "hyUSD" }).waitFor();
  assert.equal(await page.evaluate(() => window.firstVault), "Omnichain Yield");
  assert.ok(calls.length && calls.every(m => m === "simulateTransaction"));
  assert.deepEqual(errors, []);
  console.log(name, "browser checks passed with read-only RPC calls");
} finally {
  await browser.close();
}

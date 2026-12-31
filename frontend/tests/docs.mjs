// Exercise the published guide URLs against a running frontend. No wallet or RPC is required.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chromium, firefox, webkit } from "playwright";
import weather from "../lib/testnet.json" with { type: "json" };
import omni from "../lib/omnichain-yield.json" with { type: "json" };
import deployment from "../../deployments/omnichain-tranched-testnet.json" with { type: "json" };

const base = process.env.APP_URL || "http://127.0.0.1:3000";
const name = process.argv[2] || "chromium";
const axe = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const browser = await { chromium, firefox, webkit }[name].launch({ executablePath: process.env.BROWSER_PATH });
try {
  const page = await browser.newPage({ reducedMotion: "reduce", colorScheme: "dark" });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  page.on("request", request => {
    if (request.url().startsWith(weather.rpcUrl)) errors.push("Unexpected RPC request from docs");
  });
  const item = selector => page.locator(selector);
  const button = name => page.getByRole("button", { name, exact: true });
  const hrefs = selector => item(selector).evaluateAll(links => links.map(link => link.getAttribute("href")));
  const size = width => page.setViewportSize({ width, height: 820 });
  const visit = async path => {
    const response = await page.goto(base + path);
    assert.ok([200, 304].includes(response.status()), path + " returned " + response.status());
    await item(".docs-article h1").waitFor();
    await page.evaluate(() => document.fonts.ready);
  };
  const audit = async label => {
    const violations = await page.evaluate(async () => {
      const result = await window.axe.run(document);
      return result.violations.map(v => [v.id, v.nodes.map(n => n.target)]);
    });
    assert.deepEqual(violations, [], label + " accessibility");
  };

  await visit("/docs");
  assert.equal(await item("html").getAttribute("data-theme"), "light");
  const pages = await hrefs(".docs-left nav a");
  assert.ok(pages.includes("/docs/quickstart") && pages.includes("/docs/apy"));
  const sitemap = await (await page.request.get(base + "/sitemap.xml")).text();
  const sections = new Map();
  const references = new Set();
  for (const path of pages) {
    await visit(path);
    assert.equal(await item("h1").count(), 1);
    assert.equal(await item(".docs-left [aria-current=page]").getAttribute("href"), path);
    assert.equal(await item("link[rel=canonical]").getAttribute("href"), "https://halley.finance" + path);
    assert.ok(sitemap.includes("<loc>https://halley.finance" + path + "</loc>"), path);
    const ids = await item("main[id], main [id]").evaluateAll(nodes => nodes.map(n => n.id));
    assert.equal(new Set(ids).size, ids.length, "Unique section anchors on " + path);
    sections.set(path, new Set(ids));
    for (const href of await hrefs(".docs-site a[href]")) {
      const url = new URL(href, page.url());
      if (url.pathname.startsWith("/docs")) references.add(url.pathname + url.hash);
    }
    if (path === "/docs/contracts") {
      const expected = [weather, omni].flatMap(({ contracts: c, riskSplit, zapper }) =>
        [c.elasticVault, c.weUsd, riskSplit.trancheVault, riskSplit.xBasket, c.crossChainRateOracle,
          c.basketFaucet, c.stressOracle, zapper.contract, zapper.usdc, ...Object.values(c.tokens)].filter(Boolean));
      assert.deepEqual((await hrefs(".docs-addresses a")).sort(),
        expected.map(id => "https://stellar.expert/explorer/testnet/contract/" + id).sort());
    }
    if (path === "/docs/omnichain") {
      const event = deployment.smokeTests.crossChainTrancheEpoch;
      assert.deepEqual(await hrefs("#recorded-update ~ ol a"), [
        "https://testnet.layerzeroscan.com/tx/" + event.evmPushTxHash,
        ...[event.stellarOracleReceiveTxHash, event.syncRebaseTxHash, event.syncEpochTxHash]
          .map(id => "https://stellar.expert/explorer/testnet/tx/" + id),
      ]);
      assert.deepEqual(await item("#recorded-update ~ table td").allTextContents(),
        [event.hYieldRateBefore7, event.hYieldRateAfter7, event.syUsdBefore7, event.syUsdAfter7,
          event.xYieldPriceBefore7, event.xYieldPriceAfter7].map(value => "$" + (Number(value) / 1e7).toFixed(3)));
    }
    await page.addScriptTag({ path: axe });
    for (const width of [320, 375, 768, 861, 1024, 1131, 1440]) {
      await size(width);
      const overflow = await page.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        const errors = [];
        if (document.documentElement.scrollWidth > innerWidth) errors.push("page");
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        if (box(".docs-brand").right > box(".docs-search").left + 1) errors.push("header");
        for (const node of document.querySelectorAll("main table, main td, main th, .docs-roles a, .docs-sides, .docs-addresses a")) {
          if (node.scrollWidth > node.clientWidth + 1 || node.getBoundingClientRect().right > innerWidth + 1) {
            errors.push(node.textContent.slice(0, 40));
          }
        }
        return errors;
      });
      assert.deepEqual(overflow, [], path + " at " + width + "px");
      if (width === 320 || width === 1440) await audit(path + " at " + width + "px");
    }
  }
  for (const href of references) {
    const [path, id] = href.split("#");
    assert.ok(sections.has(path) && (!id || sections.get(path).has(id)), "Broken link " + href);
  }
  console.log(name, pages.length, "pages,", references.size, "internal destinations, layout and axe passed");

  await visit("/docs");
  for (const id of ["example", "try", "article"]) {
    await item('.docs-outline [href="#' + id + '"]').click();
    await item('.docs-outline [href="#' + id + '"][aria-current=location]').waitFor();
  }
  const tokens = [["eUSD", "weUSD", "sUSD", "xBASKET"], ["hyUSD", "hYIELD", "syUSD", "xYIELD"]];
  const destinations = ["/docs/tokens#reserve", "/docs/tokens#wrapped", "/docs/tranches#senior", "/docs/tranches#junior"];
  for (const [i, symbols] of tokens.entries()) {
    await item(".docs-map-tabs button").nth(i).click();
    assert.deepEqual(await item(".docs-roles b").allTextContents(), symbols);
    assert.deepEqual(await hrefs(".docs-roles a"), destinations);
    const src = await item(".docs-roles img").evaluateAll(async images => {
      await Promise.all(images.map(image => image.decode()));
      return images.map(image => image.getAttribute("src"));
    });
    assert.deepEqual(src, symbols.map(symbol => "/tokens/velorum/" + symbol + ".svg"));
  }
  await button("Switch to dark mode").click();
  await page.addScriptTag({ path: axe });
  await page.keyboard.press("/");
  const input = page.getByRole("combobox");
  await input.fill("zzzzzzzzz");
  await item(".docs-find-label").filter({ hasText: "No matches" }).waitFor();
  await page.keyboard.press("Escape");
  await item(".docs-find").waitFor({ state: "hidden" });
  await page.keyboard.press("Control+k");
  for (const [query, href] of [
    ["Where does yield come from?", "/docs/vaults#yield"],
    ["Why is my balance changing?", "/docs/tokens#reserve"],
    ["Why is my order blocked?", "/docs/troubleshooting#blocked"],
    ["What is xYIELD?", "/docs/tranches#junior"],
  ]) {
    await input.fill(query);
    assert.equal(await item("#hit-0").getAttribute("href"), href, query);
  }
  for (const symbols of tokens) {
    for (const [i, symbol] of symbols.entries()) {
      await input.fill(symbol.toLowerCase());
      assert.equal(await item("#hit-0").getAttribute("href"), destinations[i], symbol);
    }
  }
  await audit("Search in dark mode");
  await page.keyboard.press("ArrowDown");
  assert.equal(await input.getAttribute("aria-activedescendant"), "hit-1");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await page.waitForURL(base + "/docs/tranches#junior");
  await item(".docs-outline [href='#junior'][aria-current=location]").waitFor();
  assert.equal(await item("html").getAttribute("data-theme"), "dark");

  const values = () => item(".docs-sides strong").allTextContents();
  const move = item("#basket-change");
  assert.deepEqual(await values(), ["$100.00", "$12.50", "$100.00", "$12.50"]);
  await move.fill("-20");
  assert.deepEqual(await values(), ["$100.00", "$0.00", "$100.00", "$0.00"]);
  await move.fill("-25");
  assert.deepEqual(await values(), ["$93.75", "$0.00", "$93.75", "$0.00"]);
  await move.fill("10");
  assert.deepEqual(await values(), ["$106.50", "$31.00", "$107.50", "$30.00"]);
  assert.deepEqual(await item(".docs-pool-title span").allTextContents(), ["129.1% coverage", "127.9% coverage"]);
  await button("Reset").click();
  assert.deepEqual(await values(), ["$100.00", "$25.00", "$100.00", "$25.00"]);

  await size(375);
  await page.addScriptTag({ path: axe });
  await button("Open documentation menu").click();
  await audit("Mobile contents");
  await item('.docs-menu a[href="/docs/prices"]').click();
  await item(".docs-menu").waitFor({ state: "hidden" });
  await page.waitForURL(base + "/docs/prices");
  await item(".docs-outline-small summary").click();
  await item('.docs-outline-small a[href="#hold"]').click();
  await page.waitForURL(base + "/docs/prices#hold");
  assert.equal(await item(".docs-outline-small").getAttribute("open"), null);
  const heading = await item("h2#hold").boundingBox();
  assert.ok(heading.y >= (await item(".docs-head").boundingBox()).height && heading.y < 200, "Heading clears mobile header");
  assert.equal(await page.getByRole("link", { name: "Open app" }).getAttribute("href"), "/");
  assert.deepEqual(errors, []);
  console.log(name, "vault artwork, token search, deep links, themes, settlement and mobile navigation passed");
} finally {
  await browser.close();
}

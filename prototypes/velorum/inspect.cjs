const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
(async () => {
  const b = await chromium.launch();
  try {
    fs.mkdirSync('qa', { recursive: true });
    const p = await b.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
    p.setDefaultTimeout(12000);
    const exceptions = [];
    p.on('pageerror', (e) => exceptions.push(String(e)));
    const open = async (id) =>
      p
        .locator('[data-do="' + id + '"]:visible')
        .first()
        .click();
    const close = async () => {
      await p.keyboard.press('Escape');
      await p.locator('[role=dialog]').waitFor({ state: 'hidden' });
    };
    const capture = async (file, selector) => {
      await p.waitForTimeout(550);
      const path = 'qa/' + file + '.png';
      if (selector) await p.locator(selector).screenshot({ path });
      else await p.screenshot({ path });
    };
    await p.goto('file://' + __dirname + '/Velorum.html');
    await p.waitForSelector('.dust');
    await p.evaluate(() => document.fonts.ready);
    const diagnostics = await p.evaluate(async () => {
      const fs = [];
      let start = performance.now();
      while (performance.now() - start < 1800) fs.push(await new Promise(requestAnimationFrame));
      return [fs.length, Math.round(fs.at(-1) - fs[0]), document.getAnimations().length];
    });
    console.log('Headless frame sample', diagnostics);
    await capture('vault');
    await p.locator('[data-asset="1"]').hover();
    await capture('focus');
    assert.equal(await p.locator('.ray[data-lit=true]').count(), 1);
    await p.mouse.move(5, 10);
    await open('activity');
    await capture('empty', '.sheet');
    await close();
    await open('wallet');
    await capture('wallet', '.sheet');
    await close();
    await p.setViewportSize({ width: 390, height: 844 });
    await open('activity');
    await capture('portrait-empty', '.sheet');
    await close();
    await open('wallet');
    await capture('portrait-wallet', '.sheet');
    await close();
    await p.setViewportSize({ width: 320, height: 640 });
    await open('wallet');
    await capture('small-wallet', '.sheet');
    await close();
    await open('Simulator');
    await capture('small-sim', '.ticket');
    await p.setViewportSize({ width: 1440, height: 900 });
    await open('Trade');
    await open('review');
    await open('confirm');
    await p.waitForSelector('.receipt');
    await capture('result', '.ticket');
    await open('Risk');
    await capture('risk', '.ticket');
    assert.deepEqual(exceptions, []);
    console.log('Diagnostics passed');
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

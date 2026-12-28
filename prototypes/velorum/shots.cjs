const { chromium } = require('playwright');
const fs = require('node:fs');
(async () => {
  const browser = await chromium.launch();
  try {
    fs.mkdirSync('qa', { recursive: true });
    const p = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    });
    p.on('pageerror', (e) => console.error(e));
    p.on('console', (m) => {
      if (m.type() === 'error') console.error(m.text());
    });
    p.setDefaultTimeout(5000);
    await p.goto('file://' + __dirname + '/Velorum.html');
    await p.waitForSelector('.assembly');
    await p.evaluate(() => document.fonts.ready);
    for (let shape of process.argv.slice(2)) {
      let [w, h] = shape.split('x').map(Number);
      await p.setViewportSize({ width: w, height: h });
      await p.evaluate(() => window.scrollTo(0, 0));
      await p.waitForTimeout(160);
      console.log(
        w,
        await p.evaluate(() => [
          document.documentElement.scrollWidth,
          document.documentElement.scrollHeight,
          ...['.primary', '.reserves', '.summary', '.ticket'].map((selector) =>
            Math.ceil(document.querySelector(selector).getBoundingClientRect().bottom),
          ),
        ]),
      );
      await p.screenshot({ path: 'qa/' + w + '.png', fullPage: true });
    }
  } finally {
    await browser.close();
  }
})();

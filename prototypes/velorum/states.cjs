const { chromium } = require('playwright');
const fs = require('node:fs');
(async () => {
  const b = await chromium.launch();
  try {
    const p = await b.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'no-preference' });
    p.on('pageerror', (e) => console.error(e));
    p.setDefaultTimeout(15000);
    fs.mkdirSync('qa', { recursive: true });
    await p.goto('file://' + __dirname + '/Velorum.html');
    const issues = [];
    for (let w of process.argv.slice(2).map(Number)) {
      await p.setViewportSize({ width: w, height: w < 860 ? 844 : 800 });
      await p.reload();
      const click = (id, root = '') =>
        p
          .locator(root + '[data-do="' + id + '"]:visible')
          .first()
          .click();
      const close = async () => {
        await click('close', '[role=dialog] ');
        await p.locator('[role=dialog]').waitFor({ state: 'hidden' });
      };
      async function take(name, selector = '.ticket', delay = 420) {
        await p.waitForTimeout(delay);
        const invalid = await p.evaluate(() => {
          const exceeding = [
            ...document.querySelectorAll(
              '.pair,.allocation,.asset-name,.denom,.line:not(.sheet-heading),.input input,.columns,.sheet,.capacity,.amount-block,.modes button,.entry',
            ),
          ]
            .filter((el) => el.scrollWidth > el.clientWidth + 3)
            .map((el) => el.className + ' by ' + (el.scrollWidth - el.clientWidth));
          // Shadows and clipped artwork extend beyond their boxes. Check the actual values.
          for (const el of document.querySelectorAll(
            '.ingredient b,.portfolio b,.total,.asset-name,.sheet-heading h2,.delta,.quote-total b',
          )) {
            const box = el.getBoundingClientRect();
            if (box.left < -1 || box.right > innerWidth + 1) exceeding.push(el.className || el.innerText);
          }
          if (document.documentElement.scrollWidth > innerWidth) exceeding.push('document');
          return exceeding;
        });
        if (invalid.length) issues.push([w, name, invalid]);
        const path = 'qa/' + w + '-' + name + '.png';
        if (selector) await p.locator(selector).screenshot({ path });
        else await p.screenshot({ path, fullPage: true });
      }
      await p.waitForSelector('.trade');
      await p.evaluate(() => document.fonts.ready);
      await take('home', '', 800);
      await click('about');
      await take('about', '.sheet');
      await close();
      await click('wallet');
      await take('wallet', '.sheet');
      await close();
      await click('details');
      await take('details', '.sheet');
      await close();
      await click('activity');
      await take('empty', '.sheet');
      await close();
      await p.locator('[data-asset="2"]').click();
      await take('asset', '.sheet', 850);
      await click('assetShock');
      await take('single');
      await click('Trade');
      await click('quote');
      await take('quote', '.sheet');
      await close();
      await click('max');
      await take('max');
      await p.fill('#quantity', '3200');
      await take('error');
      await p.fill('#quantity', '100');
      await click('review');
      await take('review');
      await click('confirm');
      await p.locator('.receipt').waitFor({ state: 'visible' });
      await take('receipt', '.ticket', 820);
      await click('activity');
      await take('activity', '.sheet');
      await click('log0');
      await take('event', '.sheet');
      await close();
      await click('Simulator');
      await take('rebase');
      await click('rebase');
      await p.waitForSelector('.receipt');
      await click('Risk');
      await take('risk');
      await click('Trade');
      await click('Wrap');
      await take('wrap');
      await click('reverse');
      await take('unwrap');
      await click('review');
      await take('reviewUnwrap');
      await click('edit');
      await click('Redeem');
      await take('redeem');
      await click('reset');
      await take('reset', '.sheet');
      await close();
      console.log(
        w,
        issues.filter((s) => s[0] === w),
      );
    }
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

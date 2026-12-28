const { chromium, webkit, firefox } = require('playwright'),
  assert = require('node:assert/strict');
(async () => {
  const engine = { firefox, webkit }[process.argv[2]] || chromium;
  const b = await engine.launch(
    process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {},
  );
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    const errors = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    const requests = [];
    p.on('request', (r) => {
      if (!r.url().startsWith('file:') && !r.url().startsWith('data:')) requests.push(r.url());
    });
    p.setDefaultTimeout(15000);
    await p.context().setOffline(true);
    await p.goto('file://' + __dirname + '/Velorum.html');
    const click = async (a) =>
      p
        .locator('[data-do="' + a + '"]:visible')
        .first()
        .click();
    const text = (s) => p.locator(s).first().innerText();
    const expect = async (s, t) =>
      assert.ok((await text(s)).includes(t), s + ' missing ' + t + ' in ' + (await text(s)));
    const total = async (n) => assert.equal((await p.locator('.total').textContent()).trim(), n);
    const fit = async () => {
      await p.evaluate(() => new Promise(requestAnimationFrame));
      let r = await p.evaluate(() => [innerWidth, document.documentElement.scrollWidth]);
      assert.equal(r[0], r[1]);
    };
    const trade = async (k, n) => {
      await click('Trade');
      await click(k);
      await p.fill('#quantity', n);
      await click('review');
      await confirm();
    };
    const confirm = async () => {
      await click('confirm');
      await p.waitForSelector('.receipt');
    };
    const fillRange = async (id, n) =>
      p.locator(id).evaluate((el, v) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }, String(n));
    await p.waitForSelector('.assembly');
    await p.evaluate(() => document.fonts.ready);
    await total('$12,500.00');
    await expect('.brand', 'Velorum');
    assert.equal(await p.locator('.night').evaluate((el) => getComputedStyle(el).pointerEvents), 'none');
    assert.equal(await p.locator('.dust').count(), 4);
    assert.equal(
      await p
        .locator('.dust')
        .first()
        .evaluate((el) => getComputedStyle(el).animationName),
      'none',
    );
    await p.locator('[data-asset="1"]').focus();
    assert.equal(await p.locator('.ray[data-lit=true]').count(), 1);
    assert.equal(await p.locator('.ingredient[data-current=true]').count(), 1);
    await fit();
    assert.equal(await p.locator('[data-asset]').count(), 5);
    assert.equal(await p.locator('.atlas button,canvas,audio').count(), 0);
    assert.equal(await p.locator('.atlas').evaluate((el) => getComputedStyle(el).pointerEvents), 'none');
    assert.equal(await p.locator('.comet').evaluate((el) => getComputedStyle(el).animationName), 'none');
    const loaded = await p.evaluate(async () => {
      const counts = [];
      for (const selector of ['.landscape', '.metal', '.pigment span', '.far-nebula']) {
        const item = getComputedStyle(document.querySelector(selector)).backgroundImage;
        if (!item.startsWith('url(')) throw Error('Unresolved ' + selector);
        const img = new Image();
        img.src = item.substring(5, item.length - 2);
        await img.decode();
        counts.push(img.naturalWidth);
      }
      return counts;
    });
    assert.ok(loaded.every((n) => n > 500));
    console.log('Decoded all offline artwork', loaded);
    await p.fill('#quantity', '200');
    assert.equal(await p.inputValue('#quantity'), '200');
    await p.focus('[data-do="Mint"]');
    await p.keyboard.press('ArrowRight');
    await expect('#amount-error', 'Only 100 eUSD available');
    assert.equal(await p.getAttribute('[role=tab][aria-selected=true]', 'data-do'), 'Redeem');
    await p.keyboard.press('ArrowLeft');
    assert.equal(await p.inputValue('#quantity'), '200');
    await click('review');
    await expect('.workspace', 'New eUSD balance');
    await click('edit');
    assert.equal(await p.inputValue('#quantity'), '200');
    await click('review');
    await confirm();
    await total('$12,700.00');
    await expect('#liquid', '300.00');
    await click('activity');
    await click('log0');
    await expect('[role=dialog]', '200 eUSD minted');
    await click('close');
    await trade('Redeem', '200');
    await total('$12,500.00');
    await trade('Wrap', '40');
    await expect('#liquid', '60.00');
    await expect('#locked', '140.00');
    await click('again');
    await click('Wrap');
    await click('reverse');
    await p.fill('#quantity', '40');
    await click('review');
    await confirm();
    await expect('#liquid', '100.00');
    await expect('#locked', '100.00');
    console.log('Passed all 4 trades, active amounts, keyboard tabs and activity');
    await click('Simulator');
    await fillRange('#shock', -20);
    await expect('#impact', '$10,000.00');
    await expect('#liquid', '100.00');
    await click('rebase');
    await p.waitForSelector('.receipt');
    await total('$10,000.00');
    await expect('#liquid', '80.00');
    await expect('#locked', '100.00');
    await click('Risk');
    await expect('#split', '$100.00');
    await expect('#split', '$20.00');
    await fillRange('#risk', -40);
    await expect('#split', '$90.00');
    await expect('#split', '$0.00');
    await expect('#liquid', '80.00');
    await total('$10,000.00');
    await click('reset');
    await click('start');
    await total('$12,500.00');
    await click('activity');
    await expect('[role=dialog]', 'will appear here');
    await click('close');
    await click('wallet');
    await expect('[role=dialog]', '$2,500.00');
    await p.keyboard.press('Escape');
    await click('details');
    await expect('[role=dialog]', 'Total shares');
    await click('close');
    await p.locator('[data-asset="2"]').click();
    await expect('[role=dialog]', 'Mexican T-bills');
    await click('assetShock');
    await expect('#impact', '$12,000.00');
    await p.selectOption('#market', '3');
    await expect('#impact', '$12,200.00');
    await click('Trade');
    console.log('Passed rebase, risk split, reset, wallet, vault details and asset modals');
    for (const width of [320, 375, 390, 430, 700, 861, 1024, 1280, 1366, 1440]) {
      await p.setViewportSize({ width, height: width < 700 ? 844 : 768 });
      await fit();
      if (width >= 861 || width === 390) {
        assert.ok(
          await p
            .locator('[data-do=review]')
            .evaluate((b) => b.getBoundingClientRect().bottom <= innerHeight),
        );
        if (width >= 861)
          assert.ok(
            await p
              .locator('[data-asset="4"]')
              .evaluate((b) => b.getBoundingClientRect().bottom <= innerHeight),
          );
      }
    }
    await p.setViewportSize({ width: 320, height: 640 });
    await click('wallet');
    await expect('.sheet', 'Token value');
    const layout = await p.locator('.sheet').evaluate((el) => ({
      height: el.clientHeight,
      content: el.scrollHeight,
      button: el.querySelector('.primary').getBoundingClientRect().bottom,
      bottom: el.getBoundingClientRect().bottom,
    }));
    assert.ok(
      layout.content <= layout.height + 1 && layout.button <= layout.bottom,
      JSON.stringify(layout),
    );
    await p.keyboard.press('Escape');
    await click('activity');
    await p.waitForSelector('.archive');
    await p.keyboard.press('Escape');
    await click('half');
    assert.equal(await p.inputValue('#quantity'), '1250');
    await click('max');
    assert.equal(await p.inputValue('#quantity'), '2500');
    await p.fill('#quantity', '2500.1234567');
    await fit();
    assert.ok(await p.locator('[data-do="review"]').isDisabled());
    await p.fill('#quantity', '0.001');
    await expect('#amount-error', 'at least 0.01');
    await p.fill('#quantity', '50');
    await click('review');
    await fit();
    await p.keyboard.press('Escape');
    await expect('.trade', 'Mint amount');
    await click('Simulator');
    await fit();
    await click('Risk');
    await fit();
    await click('Trade');
    await fit();
    console.log('Passed responsive layout, amount validation, Max and 50%');
    await p.emulateMedia({ reducedMotion: 'no-preference' });
    await p.setViewportSize({ width: 1366, height: 768 });
    await p.reload();
    await p.waitForSelector('.comet');
    assert.equal(
      await p
        .locator('.dust')
        .first()
        .evaluate((el) => getComputedStyle(el).animationName),
      'precession',
    );
    assert.equal(
      await p
        .locator('.night .scintilla')
        .first()
        .evaluate((el) => getComputedStyle(el).animationName),
      'none',
    );
    assert.equal(
      await p.locator('.comet').evaluate((el) => getComputedStyle(el).animationName),
      'shooting',
    );
    await click('Redeem');
    await click('Mint');
    await click('review');
    await click('wallet');
    await p.waitForSelector('.folio-summary');
    await p.keyboard.press('Escape');
    await expect('.review', 'Review mint');
    await p.keyboard.press('Escape');
    await expect('.trade', 'Mint amount');
    await click('review');
    const submit = p.locator('[data-do="confirm"]');
    await submit.evaluate((b) => {
      b.click();
      b.click();
    });
    await p.waitForSelector('.receipt');
    await total('$12,600.00');
    await click('activity');
    assert.equal(await p.locator('[role=dialog] .entry').count(), 1);
    await click('close');
    await click('Simulator');
    await click('rebase');
    await p.waitForSelector('.receipt');
    await total('$10,080.00');
    await click('activity');
    assert.equal(await p.locator('[role=dialog] .entry').count(), 2);
    console.log('Passed animated confirm, double-click and rebase');
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
    console.log('No remote requests or browser errors');
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

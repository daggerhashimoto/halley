import assert from 'node:assert/strict';
import { initial, model, apply, limit, split, transact } from './vault.js';
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-7, x + ' != ' + y);
const v = initial();
for (const k of ['Mint', 'Redeem', 'Wrap', 'Unwrap'])
  for (const n of [0, -1, NaN, Infinity, limit(v, k) + 0.01]) assert.throws(() => apply(v, k, n));
for (let i = -30; i <= 30; i++) {
  const m = model(v, i);
  close(m.balance, 100 + i);
  close(m.worth, 200 + 2 * i);
  close(m.total, 12500 + 125 * i);
}
apply(v, 'Wrap', 50);
v.prices = model(v, -20).prices;
close(model(v).balance, 40);
close(v.locked, 150);
apply(v, 'Unwrap', 50);
close(model(v).balance, 80);
for (let i = 0; i < 1000; i++) {
  const action = ['Mint', 'Redeem', 'Wrap', 'Unwrap'][i % 4],
    n = limit(v, action) * (0.1 + 0.8 * (0.5 + 0.5 * Math.sin(i)));
  if (n > 0) apply(v, action, n);
  close(v.liquid + v.locked + v.free, 2700);
  close(v.supply - v.liquid - v.locked, 12300);
  close(
    model(v).weights.reduce((a, b) => a + b),
    1,
  );
}
console.log('All 61 scenarios, wrap round trip and 1,000 operations passed');
const start = initial();
const minted = transact(start, 'Mint', 200);
close(model(start).balance, 100);
close(model(minted).balance, 300);
assert.equal(start.events.length, 0);
const rebased = transact(minted, 'Rebase', -20);
close(model(rebased).balance, 240);
close(rebased.locked, 100);
assert.equal(rebased.events[0].kind, 'Rebase');
assert.equal(rebased.events[1].kind, 'Mint');
for (const x of [NaN, 0, 31, -31]) assert.throws(() => transact(start, 'Rebase', x));
for (let i = -60; i <= 30; i++) {
  const { collateral, senior, junior } = split(i);
  close(senior + junior, collateral);
  assert.ok(junior >= 0 && senior <= 100);
  if (collateral < 100) close(junior, 0);
  else close(senior, 100);
}
assert.deepEqual(split(-40), { collateral: 90, senior: 90, junior: 0 });
assert.deepEqual(split(-20), { collateral: 120, senior: 100, junior: 20 });
console.log('Immutable wallet history and 91 risk scenarios passed');
const baseline = model(start);
for (const [index, weight] of baseline.weights.entries()) {
  for (let pct = -30; pct <= 30; pct++) {
    const preview = model(start, pct, index);
    close(preview.rate, baseline.rate * (1 + (weight * pct) / 100));
    close(preview.total, baseline.total * (1 + (weight * pct) / 100));
    close(
      preview.weights.reduce((a, b) => a + b),
      1,
    );
    if (!pct) continue;
    const next = transact(start, 'Rebase', pct, index);
    close(next.locked, start.locked);
    assert.deepEqual(model(next), preview);
    assert.deepEqual(next.events[0].before, baseline);
    assert.deepEqual(next.events[0].after, preview);
    assert.equal(next.events[0].market, index);
    for (const [other, price] of baseline.prices.entries())
      if (other !== index) close(next.prices[other], price);
  }
}
for (const invalid of [NaN, -2, 5, 2.5]) assert.throws(() => transact(start, 'Rebase', 4, invalid));
close(model(transact(start, 'Rebase', -20, 3)).total, 12200);
assert.deepEqual(start, initial());
console.log('All 305 single-asset previews and resulting demo receipts passed');

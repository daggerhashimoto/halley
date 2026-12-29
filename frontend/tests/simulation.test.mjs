import assert from "node:assert/strict";
import test from "node:test";
import { symbols } from "../lib/model.ts";
import { DOLLAR, ONE_SHARE, assetsFor, basketValue } from "../lib/units.ts";
import {
  compareTokens, confirmationDelay, estimatePriceEdit, largestEffect, previewBasket, previewWallet,
  priceBreaches, shockBps, targets,
} from "../lib/simulation.ts";

const usd = n => BigInt(n) * DOLLAR;
const shares = n => BigInt(n) * ONE_SHARE;
const priceRules = [200, 300, 300, 1000, 1000].map(max_deviation_bps => ({
  max_deviation_bps, min_price_usd: 1n, max_price_usd: usd(2000),
}));

test("the Testnet trip at ledger 6498531 came from both stocks, measured from accepted prices", () => {
  const accepted = [9997940n, 10677000n, 542437n, 1575000000n, 1260000000n];
  const pending = [9997541n, 10676996n, 542437n, 1823000000n, 1458400000n];
  assert.deepEqual(priceBreaches(accepted, pending, priceRules), [
    { symbol: "tAAPL", bps: 1575n, limit: 1000n, outside: false },
    { symbol: "tNVDA", bps: 1575n, limit: 1000n, outside: false },
  ]);
  assert.equal(1798516316n + confirmationDelay, 1798517216n);
});

test("limits use an unrounded strict comparison and respect hard price bounds", () => {
  const base = symbols.map(() => usd(100));
  const threshold = [usd(102), usd(97), usd(103), usd(110), usd(90)];
  assert.deepEqual(priceBreaches(base, threshold, priceRules), []);
  const crossed = [...threshold];
  crossed[3]++;
  crossed[4]--;
  assert.deepEqual(priceBreaches(base, crossed, priceRules).map(row => row.symbol), ["tAAPL", "tNVDA"]);
  const high = symbols.map(() => usd(1999));
  assert.equal(priceBreaches(high, [usd(2001)], priceRules)[0].outside, true);
});

test("editor estimates include earlier unsynced moves, only for the selected feeds", () => {
  const base = symbols.map(() => usd(100));
  const readings = [99n, 101n, 100n, 106n, 100n].map(n => ({ price: n * DOLLAR * DOLLAR, timestamp: 1n }));
  const rise = estimatePriceEdit(readings, false, 500);
  assert.deepEqual(rise, [null, null, null, 1113000000n, usd(105)]);
  assert.deepEqual(priceBreaches(base, rise, priceRules).map(row => row.symbol), ["tAAPL"]);
  assert.deepEqual(estimatePriceEdit(readings, true, 100), [null, null, usd(101), null, null]);
  readings[3] = null;
  assert.deepEqual(estimatePriceEdit(readings, false, -2500), [null, null, null, null, usd(75)]);
});
const vault = {
  supply: usd(500), totalShares: shares(500), rate: usd(1),
  basket: symbols.map(() => ({ pool_balance: usd(100), price_usd: usd(1), value_usd: usd(100) })),
};
const balances = {
  eusd: usd(10), shares: shares(10), wrapped: shares(5), underlying: usd(5),
  collateral: [usd(2), 0n, 0n, 0n, usd(4)], claims: [0n, 0n, 0n, usd(8), 0n],
};
const risk = {
  account: { senior: usd(20), shares: shares(20), junior: shares(10) },
  value: {
    weusd_balance: shares(150), total_nav_usd: usd(150), senior_nav_usd: usd(100),
    eff_senior_nav_usd: usd(100), junior_nav_usd: usd(50), current_weusd_rate: usd(1),
    total_senior_shares: shares(100), total_junior_shares: shares(50),
  },
};

test("a zero or inconsistent starting reserve does not create a fictitious gain", () => {
  const reset = { target: "all", move: 0 };
  for (const supply of [0n, 1n, usd(499)]) assert.equal(previewBasket({ ...vault, supply }, reset), null);
  const changed = vault.basket.map((row, i) => i === 1 ? { ...row, pool_balance: usd(101) } : row);
  assert.equal(previewBasket({ ...vault, basket: changed }, reset), null);
});

test("a move affects only the chosen assets, including both equities together", () => {
  for (const target of [...symbols, "stables", "stocks", "all"]) {
    const preview = previewBasket(vault, { target, move: -25 });
    const members = targets(target);
    assert.equal(preview.share, members.length * 20);
    assert.equal(preview.change, members.length * -5);
    assert.equal(preview.example, usd(100 - 5 * members.length));
    assert.deepEqual(preview.basket.map(row => row.value_usd), symbols.map(s => usd(members.includes(s) ? 75 : 100)));
  }
  assert.deepEqual(targets("stocks"), ["tAAPL", "tNVDA"]);
  assert.deepEqual(targets("stables"), ["tUSDC", "tEURC"]);
  assert.equal(previewBasket(vault, { target: "tCETES", move: 1 }).supply, usd(501));
});

test("the wallet includes unspent tokens, claims and both risk positions at their own rates", () => {
  const future = previewBasket(vault, { target: "stocks", move: -25 });
  const result = previewWallet(vault, balances, risk, future);
  assert.equal(result.now, usd(59));
  assert.deepEqual(result.holdings.map(row => row.after), [usd(9), usd(9)/2n, usd(20), usd(7), usd(5), usd(6)]);
  assert.equal(result.after, usd(103)/2n);
  assert.equal(result.after, result.holdings.reduce((total, row) => total + row.after, 0n));
});

test("each loose token and claim adds back to its group, and the biggest impact is attributed once", () => {
  const view = (target, move) => previewWallet(vault, balances, risk, previewBasket(vault, { target, move }));
  for (const target of [...symbols, "all", "stocks", "stables"]) {
    for (const move of [-50, 0, 15]) {
      const wallet = view(target, move);
      for (const group of wallet.holdings.filter(h => h.items)) {
        for (const column of ["now", "after"]) {
          assert.equal(group.items.reduce((sum, item) => sum + item[column], 0n), group[column]);
        }
      }
      if (!move) assert.equal(largestEffect(wallet), undefined);
    }
  }
  assert.deepEqual(largestEffect(view("stocks", -25)), { token: "xBASKET", claim: false, value: usd(3) });
  assert.deepEqual(largestEffect(view("tAAPL", 25)), { token: "tAAPL", claim: true, value: usd(2) });
  const direct = { ...balances, collateral: [usd(80), 0n, 0n, 0n, 0n] };
  const wallet = previewWallet(vault, direct, risk, previewBasket(vault, { target: "tUSDC", move: -10 }));
  assert.deepEqual(largestEffect(wallet), { token: "tUSDC", claim: false, value: usd(8) });
});

test("equal-value positions track the exact basket and the split before settlement", () => {
  const compare = move => compareTokens(vault, risk.value, previewBasket(vault, { target: "all", move }, usd(20)));
  assert.deepEqual(compare(-10), { eUSD: usd(18), weUSD: usd(18), sUSD: usd(20), xBASKET: usd(14) });
  assert.deepEqual(compare(-50), { eUSD: usd(10), weUSD: usd(10), sUSD: usd(15), xBASKET: 0n });
  assert.deepEqual(compare(10), { eUSD: usd(22), weUSD: usd(22), sUSD: usd(20), xBASKET: usd(26) });
  const under = { ...risk.value, senior_nav_usd: usd(200), eff_senior_nav_usd: usd(150), junior_nav_usd: 0n };
  const rebound = previewBasket(vault, { target: "all", move: 50 }, usd(30));
  assert.deepEqual(compareTokens(vault, under, rebound), {
    eUSD: usd(45), weUSD: usd(45), sUSD: usd(40), xBASKET: null,
  });
  assert.equal(compareTokens(vault, { ...under, eff_senior_nav_usd: usd(100) }, rebound), null);
  assert.equal(compareTokens(vault, { ...under, current_weusd_rate: 0n }, rebound), null);
});

test("losses deplete xBASKET before sUSD and a zero-valued position remains visible", () => {
  const future = previewBasket(vault, { target: "all", move: -50 });
  const { holdings } = previewWallet(vault, balances, risk, future);
  assert.equal(holdings.find(r => r.label === "xBASKET").after, 0n);
  assert.equal(holdings.find(r => r.label === "sUSD").after, usd(15));
  const frozen = { ...risk, value: { ...risk.value, senior_nav_usd: usd(200),
    eff_senior_nav_usd: usd(150), junior_nav_usd: 0n }, account: { ...risk.account, senior: usd(30) } };
  const rebound = previewWallet(vault, balances, frozen, previewBasket(vault, { target: "all", move: 50 }));
  assert.equal(rebound.holdings[3].now, 0n);
  assert.equal(rebound.holdings[3].after, usd(5));
});

test("reset preserves every balance and zero holdings are distinct from missing reads", () => {
  const future = previewBasket(vault, { target: "tCETES", move: 0 });
  const result = previewWallet(vault, balances, risk, future);
  assert.equal(result.now, result.after);
  assert.ok(result.holdings.every(row => row.now === row.after));
  const empty = previewWallet(vault, { shares: 0n, eusd: 0n, wrapped: 0n, underlying: 0n,
    collateral: Array(5).fill(0n), claims: Array(5).fill(0n) },
    { ...risk, account: { senior: 0n, junior: 0n, shares: 0n } }, future);
  assert.deepEqual(empty, { now: 0n, after: 0n, holdings: [] });
  assert.equal(previewWallet(vault, balances, { ...risk, account: null }, future), null);
});

test("inconsistent pool, vault and wallet prices do not produce a portfolio estimate", () => {
  const future = previewBasket(vault, { target: "all", move: 10 });
  for (const change of [{ current_weusd_rate: 1n }, { total_nav_usd: 1n }, { eff_senior_nav_usd: 1n }]) {
    assert.equal(previewWallet(vault, balances, { ...risk, value: { ...risk.value, ...change } }, future), null);
  }
  for (const change of [{ shares: 0n }, { underlying: 0n }]) {
    assert.equal(previewWallet(vault, { ...balances, ...change }, risk, future), null);
  }
});

test("projected prices and totals keep contract precision past Number.MAX_SAFE_INTEGER", () => {
  const amounts = symbols.map((_, i) => 10000000000000003n + BigInt(i));
  const basket = amounts.map((pool_balance, i) => ({ pool_balance, price_usd: usd(i + 1) + 3n,
    value_usd: pool_balance * (usd(i + 1) + 3n) / DOLLAR }));
  const supply = basketValue(amounts, basket);
  const v = { ...vault, supply, basket };
  for (const move of [-50, -7, 0, 1, 50]) {
    const p = previewBasket(v, { target: "tEURC", move });
    assert.equal(p.basket[1].price_usd, basket[1].price_usd * BigInt(100 + move) / 100n);
    assert.equal(p.supply, basketValue(amounts, p.basket));
    assert.equal(p.rate, assetsFor(ONE_SHARE, p));
    if (move === 0) assert.equal(p.supply, supply);
  }
});

test("percent and basis point inputs agree exactly, with strict bounds", () => {
  for (const [pct, points] of [[".01", 1], ["1", 100], ["9.09", 909], ["25.50", 2550], ["99", 9900]]) {
    assert.equal(shockBps(pct, "%"), points);
    assert.equal(shockBps(String(points), "bps"), points);
  }
  for (const invalid of ["", "0", "-1", "1e1", "0.001", "99.01", "100", "2%"]) assert.equal(shockBps(invalid, "%"), null);
  for (const invalid of ["1.1", "1.", "9901", "-5", "0", ""]) assert.equal(shockBps(invalid, "bps"), null);
});

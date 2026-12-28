import assert from "node:assert/strict";
import test from "node:test";
import {
  assetsFor, formatUnits, inputUnits, MAX_I128, maxMintable, money, ONE_SHARE,
  parseUnits, SHARES, sharesFor, USD, weight,
} from "../lib/units.ts";

test("amounts round-trip without going through floating point", () => {
  assert.equal(parseUnits("1", USD), 10_000_000n);
  assert.equal(parseUnits("1", SHARES), ONE_SHARE);
  assert.equal(ONE_SHARE, 10_000_000_000_000n);
  assert.equal(parseUnits(" .0000000000001 ", SHARES), 1n);
  assert.equal(parseUnits("001.2", USD), 12_000_000n);
  assert.equal(parseUnits("0.9999997658056", SHARES), 9_999_997_658_056n);
  for (const decimals of [USD, SHARES]) {
    for (const n of [0n, 1n, 9_007_199_254_740_993n, MAX_I128]) {
      assert.equal(parseUnits(inputUnits(n, decimals), decimals), n);
    }
    assert.equal(parseUnits(inputUnits(MAX_I128 + 1n, decimals), decimals), null);
  }
});

test("invalid and over-precise amounts are rejected without rounding", () => {
  for (const value of ["", " ", ".", "2.0.1", "NaN", "2e9", "-1", "+1", "1,000", ".00000001", "0x123"]) {
    assert.equal(parseUnits(value, USD), null, value);
  }
  assert.equal(parseUnits("1.00000000000001", SHARES), null);
});

test("display rounding does not change amounts sent back to the form", () => {
  assert.equal(formatUnits(99999995n, USD, 2, 2), "10.00");
  assert.equal(formatUnits(99999995n), "9.9999995");
  assert.equal(money(12345678876n), "$1,234.57");
  assert.equal(inputUnits(12345678876n, USD), "1234.5678876");
  assert.equal(weight(1n, 3n), 33.3333);
  assert.equal(weight(0n, 0n), 0);
});

test("nominal mints and redemptions round up, partial wrapping rounds down", () => {
  const vault = { supply: 7n, totalShares: 100n };
  assert.equal(sharesFor(2n, vault, "mint"), 29n);
  assert.equal(sharesFor(2n, vault, "redeem"), 29n);
  assert.equal(sharesFor(2n, vault, "wrap"), 28n);
  assert.equal(assetsFor(28n, vault), 1n);
  assert.equal(assetsFor(29n, vault), 2n);
  assert.equal(sharesFor(2n, { ...vault, supply: 0n }, "wrap"), 0n);
});

test("redeeming or wrapping the full displayed amount includes hidden share dust", () => {
  const vault = { supply: 7n, totalShares: 100n };
  const user = { shares: 41n, eusd: 2n };
  assert.equal(assetsFor(user.shares, vault), user.eusd);
  assert.equal(sharesFor(2n, vault, "redeem", user), 41n);
  assert.equal(sharesFor(2n, vault, "wrap", user), 41n);
  assert.equal(sharesFor(2n, vault, "mint", user), 29n);
  assert.equal(sharesFor(1n, vault, "wrap", user), 14n);
});

test("max mint protects every collateral leg including its round-up", () => {
  const pool = [13n, 3333n, 35n, 13n, 50n];
  const held = [4n, 300n, 19n, 23n, 12n];
  const total = 1983n;
  const fits = shares => pool.every((p, i) => (p * shares + total - 1n) / total <= held[i]);
  const max = maxMintable(pool, held, total);
  assert.ok(max > 0n && fits(max) && !fits(max + 1n));
  assert.equal(maxMintable(pool, [4n, 300n, 19n, 0n, 12n], total), 0n);
  assert.equal(maxMintable([0n], [10n], total), 0n);
  assert.equal(maxMintable([1n], [10n], MAX_I128 - 2n), 2n);
});

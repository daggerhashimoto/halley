import assert from "node:assert/strict";
import test from "node:test";
import {
  basketValue, DOLLAR, dollarValue, estimateBasket, portfolioValue, price, quantity, projectReserve, projectSplit, summarize,
  assetsFor, formatUnits, inputUnits, MAX_I128, maxMintable, mintCapacity, mintChanges, mintEstimate, money, ONE_SHARE,
  parseUnits, SHARES, sharesFor, USD, weight, wrapOutput,
} from "../lib/units.ts";

test("amounts round-trip without going through floating point", () => {
  assert.equal(parseUnits("1", USD), 10_000_000n);
  assert.equal(parseUnits("1", SHARES), ONE_SHARE);
  assert.equal(ONE_SHARE, 10_000_000_000_000n);
  assert.equal(parseUnits(" .0000000000001 ", SHARES), 1n);
  assert.equal(parseUnits("001.2", USD), 12_000_000n);
  assert.equal(parseUnits("0.9999997658056", SHARES), 9_999_997_658_056n);
  for (const decimals of [USD, 9, SHARES, 18]) {
    for (const n of [0n, 1n, 9_007_199_254_740_993n, MAX_I128]) {
      assert.equal(parseUnits(inputUnits(n, decimals), decimals), n);
    }
    assert.equal(parseUnits(inputUnits(MAX_I128 + 1n, decimals), decimals), null);
  }
});

test("display keeps tiny amounts visible and hides raw precision until requested", () => {
  assert.equal(quantity(51861033175502922370n, 18), "51.861");
  assert.equal(quantity(23900587323472652088n, 18), "23.9006");
  assert.equal(quantity(1985900110n, 7), "198.59");
  assert.equal(quantity(2200323n, 9), "0.0022");
  assert.equal(quantity(1n, 9), "<0.000001");
  assert.equal(quantity(0n, 18), "0");
  assert.equal(quantity(49_999_999_999_999n, 13), "5");
  assert.equal(quantity(1000000003n), "100");
  assert.equal(quantity(1235n, 2), "12.35");
  assert.equal(formatUnits(51861033175502922370n, 18), "51.86103317550292237");
});

test("wrap and unwrap show the destination token, including a non-unit rate and small share balances", () => {
  const vault = { supply: 25n * DOLLAR, totalShares: 20n * ONE_SHARE };
  const shares = sharesFor(5n * DOLLAR, vault, "wrap");
  assert.equal(wrapOutput(shares, vault, false), "≈ 4 weUSD");
  assert.equal(wrapOutput(shares, vault, true), "≈ 5 eUSD");
  assert.equal(wrapOutput(shares + 1n, vault, false, true), "4.0000000000001 weUSD");
  assert.equal(wrapOutput(1n, vault, false), "<0.000001 weUSD");
  assert.equal(wrapOutput(1n, vault, true), "<0.0000001 eUSD");
  assert.equal(wrapOutput(1n, vault, true, true), "<0.0000001 eUSD");
  assert.equal(wrapOutput(shares, { ...vault, supply: 15n * DOLLAR }, true, true), "3 eUSD");
});

test("starter estimates signal rounded limits without changing the usable amount", () => {
  assert.equal(mintEstimate(999_998_802n), "≈ 100");
  assert.equal(mintEstimate(99_999_880_200_000n, SHARES), "≈ 10");
  assert.equal(mintEstimate(100_000_000n), "10");
  assert.equal(mintEstimate(1234n), "≈ 0.000123");
  assert.equal(mintEstimate(1n), "<0.000001");
  assert.equal(mintEstimate(0n), "0");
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

test("a split projection takes junior losses first and restores senior before junior", () => {
  assert.deepEqual(projectSplit(150n, 100n, -40), { total: 90n, senior: 90n, junior: 0n });
  assert.deepEqual(projectSplit(90n, 100n, 20), { total: 108n, senior: 100n, junior: 8n });
});

test("nominal mint capacity identifies the limiting token and respects every rounded leg", () => {
  const basket = [41n, 27n, 7n, 3n, 22n].map(pool_balance => ({ pool_balance, token_decimals: 7, price_usd: DOLLAR }));
  const vault = { basket, totalShares: 1000n, supply: 100n };
  const held = [50n, 27n, 4n, 3n, 22n];
  assert.deepEqual(mintCapacity(vault, held), { shares: 571n, amount: 57n, limiting: 2 });
  assert.equal(mintCapacity(vault, [50n, 27n, 4n, 0n, 22n]).amount, 0n);
  const quote = n => estimateBasket(basket.map(row => row.pool_balance), sharesFor(n, vault, "mint"), 1000n, true);
  assert.ok(quote(57n).every((n, i) => n <= held[i]));
  assert.ok(quote(58n).some((n, i) => n > held[i]));
});

test("the mint preview reprices the new reserve before adding the wallet's existing shares", () => {
  const basket = [{ pool_balance: 10n, token_decimals: 7, price_usd: DOLLAR }, { pool_balance: 41n, token_decimals: 7, price_usd: DOLLAR / 2n }];
  const vault = { basket, totalShares: 300n, supply: 30n };
  const balances = { shares: 98n, wrapped: 59n, collateral: [7n, 10n] };
  const deposits = estimateBasket([10n, 41n], 31n, vault.totalShares, true);
  assert.deepEqual(deposits, [2n, 5n]);
  // 12 + floor(46 / 2) = 35 reserve units over 331 shares. The
  // collateral remainder is worth 5 + floor(5 / 2) = 7.
  assert.deepEqual(mintChanges(vault, balances, 31n, deposits), { collateral: 7n, eusd: 13n, underlying: 6n });
  assert.equal(mintChanges(vault, balances, 31n, [8n, 5n]), undefined);
  assert.deepEqual(balances.collateral, [7n, 10n]);
});

test("a local scenario changes only the selected asset and preserves the accepted prices", () => {
  const basket = [
    { pool_balance: 110n * DOLLAR, token_decimals: 7, price_usd: 100n * DOLLAR },
    { pool_balance: 10n * DOLLAR, token_decimals: 7, price_usd: 150n * DOLLAR },
  ];
  const changed = projectReserve(basket, 1, -20);
  assert.equal(changed.supply, 12200n * DOLLAR);
  assert.deepEqual(changed.prices, [100n * DOLLAR, 120n * DOLLAR]);
  assert.equal(projectReserve(basket, -1, 50).supply, 18750n * DOLLAR);
  assert.equal(projectReserve(basket, -1, 0).supply, 12500n * DOLLAR);
  assert.equal(basketValue(basket.map(r => r.pool_balance), basket), 12500n * DOLLAR);
});

test("valuation floors each token first, even beyond safe Number precision", () => {
  const tiny = [{ token_decimals: 7, price_usd: 5000000n }, { token_decimals: 7, price_usd: 5000000n }];
  assert.equal(basketValue([1n, 1n], tiny), 0n);
  assert.equal(basketValue([MAX_I128, 3n], tiny), MAX_I128 / 2n + 1n);
  assert.equal(projectReserve([{ token_decimals: 7, price_usd: 3n, pool_balance: DOLLAR }], 0, 50).supply, 4n);
});

test("a small nonzero holding or token price cannot look like zero", () => {
  assert.equal(summarize(1n, SHARES), "<0.0001");
  assert.equal(summarize(0n), "0");
  assert.equal(summarize(10n ** 9n, SHARES), "0.0001");
  assert.equal(price(1n), "<$0.000001");
  assert.equal(price(706n), "$0.000071");
  assert.equal(price(604260n), "$0.0604");
  assert.equal(price(10_000_003n), "$1.00");
  assert.equal(price(36_358_300_000n), "$3,635.83");
});

test("portfolio includes all four positions, unused collateral and undelivered claims exactly once", () => {
  const basket = [{ token_decimals: 7, price_usd: DOLLAR }, { token_decimals: 7, price_usd: 2n * DOLLAR }];
  const wallet = { eusd: 10n, underlying: 4n, collateral: [11n, 13n], claims: [8n, 9n] };
  assert.deepEqual(portfolioValue(wallet, basket, 2n, 3n),
    { positions: 19n, collateral: 37n, claims: 26n, total: 82n });
  assert.equal(dollarValue(82n), "<$0.01");
  assert.equal(dollarValue(0n), "$0.00");
  const starter = { ...wallet, eusd: 0n, underlying: 0n, claims: [0n, 0n] };
  assert.equal(portfolioValue(starter, basket, 0n, 0n).total, 37n);
});

test("instant estimates round in contract direction and never overflow", () => {
  const amounts = [0n, 1n, 5n, 10n];
  assert.deepEqual(estimateBasket(amounts, 3n, 4n, true), [0n, 1n, 4n, 8n]);
  assert.deepEqual(estimateBasket(amounts, 3n, 4n, false), [0n, 0n, 3n, 7n]);
  assert.equal(estimateBasket(amounts, 5n, 4n, false), undefined);
  assert.equal(estimateBasket([MAX_I128], 2n, 1n, true), undefined);
  assert.equal(estimateBasket(amounts, 0n, 4n, true), undefined);
});

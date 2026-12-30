import test from "node:test";
import assert from "node:assert/strict";
import { DOLLAR, ONE_SHARE, money } from "../lib/units.ts";
import { compareHoldings, depositImpact, displayBound, firstSeniorLoss, positionAmount, riskMintToken, settlement, tradePause } from "../lib/risk.ts";

const usd = n => BigInt(n) * DOLLAR;
const shares = n => BigInt(n) * ONE_SHARE;
const vault = { supply: usd(1000), totalShares: shares(1000) };
const pool = {
  total_nav_usd: usd(150), senior_nav_usd: usd(100), eff_senior_nav_usd: usd(100), junior_nav_usd: usd(50),
  weusd_balance: shares(150), total_senior_shares: shares(100), total_junior_shares: shares(50),
  hwm_rate: usd(1), current_weusd_rate: usd(1), underlying_status: 0,
  mint_senior_allowed: true, redeem_junior_allowed: true,
};

test("an equal stake in each token follows its own backing, before settlement", () => {
  for (const [move, s, w, x] of [[0, 10, 10, 10], [-10, 10, 9, 7], [-20, 10, 8, 4], [-40, 9, 6, 0], [-100, 0, 0, 0], [10, 10, 11, 13]]) {
    const result = compareHoldings(pool, move);
    assert.deepEqual([result.sUSD, result.weUSD, result.xBASKET], [usd(s), usd(w), usd(x)]);
    assert.equal(result.after.total, result.after.senior + result.after.junior);
  }
});

test("the optional threshold is the first whole percentage decline that reaches sUSD", () => {
  assert.equal(firstSeniorLoss(pool), -34);
  assert.equal(firstSeniorLoss({ ...pool, eff_senior_nav_usd: 0n }), null);
  assert.equal(firstSeniorLoss({ ...pool, total_nav_usd: 0n, junior_nav_usd: 0n }), null);
  for (const total of [100, 101, 200, 241, 250, 1000, 100000]) {
    const p = { ...pool, total_nav_usd: usd(total), junior_nav_usd: usd(total - 100) };
    const shock = firstSeniorLoss(p);
    assert.ok(shock >= -100 && compareHoldings(p, shock).sUSD < usd(10));
    assert.equal(compareHoldings(p, shock + 1).sUSD, usd(10));
  }
});

test("new gains are settled on only the senior portion with a 115% floor", () => {
  const { after, paid, sUSD, weUSD, xBASKET } = compareHoldings(pool, 10, true);
  assert.deepEqual(after, { total: usd(165), senior: usd(213) / 2n, junior: usd(117) / 2n });
  assert.equal(paid, usd(13) / 2n);
  assert.deepEqual([sUSD, weUSD, xBASKET].map(v => money(v)), ["$10.65", "$11.00", "$11.70"]);
  assert.equal(compareHoldings({ ...pool, hwm_rate: usd(2) }, 10, true).paid, 0n);
  assert.equal(settlement(pool, usd(2), usd(115)).paid, 0n);
  const capped = settlement(pool, usd(2), usd(140));
  assert.ok(capped.paid > 0n && capped.paid < capped.owed);
  assert.ok((usd(100) + capped.paid) * 115n <= usd(140) * 100n);
});

test("a depleted pool never advertises a fictitious dollar stake and restores sUSD first", () => {
  const depleted = { ...pool, total_nav_usd: usd(80), eff_senior_nav_usd: usd(80), junior_nav_usd: 0n, hwm_rate: usd(2) };
  const recovery = compareHoldings(depleted, 10, true);
  assert.equal(recovery.xBASKET, null);
  assert.equal(recovery.sUSD, usd(11));
  assert.equal(recovery.after.junior, 0n);
  assert.match(tradePause(depleted, "xBASKET", true), /no remaining backing/);
  const empty = compareHoldings({ ...depleted, total_nav_usd: 0n, eff_senior_nav_usd: 0n, current_weusd_rate: 0n }, 0);
  assert.deepEqual([empty.sUSD, empty.weUSD, empty.xBASKET], [null, null, null]);
});

test("a deposit changes the pool before a shock and uses actual quoted shares", () => {
  const junior = depositImpact(pool, vault, "xBASKET", shares(10), shares(10), -20);
  assert.equal(junior.currentValue, usd(10));
  assert.equal(junior.before.junior, usd(60));
  assert.equal(junior.after.junior, usd(28));
  assert.equal(money(junior.value), "$4.67");
  const senior = depositImpact(pool, vault, "sUSD", shares(10), shares(10), -40);
  assert.equal(senior.currentValue, usd(10));
  assert.equal(senior.before.senior, usd(110));
  assert.equal(money(senior.value), "$8.73");
  const half = depositImpact(pool, vault, "xBASKET", shares(10), shares(5), -20);
  assert.equal(half.value, usd(28) / 11n);
});

test("each mint scenario settles gains against the pool with only that deposit", () => {
  const s = depositImpact(pool, vault, "sUSD", shares(10), shares(10), 10);
  const x = depositImpact(pool, vault, "xBASKET", shares(10), shares(10), 10);
  assert.equal(s.before.total, usd(160));
  assert.equal(x.before.total, usd(160));
  assert.equal(money(s.value), "$10.65");
  assert.equal(money(x.value), "$11.58");
  assert.equal(money(s.paid), "$7.15");
  assert.equal(money(x.paid), "$6.50");
  assert.equal(x.after.senior + x.after.junior, x.after.total);
  assert.equal(depositImpact(pool, vault, "sUSD", shares(10), shares(10), -100).value, 0n);
});

test("an entry settlement advances the previous paid price only as far as it paid", () => {
  const due = { ...pool, hwm_rate: usd(1) / 2n };
  const partial = settlement(due, usd(1), usd(140));
  assert.ok(partial.high > due.hwm_rate && partial.high < usd(1));
  assert.equal(settlement(due, usd(1), usd(115)).high, due.hwm_rate);
  const funded = { ...due, total_nav_usd: usd(200), weusd_balance: shares(200), junior_nav_usd: usd(100) };
  const impact = depositImpact(funded, vault, "xBASKET", shares(10), shares(10), 0);
  assert.equal(impact.before.senior, usd(165));
  assert.equal(impact.paid, 0n);
  assert.equal(impact.value, impact.currentValue);
});

test("review limits round outward and never display a nonzero amount as zero", () => {
  assert.equal(displayBound(123_400_001n, 7, "max"), "12.35");
  assert.equal(displayBound(123_499_999n, 7, "min"), "12.34");
  assert.equal(displayBound(10_999_999_999_999n, 13, "min"), "1.09");
  assert.equal(displayBound(1n, 13, "min"), "0.0000000000001");
  assert.equal(positionAmount(1n, 13), "<0.000001");
  assert.equal(positionAmount(10_999_999_999_999n, 13), "1.1");
});

test("risk mint receipts include USDC and direct entries but never redemptions", () => {
  assert.equal(riskMintToken({ method: "zap_in", target: "sUSD" }), "sUSD");
  assert.equal(riskMintToken({ method: "zap_in", token: "xBASKET" }), "xBASKET");
  assert.equal(riskMintToken({ method: "mint_junior" }), "xBASKET");
  assert.equal(riskMintToken({ method: "mint_senior" }), "sUSD");
  assert.equal(riskMintToken({ method: "zap_in", target: "eUSD" }), undefined);
  assert.equal(riskMintToken({ method: "zap_out", token: "sUSD" }), undefined);
});

test("coverage gates and unavailable pricing do not block eligible sUSD exits", () => {
  const stale = { ...pool, underlying_status: 1 };
  const locked = { ...pool, mint_senior_allowed: false, redeem_junior_allowed: false };
  assert.equal(tradePause(stale, "sUSD", false), undefined);
  assert.match(tradePause(stale, "xBASKET", false), /valuation/);
  assert.match(tradePause(locked, "xBASKET", false), /115%/);
  assert.match(tradePause(locked, "sUSD", true), /115%/);
  assert.equal(tradePause(locked, "xBASKET", true), undefined);
});

import assert from "node:assert/strict";
import test from "node:test";
import { nativeToScVal } from "@stellar/stellar-sdk/base";
import { contracts } from "../lib/model.ts";
import { readHistory } from "../lib/portfolio-history.ts";
import { integer, rpc } from "../lib/rpc.ts";
import { groupActivity, inputLabel, recordLabel } from "../lib/activity.ts";
import { day, extendHistory, performance, reconstruct } from "../lib/performance.ts";
import { combinedPortfolio, consistent, displayBalance, displayCash, holdings, isSmall, percentOf, positionValue } from "../lib/portfolio.ts";
import { assetsFor, DOLLAR as D, ONE_SHARE as S, SHARES } from "../lib/units.ts";

const vault = { supply: 110n * D, totalShares: 100n * S, rate: 11n * D / 10n };
const wallet = { address: "owner", shares: 10n * S, eusd: 11n * D, wrapped: 0n, underlying: 0n };
const pool = {
  weusd_balance: 20n * S, total_nav_usd: 22n * D, senior_nav_usd: 12n * D,
  eff_senior_nav_usd: 12n * D, junior_nav_usd: 10n * D,
  total_senior_shares: 10n * S, total_junior_shares: 8n * S,
};
const risk = { value: pool, account: { shares: 0n, senior: 0n, junior: 0n } };
const event = (at, source, name, data, from, to) => ({ at, tx: String(at), source, name, data, from, to });
const mint = event(10, "vault", "mint_shares", { shares: 10n * S }, "owner");
const rebase = event(20, "vault", "rebase", {
  total_shares: 100n * S, old_nav_usd: 100n * D, new_nav_usd: 110n * D,
});
const replay = (events, balances = wallet, split = risk) =>
  reconstruct(vault, balances, split, events, 0, day, "pool");

test("positions value the four tokens once and keep loose assets and claims separate", () => {
  const account = { shares: 5n * S, senior: 6n * D, junior: 2n * S };
  const balances = { ...wallet, wrapped: 10n * S, underlying: 11n * D,
    usdc: 90n * D, collateral: [D], claims: [D] };
  const split = { ...risk, account };
  assert.ok(consistent(vault, balances, split));
  assert.equal(consistent(vault, { ...balances, underlying: 10n * D }, split), false);
  assert.equal(consistent(vault, balances, { ...split, account: { ...account, senior: 5n * D } }), false);
  const rows = holdings(vault, balances, split);
  assert.deepEqual(rows.map(r => [r.token, r.value, r.units]), [
    ["eUSD", 11n * D, 10n * S], ["weUSD", 11n * D, 10n * S],
    ["sUSD", 6n * D, 5n * S], ["xBASKET", 25n * D / 10n, 2n * S],
  ]);
  assert.equal(rows.reduce((v, r) => v + r.value, 0n), replay([], balances, split).value);
});

test("the unified portfolio values each position once before rounding, excluding loose assets and claims", () => {
  const little = S / 250n;
  const common = { ...wallet, usdc: 90n * D, collateral: [D], claims: [3n * D] };
  const a = { vault: { ...vault, vaultId: "all-weather" },
    balances: { ...common, shares: little, eusd: assetsFor(little, vault) }, risk };
  const b = { vault: { ...vault, vaultId: "omnichain-yield" },
    balances: { ...common, wrapped: little, underlying: assetsFor(little, vault) },
    risk: { ...risk, account: { shares: 5n * S, senior: 6n * D, junior: 2n * S } } };
  const portfolio = combinedPortfolio({ "all-weather": a, "omnichain-yield": b }, wallet.address);
  const dust = assetsFor(little, vault);
  assert.deepEqual(portfolio.groups.map(g => g.total), [dust, 195n * D / 10n + dust]);
  assert.equal(portfolio.total, 195n * D / 10n + 2n * dust);
  assert.equal(positionValue(portfolio.positions, portfolio.total), "$19.51");
  assert.deepEqual(portfolio.positions.map(row => row.token), ["eUSD", "eUSD", "weUSD", "sUSD", "xBASKET"]);
});

test("a missing, mislabeled or inconsistent vault never produces a partial wallet total", () => {
  const a = { vault: { ...vault, vaultId: "all-weather" }, balances: wallet, risk };
  const b = { ...a, vault: { ...vault, vaultId: "omnichain-yield" } };
  for (const bad of [undefined, a, { ...b, vault: null }, { ...b, balances: null },
    { ...b, balances: { ...wallet, address: "another owner" } },
    { ...b, risk: null }, { ...b, risk: { ...risk, account: null } },
    { ...b, balances: { ...wallet, eusd: wallet.eusd - 1n } }]) {
    const portfolio = combinedPortfolio({ "all-weather": a, "omnichain-yield": bad }, wallet.address);
    assert.equal(portfolio.total, undefined);
    assert.equal(portfolio.groups[0].total, wallet.eusd);
    assert.equal(portfolio.groups[1].total, undefined);
    if (bad === a || bad?.balances?.address !== wallet.address) assert.deepEqual(portfolio.groups[1].rows, []);
  }
  const empty = { ...b, balances: { ...wallet, shares: 0n, eusd: 0n } };
  assert.equal(combinedPortfolio({ "all-weather": a, "omnichain-yield": empty }, wallet.address).total, wallet.eusd);
});

test("a residual share survives rounding and a nearly full allocation stays below 100%", () => {
  const [row] = holdings(vault, { ...wallet, shares: 1n, eusd: 0n }, risk);
  assert.equal(row.units, 1n);
  assert.equal(displayBalance(1n, SHARES), "<0.01");
  assert.equal(positionValue([row], 0n), "<$0.01");
  assert.equal(positionValue([{ ...row, rate: 0n }], 0n), "$0.00");
  assert.equal(isSmall(row), true);
  assert.equal(isSmall({ ...row, token: "xBASKET", units: 2n * S, rate: 0n }), false);
  assert.equal(isSmall({ ...row, value: D }), false);
  assert.equal(displayBalance(123456789n), "12.35");
  assert.equal(displayCash(1n), "<0.01");
  assert.equal(displayCash(12n * D), "12.00");
  assert.equal(percentOf(1n, D), "<0.01%");
  assert.equal(percentOf(D - 1n, D), ">99.99%");
  assert.equal(percentOf(D, D), "100%");
  assert.equal(percentOf(0n, 0n), "—");
});

test("a first deposit alone has no chart, a subsequent rebase earns a return", () => {
  assert.equal(performance(replay([mint]), 7), undefined);
  const history = replay([mint, rebase]);
  const report = performance(history, 7);
  assert.equal(report.from, mint.at);
  assert.equal(report.shorter, true);
  assert.equal(report.first, true);
  assert.deepEqual([report.opening, report.added, report.gain, report.value], [0n, 10n * D, D, 11n * D]);
  assert.ok(Math.abs(report.percent - 10) < 1e-9);
});

test("wrapping and unwrapping are neutral even when both contracts emit transfers", () => {
  const wrapped = [
    event(30, "vault", "transfer_shares", { shares: 10n * S }, "owner", "wrapper"),
    event(30, "wrapper", "mint", { amount: 10n * S }, "owner"),
  ];
  const unwrapped = [
    event(40, "wrapper", "burn", { amount: 10n * S }, "owner"),
    event(40, "vault", "transfer_shares", { shares: 10n * S }, "wrapper", "owner"),
  ];
  const expected = replay([mint, rebase]);
  assert.deepEqual(replay([mint, rebase, ...wrapped],
    { ...wallet, shares: 0n, eusd: 0n, wrapped: 10n * S, underlying: 11n * D }), expected);
  assert.deepEqual(replay([mint, rebase, ...wrapped, ...unwrapped]), expected);
});

test("share transfers are measured at their historical rate, excluding other wallets", () => {
  const report = performance(replay([
    event(10, "vault", "transfer_shares", { shares: 20n * S }, "other", "owner"),
    event(15, "vault", "transfer_shares", { shares: 4n * S }, "other", "third"),
    rebase,
    event(30, "vault", "transfer_shares", { shares: 10n * S }, "owner", "other"),
  ]), 1);
  assert.deepEqual([report.added, report.removed, report.gain, report.value], [20n * D, 11n * D, 2n * D, 11n * D]);
});

test("an epoch settled during a deposit only benefits the shares held before the deposit", () => {
  const split = { ...risk, account: { shares: 4n * S, senior: 48n * D / 10n, junior: 0n } };
  const report = performance(replay([
    event(1, "pool", "senior_rebase", { total_senior_shares: 8n * S, old_senior_nav_usd: 8n * D }),
    event(1, "wrapper", "transfer", { amount: 24n * S / 11n + 1n }, "owner", "pool"),
    event(1, "pool", "mint_senior", { shares: 2n * S, deposit_usd: 24n * D / 10n }, "owner"),
  ], wallet, split), 7);
  assert.equal(report.opening, 154n * D / 10n);
  assert.equal(report.gain, 4n * D / 10n);
  assert.equal(report.added, 0n);
});

test("xBASKET absorbs the first loss, and the effective sUSD claim is capped at collateral", () => {
  const split = { value: { ...pool, senior_nav_usd: 21n * D, eff_senior_nav_usd: 21n * D,
    junior_nav_usd: D }, account: { shares: 5n * S, senior: 105n * D / 10n, junior: 4n * S } };
  const report = performance(replay([rebase], { ...wallet, shares: 0n, eusd: 0n }, split), 7);
  assert.equal(report.opening, 10n * D);
  assert.equal(report.value, 11n * D);
  assert.equal(report.gain, D);
  assert.equal(report.added, 0n);
});

test("compounding excludes contributions and withdrawals and honors the selected period", () => {
  const history = { from: 0, to: 4 * day, value: 110n * D, changes: [
    { at: day, before: 100n * D, after: 110n * D, flow: 0n },
    { at: 2 * day, before: 110n * D, after: 210n * D, flow: 100n * D },
    { at: 3 * day, before: 210n * D, after: 189n * D, flow: 0n },
    { at: 3 * day + 1, before: 189n * D, after: 110n * D, flow: -79n * D },
  ] };
  const full = performance(history, 7);
  assert.ok(Math.abs(full.percent + 1) < 1e-9);
  assert.equal(full.gain, -11n * D);
  assert.equal(full.value, full.opening + full.added - full.removed + full.gain);
  const recent = performance(history, 1);
  assert.equal(recent.opening, 210n * D);
  assert.equal(recent.gain, -21n * D);
  assert.ok(Math.abs(recent.percent + 10) < 1e-9);
  assert.equal(recent.shorter, false);
});

test("reject incomplete ledger history and stale prices", () => {
  assert.throws(() => replay([{ ...rebase, data: { ...rebase.data, total_shares: S } }]), /snapshots/);
  assert.throws(() => replay([rebase], { ...wallet, eusd: D }), /snapshots/);
  assert.throws(() => replay([event(1, "wrapper", "mint", { amount: S }, "owner")]), /snapshots/);
});

test("the history reader splits full RPC pages, ignores failed events and reuses verified ledgers", async t => {
  const requests = [];
  const seconds = ledger => 1_780_000_000 + ledger * 5;
  const record = (ledger, name, data) => ({
    ledgerClosedAt: new Date(seconds(ledger) * 1000).toISOString(), ledger,
    contractId: { contractId: () => contracts.elasticVault },
    topic: [nativeToScVal(name, { type: "symbol" }), nativeToScVal(wallet.address)],
    txHash: String(ledger), value: nativeToScVal(Object.fromEntries(
      Object.entries(data).map(([key, amount]) => [key, integer(amount)]))),
  });
  const events = [
    record(17_000, "mint_shares", mint.data),
    { ...record(19_000, "mint_shares", mint.data), inSuccessfulContractCall: false },
    record(22_000, "rebase", rebase.data),
  ];
  let latest = 30_100;
  t.mock.method(rpc, "getEvents", async ({ startLedger, endLedger, limit }) => {
    assert.ok(endLedger > startLedger && endLedger - startLedger <= 10_000);
    requests.push([startLedger, endLedger]);
    const dense = startLedger === 20_100 && endLedger === 30_100;
    return {
      latestLedger: latest, latestLedgerCloseTime: String(seconds(latest)),
      oldestLedger: 100, oldestLedgerCloseTime: String(seconds(100)),
      events: dense ? Array(limit).fill(events[2]) : events.filter(e => e.ledger >= startLedger && e.ledger < endLedger),
    };
  });
  const read = () => readHistory({ ...vault, ledger: latest }, wallet, risk);
  const history = await read();
  assert.deepEqual(history.changes.map(event => event.after), [10n * D, 11n * D]);
  assert.equal(performance(history, 7).gain, D);
  assert.ok(requests.some(([start, end]) => start === 20_100 && end === 25_100));
  requests.length = 0;
  await read();
  assert.deepEqual(requests, []);
  latest += 5;
  assert.deepEqual((await read()).changes, history.changes);
  assert.deepEqual(requests, [[30_101, 30_106]]);
});

test("history extends by at most 30 days only with a consistent, continuous saved interval", () => {
  const save = object => JSON.stringify(object, (_, value) => typeof value === "bigint" ? String(value) : value);
  const fresh = { from: 25 * day, to: 32 * day, value: 11n * D, changes: [] };
  const earlier = { from: 0, to: 26 * day, value: 11n * D, changes: [
    { at: day, before: 0n, after: 10n * D, flow: 10n * D },
    { at: 24 * day, before: 10n * D, after: 11n * D, flow: 0n },
  ] };
  const merged = extendHistory(fresh, save(earlier));
  assert.equal(merged.from, 2 * day);
  assert.deepEqual(merged.changes, earlier.changes.slice(1));
  assert.equal(performance(merged, 30).gain, D);
  for (const saved of [null, "{", save({ ...earlier, value: D }), save({ ...earlier, to: 23 * day }),
    save({ ...earlier, changes: [], value: D }), save({ ...earlier, changes: [null] })]) {
    assert.equal(extendHistory(fresh, saved), fresh);
  }
});

test("activity labels prefer confirmed USDC, token amounts and exact share units", () => {
  const mint = { method: "zap_in", phase: "Confirmed", token: "sUSD", label: "Mint about 100 sUSD",
    zap: { kind: "in", usdc: String(40n * D), targetOut: String(32n * S) } };
  assert.deepEqual(recordLabel(mint), { token: "sUSD", title: "Minted sUSD", subtitle: "Spent 40 USDC" });
  assert.equal(recordLabel({ ...mint, nominal: String(39n * D) }).title, "Minted 39 sUSD");
  assert.equal(recordLabel({ ...mint, token: "xBASKET" }).title, "Minted 32 xBASKET");
  assert.equal(recordLabel({ ...mint, zap: undefined }).title, "Minted sUSD");
  const redeem = { ...mint, method: "zap_out", input: String(S + 1n), nominal: String(2n * D),
    zap: { kind: "out", usdc: String(15n * D / 10n) } };
  assert.equal(recordLabel(redeem).title, "Received 1.5 USDC");
  assert.equal(recordLabel(redeem).subtitle, "Redeemed 2 sUSD");
  assert.equal(inputLabel(redeem, true), "1.0000000000001 sUSD shares");
  assert.equal(inputLabel({ method: "wrap_amount", input: String(D) }), "1 eUSD");
  assert.equal(recordLabel({ ...mint, phase: "Failed" }).title, mint.label);
});

test("activity groups by local calendar dates, including the previous year", () => {
  const now = new Date(2026, 0, 1, 0, 1);
  const receipts = [now, new Date(2025, 11, 31, 23, 59), new Date(2025, 11, 25)].map(date => ({ time: +date }));
  const groups = groupActivity(receipts, now);
  assert.deepEqual(groups.slice(0, 2).map(([label]) => label), ["Today", "Yesterday"]);
  assert.match(groups.at(-1)[0], /2025/);
  assert.deepEqual(groups.flatMap(([, items]) => items), receipts);
});

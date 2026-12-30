import type { Balances, Protocol } from "./model.ts";
import type { RiskBalances } from "./portfolio.ts";
import { assetsFor } from "./units.ts";

export type HistoryEvent = {
  source: "vault" | "wrapper" | "pool" | "junior";
  name: string;
  tx: string;
  at: number;
  from?: string;
  to?: string;
  data: Record<string, bigint>;
};
export type Change = { at: number; before: bigint; after: bigint; flow: bigint };
export type History = { from: number; to: number; value: bigint; changes: Change[] };
export const day = 86_400_000;

// Older activity can extend an RPC window only where both histories overlap
// and agree on the balance. Never join disjoint snapshots with a flat line.
export function extendHistory(history: History, saved: string | null): History {
  if (!saved || saved.length > 500_000) return history;
  try {
    const prior = JSON.parse(saved, (name, value) =>
      ["before", "after", "flow", "value"].includes(name) &&
      typeof value === "string" && /^-?\d{1,41}$/.test(value) ? BigInt(value) : value) as History;
    if (!Number.isSafeInteger(prior.from) || !Number.isSafeInteger(prior.to) ||
      prior.to < history.from || prior.to > history.to || prior.from >= history.from ||
      typeof prior.value !== "bigint" || !Array.isArray(prior.changes)) return history;
    let time = prior.from;
    let value = prior.changes[0]?.before ?? prior.value;
    for (const event of prior.changes) {
      if (!Number.isSafeInteger(event.at) || event.at < time || event.at > prior.to ||
        [event.before, event.after, event.flow].some(x => typeof x !== "bigint") ||
        event.before !== value || event.after < 0n || event.before < 0n ||
        (event.flow && event.flow !== event.after - event.before)) return history;
      time = event.at;
      value = event.after;
    }
    if (value !== prior.value) return history;
    const from = Math.max(prior.from, history.to - 30 * day);
    const older = prior.changes.filter(event => event.at >= from && event.at < history.from);
    const overlap = prior.changes.find(event => event.at >= history.from)?.before ?? prior.value;
    if (overlap !== (history.changes[0]?.before ?? history.value)) return history;
    return { ...history, from, changes: [...older, ...history.changes] };
  } catch { return history; }
}

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error("The activity and balance snapshots don’t match.");
}

function reprice(event: HistoryEvent) {
  return event.name === "rebase" || event.name === "senior_rebase";
}

// Replay backwards from the same balances displayed in Portfolio. One transaction
// may move shares through several contracts. Only its net change is a cash flow.
export function reconstruct(vault: Protocol, balances: Balances, risk: RiskBalances,
  events: HistoryEvent[], from: number, to: number, poolAddress: string): History {
  const { account, value: pool } = risk;
  check(account && from <= to);
  const owner = balances.address;
  let eusd = balances.shares, wrapped = balances.wrapped, senior = account.shares, junior = account.junior;
  let collateral = pool.weusd_balance, seniorNav = pool.senior_nav_usd;
  let seniorSupply = pool.total_senior_shares, juniorSupply = pool.total_junior_shares;
  let outstanding = vault.totalShares;
  let rate = { supply: vault.supply, totalShares: vault.totalShares };

  function value() {
    check(eusd >= 0n && wrapped >= 0n && senior >= 0n && junior >= 0n &&
      seniorSupply >= senior && juniorSupply >= junior && collateral >= 0n && seniorNav >= 0n);
    const total = assetsFor(collateral, rate);
    const claim = seniorNav > total ? total : seniorNav;
    return assetsFor(eusd, rate) + assetsFor(wrapped, rate) +
      (senior ? senior * claim / seniorSupply : 0n) + (junior ? junior * (total - claim) / juniorSupply : 0n);
  }

  const current = value();
  check(assetsFor(eusd, rate) === balances.eusd && assetsFor(wrapped, rate) === balances.underlying &&
    assetsFor(collateral, rate) === pool.total_nav_usd &&
    senior * pool.eff_senior_nav_usd / seniorSupply === account.senior);
  const changes: Change[] = [];
  for (let i = events.length - 1; i >= 0;) {
    const { tx, at } = events[i];
    check(at <= (changes.at(-1)?.at ?? to) && at >= from);
    const after = value();
    const units = eusd + wrapped, s = senior, j = junior;
    // A deposit can first settle the previous epoch. Split the transaction
    // at that event so the newcomer never receives the previous yield.
    const repriced = reprice(events[i]);
    while (i >= 0 && events[i].tx === tx && reprice(events[i]) === repriced) {
      const { source, name, data, from: sender, to: recipient } = events[i--];
      const undo = (who: string, amount: bigint) => {
        const out = (name === "transfer" || name === "transfer_shares" || name === "burn") && sender === who;
        const incoming = name === "mint" ? sender === who : recipient === who;
        return (out ? amount : 0n) - (incoming ? amount : 0n);
      };
      if (source === "vault") {
        if (name === "mint_shares" || name === "redeem_shares") {
          const delta = name === "mint_shares" ? -data.shares : data.shares;
          outstanding += delta;
          if (sender === owner) eusd += delta;
        } else if (name === "transfer_shares") eusd += undo(owner, data.shares);
        else if (name === "rebase") {
          check(data.total_shares === outstanding && data.old_nav_usd >= 0n && outstanding > 0n);
          // Between price updates mints and redemptions are proportional. Use
          // the pre-update ratio, retaining all seven USD decimals in the NAV.
          rate = { supply: data.old_nav_usd, totalShares: outstanding };
        } else if (name === "initialized") {
          check(outstanding === data.locked_seed_shares && !eusd && !wrapped && !senior && !junior);
        }
      } else if (source === "wrapper") {
        wrapped += undo(owner, data.amount);
        collateral += undo(poolAddress, data.amount);
      } else if (source === "junior") {
        junior += undo(owner, data.amount);
        if (name === "mint") juniorSupply -= data.amount;
        if (name === "burn") juniorSupply += data.amount;
      } else if (name === "transfer_shares") senior += undo(owner, data.shares);
      else if (name === "mint_senior") {
        seniorSupply -= data.shares;
        seniorNav -= data.deposit_usd;
        if (sender === owner) senior -= data.shares;
      } else if (name === "redeem_senior") {
        // The contract removes ceil(NAV * burned / supply), even in a
        // shortfall. The payout can be lower, so do not add usd_owed back.
        seniorNav += (seniorNav * data.shares + seniorSupply - 1n) / seniorSupply;
        seniorSupply += data.shares;
        if (sender === owner) senior += data.shares;
      } else if (name === "senior_rebase") {
        check(seniorSupply === data.total_senior_shares);
        seniorNav = data.old_senior_nav_usd;
      } else if (name === "epoch_buffered" || name === "senior_shortfall") {
        seniorNav = data.senior_nav_usd;
      } else if (name === "initialized") {
        check(!senior && !junior && seniorSupply === data.locked_senior_shares);
        seniorNav = 0n;
        seniorSupply = 0n;
      }
    }
    const before = value();
    const moved = eusd + wrapped !== units || senior !== s || junior !== j;
    if (before !== after || (repriced && after)) {
      changes.push({ at, before, after, flow: moved ? after - before : 0n });
    }
  }
  return { from, to, value: current, changes: changes.reverse() };
}

export function performance(history: History, days: 1 | 7 | 30) {
  const { changes, value, to } = history;
  const start = Math.max(to - days * day, history.from);
  const relevant = changes.filter(event => event.at >= start);
  const opening = relevant[0]?.before ?? value;
  if (!opening && (!relevant.length || changes.length < 2)) return;
  const from = opening ? start : relevant[0].at;
  if (from >= to) return;
  let gain = 0n, added = 0n, removed = 0n, factor = 1;
  const points = [{ at: from, gain }];
  let last = opening;
  for (const { at, before, after, flow } of relevant) {
    check(before === last && at >= points.at(-1)!.at && at <= to);
    last = after;
    if (flow > 0n) added += flow;
    if (flow < 0n) removed -= flow;
    const change = after - before - flow;
    gain += change;
    if (before && change) factor *= Number(before + change) / Number(before);
    if (change) points.push({ at, gain });
  }
  check(last === value && Number.isFinite(factor));
  points.push({ at: to, gain });
  return { opening, value, added, removed, gain, percent: (factor - 1) * 100, from, to, points,
    shorter: from > to - days * day, first: !opening };
}

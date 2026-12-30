import { scValToNative } from "@stellar/stellar-sdk/base";
import type { Api } from "@stellar/stellar-sdk/rpc";
import { contracts, riskSplit, type Balances, type Protocol } from "./model.ts";
import type { RiskBalances } from "./portfolio.ts";
import { day, extendHistory, reconstruct, type History, type HistoryEvent } from "./performance.ts";
import { rpc } from "./rpc.ts";

const sources = new Map<string, HistoryEvent["source"]>([
  [contracts.elasticVault, "vault"], [contracts.weUsd, "wrapper"],
  [riskSplit.trancheVault, "pool"], [riskSplit.xBasket, "junior"],
]);
const relevant = {
  vault: ["initialized", "mint_shares", "redeem_shares", "transfer_shares", "rebase"],
  pool: ["initialized", "mint_senior", "redeem_senior", "transfer_shares", "senior_rebase", "epoch_buffered", "senior_shortfall"],
  wrapper: ["transfer", "mint", "burn"],
  junior: ["transfer", "mint", "burn"],
};
const filters: Api.EventFilter[] = [
  { type: "contract", contractIds: [contracts.elasticVault, contracts.weUsd] },
  { type: "contract", contractIds: [riskSplit.trancheVault, riskSplit.xBasket] },
];

function decode(event: Api.EventResponse): HistoryEvent[] {
  const source = sources.get(event.contractId?.contractId() ?? "");
  if (!source || event.inSuccessfulContractCall === false) return [];
  const [name, from, to] = event.topic.map(topic => scValToNative(topic));
  // eUSD and sUSD also publish nominal SEP-41 events. Only the share
  // movements are invariant through a rebase. For fixed tokens use SEP-41.
  if (!relevant[source].includes(name)) return [];
  const value = scValToNative(event.value);
  const data = typeof value === "bigint" ? { amount: value } : value;
  if (!data || !event.txHash || !Number.isFinite(Date.parse(event.ledgerClosedAt))) throw new Error("Incomplete event.");
  return [{ source, name, from, to, at: Date.parse(event.ledgerClosedAt), tx: event.txHash, data }];
}

// The public server scans at most 10,000 ledgers per request and endLedger
// is exclusive. Split dense windows so a page limit can never hide a flow.
async function windowEvents(start: number, end: number): Promise<HistoryEvent[]> {
  const response = await rpc.getEvents({ startLedger: start, endLedger: end, filters, limit: 1000 });
  if (response.latestLedger < end - 1 || response.oldestLedger > start) throw new Error("Incomplete ledger coverage.");
  if (response.events.length < 1000) return response.events.flatMap(decode);
  if (end - start <= 1) throw new Error("Incomplete event page.");
  const mid = Math.floor((start + end) / 2);
  return [...await windowEvents(start, mid), ...await windowEvents(mid, end)];
}

type Window = { last: number; from: number; to: number; events: HistoryEvent[] };
let recent: Window | undefined;
let reading: { ledger: number; result: Promise<Window> } | undefined;

async function readWindow(ledger: number): Promise<Window> {
  if (recent?.last === ledger) return recent;
  // Most refreshes only span a handful of ledgers. Use that same call for
  // both the new events and the retention metadata when the window is small.
  const startLedger = recent && recent.last < ledger && ledger - recent.last <= 10_000 ? recent.last + 1 : ledger;
  const health = await rpc.getEvents({ startLedger, endLedger: ledger + 1, filters, limit: 1000 });
  const oldest = health.oldestLedger + 16; // Leave room for the retention window to advance during pagination.
  if (ledger < oldest || ledger > health.latestLedger) throw new Error("Snapshot outside event history.");
  const earliest = Number(health.oldestLedgerCloseTime) * 1000 + 90_000;
  const to = Number(health.latestLedgerCloseTime) * 1000;
  if (!Number.isSafeInteger(earliest) || !Number.isSafeInteger(to) || earliest > to) throw new Error("Missing ledger times.");
  const previous = recent && recent.last <= ledger && recent.last >= oldest && recent.to <= to ? recent : undefined;
  const complete = health.events.length < 1000;
  let first = complete ? startLedger : ledger + 1;
  let events = complete ? health.events.flatMap(decode) : [];
  while (first > (previous?.last ?? oldest - 1) + 1) {
    const start = Math.max(first - 10_000, previous ? previous.last + 1 : oldest);
    const chunk = await windowEvents(start, first);
    events = chunk.concat(events);
    first = start;
    if (chunk.some(event => event.source === "vault" && event.name === "initialized")) break;
  }
  const from = Math.max(to - 30 * day, previous?.from ?? earliest);
  events = (previous ? previous.events.concat(events) : events).filter(event => event.at >= from);
  const result = { last: ledger, from, to, events };
  if (!recent || recent.last <= ledger || recent.to > to) recent = result;
  return result;
}

export async function readHistory(vault: Protocol, balances: Balances, risk: RiskBalances): Promise<History> {
  const ledger = vault.ledger;
  if (reading?.ledger !== ledger) {
    const result = readWindow(ledger).finally(() => {
      if (reading?.result === result) reading = undefined;
    });
    reading = { ledger, result };
  }
  const { events, from, to } = await reading.result;
  const history = reconstruct(vault, balances, risk, events, from, to, riskSplit.trancheVault);
  // Persist only this wallet’s aggregate changes, never other accounts’ events.
  const key = "elastic.testnet.performance.v1." + contracts.elasticVault + "." + balances.address;
  try {
    const result = extendHistory(history, localStorage.getItem(key));
    const saved = JSON.stringify(result, (_, value) => typeof value === "bigint" ? String(value) : value);
    if (saved.length <= 500_000) localStorage.setItem(key, saved);
    return result;
  } catch { return history; }
}

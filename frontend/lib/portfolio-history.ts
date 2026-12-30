import { scValToNative } from "@stellar/stellar-sdk/base";
import type { Api } from "@stellar/stellar-sdk/rpc";
import type { Balances, Protocol } from "./model.ts";
import { defaultVault, type VaultConfig } from "./vaults.ts";
import type { RiskBalances } from "./portfolio.ts";
import { day, extendHistory, reconstruct, type History, type HistoryEvent } from "./performance.ts";
import { rpc } from "./rpc.ts";

const relevant = {
  vault: ["initialized", "mint_shares", "redeem_shares", "transfer_shares", "rebase"],
  pool: ["initialized", "mint_senior", "redeem_senior", "transfer_shares", "senior_rebase", "epoch_buffered", "senior_shortfall"],
  wrapper: ["transfer", "mint", "burn"],
  junior: ["transfer", "mint", "burn"],
};

type Window = { last: number; from: number; to: number; events: HistoryEvent[] };
const cache = new Map<string, { recent?: Window; reading?: { ledger: number; result: Promise<Window> } }>();

function vaultCache(id: string) {
  let entry = cache.get(id);
  if (!entry) {
    entry = {};
    cache.set(id, entry);
  }
  return entry;
}

function decoderFor(cfg: VaultConfig) {
  const sources = new Map<string, HistoryEvent["source"]>([
    [cfg.contracts.elasticVault, "vault"],
    [cfg.contracts.weUsd, "wrapper"],
    [cfg.riskSplit.trancheVault, "pool"],
    [cfg.riskSplit.xBasket, "junior"],
  ]);
  const filters: Api.EventFilter[] = [
    { type: "contract", contractIds: [cfg.contracts.elasticVault, cfg.contracts.weUsd] },
    { type: "contract", contractIds: [cfg.riskSplit.trancheVault, cfg.riskSplit.xBasket] },
  ];
  function decode(event: Api.EventResponse): HistoryEvent[] {
    const source = sources.get(event.contractId?.contractId() ?? "");
    if (!source || event.inSuccessfulContractCall === false) return [];
    const [name, from, to] = event.topic.map(topic => scValToNative(topic));
    if (!relevant[source].includes(name)) return [];
    const value = scValToNative(event.value);
    const data = typeof value === "bigint" ? { amount: value } : value;
    if (!data || !event.txHash || !Number.isFinite(Date.parse(event.ledgerClosedAt))) throw new Error("Incomplete event.");
    return [{ source, name, from, to, at: Date.parse(event.ledgerClosedAt), tx: event.txHash, data }];
  }
  return { filters, decode };
}

async function windowEvents(start: number, end: number, filters: Api.EventFilter[], decode: (e: Api.EventResponse) => HistoryEvent[]): Promise<HistoryEvent[]> {
  const response = await rpc.getEvents({ startLedger: start, endLedger: end, filters, limit: 1000 });
  if (response.latestLedger < end - 1 || response.oldestLedger > start) throw new Error("Incomplete ledger coverage.");
  if (response.events.length < 1000) return response.events.flatMap(decode);
  if (end - start <= 1) throw new Error("Incomplete event page.");
  const mid = Math.floor((start + end) / 2);
  return [...await windowEvents(start, mid, filters, decode), ...await windowEvents(mid, end, filters, decode)];
}

async function readWindow(ledger: number, cfg: VaultConfig): Promise<Window> {
  const state = vaultCache(cfg.id);
  const { filters, decode } = decoderFor(cfg);
  if (state.recent?.last === ledger) return state.recent;
  const startLedger = state.recent && state.recent.last < ledger && ledger - state.recent.last <= 10_000 ? state.recent.last + 1 : ledger;
  const health = await rpc.getEvents({ startLedger, endLedger: ledger + 1, filters, limit: 1000 });
  const oldest = health.oldestLedger + 16;
  if (ledger < oldest || ledger > health.latestLedger) throw new Error("Snapshot outside event history.");
  const earliest = Number(health.oldestLedgerCloseTime) * 1000 + 90_000;
  const to = Number(health.latestLedgerCloseTime) * 1000;
  if (!Number.isSafeInteger(earliest) || !Number.isSafeInteger(to) || earliest > to) throw new Error("Missing ledger times.");
  const previous = state.recent && state.recent.last <= ledger && state.recent.last >= oldest && state.recent.to <= to ? state.recent : undefined;
  const complete = health.events.length < 1000;
  let first = complete ? startLedger : ledger + 1;
  let events = complete ? health.events.flatMap(decode) : [];
  while (first > (previous?.last ?? oldest - 1) + 1) {
    const start = Math.max(first - 10_000, previous ? previous.last + 1 : oldest);
    const chunk = await windowEvents(start, first, filters, decode);
    events = chunk.concat(events);
    first = start;
    if (chunk.some(event => event.source === "vault" && event.name === "initialized")) break;
  }
  const from = Math.max(to - 30 * day, previous?.from ?? earliest);
  events = (previous ? previous.events.concat(events) : events).filter(event => event.at >= from);
  const result = { last: ledger, from, to, events };
  if (!state.recent || state.recent.last <= ledger || state.recent.to > to) state.recent = result;
  return result;
}

export async function readHistory(
  vault: Protocol,
  balances: Balances,
  risk: RiskBalances,
  cfg: VaultConfig = defaultVault,
): Promise<History> {
  const ledger = vault.ledger;
  const state = vaultCache(cfg.id);
  if (state.reading?.ledger !== ledger) {
    const result = readWindow(ledger, cfg).finally(() => {
      if (state.reading?.result === result) state.reading = undefined;
    });
    state.reading = { ledger, result };
  }
  const { events, from, to } = await state.reading.result;
  const history = reconstruct(vault, balances, risk, events, from, to, cfg.riskSplit.trancheVault);
  const key = "elastic.testnet.performance.v1." + cfg.contracts.elasticVault + "." + balances.address;
  try {
    const result = extendHistory(history, localStorage.getItem(key));
    const saved = JSON.stringify(result, (_, value) => typeof value === "bigint" ? String(value) : value);
    if (saved.length <= 500_000) localStorage.setItem(key, saved);
    return result;
  } catch { return history; }
}

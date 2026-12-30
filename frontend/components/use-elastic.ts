import { useCallback, useEffect, useRef, useState } from "react";
import { activeWalletKey, contracts, epochs, outcomes, symbols, WalletCanceled, type Action, type Balances, type Protocol, type Receipt, type Wallet } from "@/lib/model";
import { riskMintToken } from "@/lib/risk";

function errorText(error: unknown) {
  if (error instanceof Error && error.message.length < 240) return error.message;
  return "Testnet didn’t respond. Refresh and try again.";
}

function historyKey(address: string) {
  return "elastic.testnet.receipts." + contracts.elasticVault + "." + address;
}

function rawAmount(value: unknown) {
  return typeof value === "string" && /^\d{1,39}$/.test(value);
}

function savedActivity(address: string): Receipt[] {
  try {
    const list = JSON.parse(localStorage.getItem(historyKey(address)) ?? "[]");
    if (!Array.isArray(list)) return [];
    return list.filter(r => r && typeof r.label === "string" && typeof r.method === "string" &&
      ["Submitting", "Pending", "Confirmed", "Unresolved", "Failed"].includes(r.phase) &&
      Number.isSafeInteger(r.time) && r.time > 0 && r.time < 8_640_000_000_000_000 &&
      typeof r.hash === "string" && /^[0-9a-f]{64}$/.test(r.hash) &&
      (r.outcome === undefined || [...outcomes, ...epochs].includes(r.outcome)) &&
      (r.error === undefined || typeof r.error === "string") &&
      (r.ledger === undefined || Number.isSafeInteger(r.ledger)) &&
      (r.recipient === undefined || typeof r.recipient === "string") &&
      (r.token === undefined || [...symbols, "eUSD", "weUSD", "sUSD", "xBASKET", "USDC"].includes(r.token)) &&
      (r.zap === undefined || (r.zap && typeof r.zap === "object" && (r.zap.kind === "in" || r.zap.kind === "out") &&
        rawAmount(r.zap.usdc) && (r.zap.refunded === undefined || rawAmount(r.zap.refunded)) &&
        (r.zap.targetOut === undefined || rawAmount(r.zap.targetOut)) &&
        Array.isArray(r.zap.perLeg) && r.zap.perLeg.every(rawAmount))) &&
      (r.minted === undefined || rawAmount(r.minted)) &&
      (r.input === undefined || rawAmount(r.input)) &&
      (r.nominal === undefined || rawAmount(r.nominal)) &&
      (r.positionBefore === undefined || rawAmount(r.positionBefore)) &&
      (r.positionAfter === undefined || rawAmount(r.positionAfter)) &&
      (r.mintedShares === undefined || rawAmount(r.mintedShares)) &&
      (r.unwrapped === undefined || rawAmount(r.unwrapped)) &&
      (r.claimsCreated === undefined || (Array.isArray(r.claimsCreated) &&
        r.claimsCreated.every((s: unknown) => symbols.some(symbol => symbol === s)))) &&
      (r.returned === undefined || (Array.isArray(r.returned) && [1, symbols.length].includes(r.returned.length) &&
        r.returned.every(rawAmount)))).slice(0, 30);
  } catch {
    return [];
  }
}

export function useElastic(initial: Protocol | null) {
  const [vault, setVault] = useState(initial);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [connection, setConnection] = useState("");
  const [connectNotice, setConnectNotice] = useState<{ text: string; canceled: boolean }>();
  const [unfunded, setUnfunded] = useState<string>();
  const [session, setSession] = useState(0);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [activity, setActivity] = useState<Receipt[]>([]);
  const lock = useRef(false);
  const request = useRef(0);
  const connecting = useRef(false);

  const refresh = useCallback(async () => {
    const generation = ++request.current;
    setRefreshing(true);
    try {
      const { readBalances, readProtocol } = await import("@/lib/read");
      const [protocol, account] = await Promise.allSettled([
        readProtocol(), wallet ? readBalances(wallet.address) : Promise.resolve(null),
      ]);
      if (request.current !== generation) return;
      if (protocol.status === "fulfilled") setVault(protocol.value);
      setBalances(protocol.status === "fulfilled" && account.status === "fulfilled" ? account.value : null);
      if (protocol.status === "rejected") {
        setLoadError("Can’t refresh the vault. Any visible prices are from the previous update.");
      } else if (account.status === "rejected") {
        setLoadError("Couldn’t load your balances. Retry to trade.");
      } else setLoadError("");
    } catch {
      if (request.current === generation) {
        setBalances(null);
        setLoadError("Couldn’t load Testnet data. Check your connection.");
      }
    } finally {
      if (request.current === generation) setRefreshing(false);
    }
  }, [wallet]);

  useEffect(() => {
    // The server already supplied the public snapshot. Defer the Stellar
    // client bundle on first visits until a quote, connection or refresh.
    try {
      if (localStorage.getItem(activeWalletKey) !== "demo") return;
    } catch { return; }
    let current = true;
    import("@/lib/wallet").then(({ restoreDemo }) => {
      if (!current || connecting.current) return;
      const demo = restoreDemo();
      if (demo) setWallet(demo);
    }).catch(() => { /* No saved wallet is required to read the vault. */ });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    if (!initial || wallet || session) void refresh();
    const tick = () => {
      if (!document.hidden && !lock.current) void refresh();
    };
    const id = window.setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      ++request.current;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [wallet, refresh, initial, session]);

  useEffect(() => {
    if (!wallet) { setActivity([]); return; }
    const records = savedActivity(wallet.address);
    setActivity(records);
    const waiting = records.filter(r => ["Submitting", "Pending", "Unresolved"].includes(r.phase));
    if (!waiting.length) return;
    // A reload can interrupt confirmation after a signature was already sent.
    // Bring back the latest receipt so the user can check it before retrying.
    const latest = waiting[0];
    setReceipt({ ...latest, phase: "Pending", error: undefined });
    let active = true;
    const api = import("@/lib/transactions");
    for (const item of waiting) {
      void api.then(({ checkReceipt }) => checkReceipt(item.hash!, item.method, wallet.address))
        .catch(() => null).then(result => {
          if (!active) return;
          const merge = (r: Receipt): Receipt => {
            if (r.hash !== item.hash || r.phase === "Confirmed" || r.phase === "Failed") return r;
            return { ...r, ...(result ?? { phase: "Unresolved" }) };
          };
          setActivity(list => list.map(merge));
          setReceipt(current => current && merge(current));
          if (result?.phase === "Confirmed") void refresh();
        });
    }
    return () => { active = false; };
  }, [wallet, refresh]);

  useEffect(() => {
    if (!wallet || !activity.length) return;
    try { localStorage.setItem(historyKey(wallet.address), JSON.stringify(activity)); } catch {
      // Keep the in-memory receipt if browser storage is unavailable.
    }
  }, [activity, wallet]);

  function clearConnectError() {
    setConnectNotice(undefined);
    setUnfunded(undefined);
  }

  async function connect(kind: Wallet["kind"], fundAddress?: string) {
    if (connecting.current || lock.current) return false;
    connecting.current = true;
    setConnection(kind === "demo" ? "Opening browser wallet…" : "Checking Varial…");
    setConnectNotice(undefined);
    try {
      const { connectWallet } = await import("@/lib/wallet");
      const connected = await connectWallet(kind, setConnection, fundAddress);
      if (connected.kind === "unfunded") {
        setUnfunded(connected.address);
        return false;
      }
      setUnfunded(undefined);
      setWallet(connected);
      return true;
    } catch (err) {
      setConnectNotice({ text: errorText(err), canceled: err instanceof WalletCanceled });
      return false;
    } finally {
      setConnection("");
      connecting.current = false;
    }
  }

  async function disconnect() {
    if (lock.current) return;
    (await import("@/lib/wallet")).disconnect();
    setSession(n => n + 1);
    setWallet(null);
    setBalances(null);
    setActivity([]);
    setReceipt(null);
    setRefreshing(false);
  }

  async function submit(action: Action, label: string) {
    if (lock.current || !wallet || loadError || !balances) return false;
    lock.current = true;
    setBusy(true);
    let record: Receipt = {
      label, phase: "Preparing", time: Date.now(), method: action.method,
      input: action.method === "zap_out" ? String(action.amountIn) :
        "amount" in action ? String(action.amount) : undefined,
      token: action.method === "transfer" ? action.token
        : action.method === "claim" ? action.asset
        : action.method === "zap_in" ? action.target
        : action.method === "zap_out" ? action.source
        : action.method === "faucet_usdc" ? "USDC"
        : undefined,
      recipient: "to" in action ? action.to : undefined,
    };
    const update = (patch: Partial<Receipt>) => {
      record = { ...record, ...patch };
      setReceipt(record);
      if (record.hash) {
        const saved = record;
        setActivity(previous => [saved, ...previous.filter(item => item.hash !== saved.hash)].slice(0, 30));
      }
    };
    update({});
    try {
      const { execute } = await import("@/lib/transactions");
      const position = riskMintToken(action);
      // An optional balance read must never make a confirmed mint look failed.
      const snapshot = () => position ? import("@/lib/read")
        .then(api => api.readPositionBalance(wallet.address, position)).catch(() => undefined) : undefined;
      const before = snapshot();
      const result = await execute(wallet, action, update);
      update(result);
      const refreshed = refresh();
      if (position && result.phase === "Confirmed" && result.ledger) {
        const [previous, current] = await Promise.all([before, snapshot()]);
        const patch = {
          positionBefore: previous && previous.ledger < result.ledger ? String(previous.value) : undefined,
          positionAfter: current && current.ledger >= result.ledger ? String(current.value) : undefined,
        };
        const withBalances = (item: Receipt) => item.hash === record.hash ? { ...item, ...patch } : item;
        setReceipt(item => item && withBalances(item));
        setActivity(items => items.map(withBalances));
      }
      await refreshed;
      return record.phase === "Confirmed";
    } catch (err) {
      update({ phase: err instanceof WalletCanceled && !record.hash ? "Canceled" : "Failed", error: errorText(err) });
      void refresh();
      return false;
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  async function recheck(item: Receipt) {
    if (lock.current || !item.hash) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await import("@/lib/transactions").then(api =>
        api.checkReceipt(item.hash!, item.method, wallet?.address)).catch(() => null);
      const updated: Receipt = { ...item, ...(result || { phase: "Unresolved", error: "Confirmation is not available yet." }) };
      setReceipt(current => current?.hash === updated.hash ? updated : current);
      setActivity(list => list.map(r => r.hash === item.hash ? updated : r));
      if (result) await refresh();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return {
    vault, balances, wallet, session, refresh, refreshing, loadError, connect, disconnect, connection,
    connectNotice, unfunded, clearConnectError, submit, busy, receipt, activity, recheck,
    dismiss: () => setReceipt(null),
  };
}
export type Elastic = ReturnType<typeof useElastic>;

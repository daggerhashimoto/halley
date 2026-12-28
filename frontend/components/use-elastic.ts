import { useCallback, useEffect, useRef, useState } from "react";
import { activeWalletKey, type Action, type Balances, type Protocol, type Receipt, type Wallet } from "@/lib/model";

function errorText(error: unknown) {
  if (error instanceof Error && error.message.length < 240) return error.message;
  return "Testnet didn’t respond. Refresh and try again.";
}

function historyKey(address: string) {
  return "elastic.testnet.receipts." + address;
}

function savedActivity(address: string): Receipt[] {
  try {
    const list = JSON.parse(localStorage.getItem(historyKey(address)) ?? "[]");
    return Array.isArray(list) ? list.filter(r => r && typeof r.label === "string" &&
      typeof r.time === "number" && /^[0-9a-f]{64}$/.test(r.hash)).slice(0, 30) : [];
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
  const [connectError, setConnectError] = useState("");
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
    if (!initial || wallet) void refresh();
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
  }, [wallet, refresh, initial]);

  useEffect(() => {
    if (!wallet) { setActivity([]); return; }
    const records = savedActivity(wallet.address);
    setActivity(records);
    const waiting = records.filter(r => ["Submitting", "Pending", "Unresolved"].includes(r.phase));
    if (!waiting.length) return;
    let active = true;
    import("@/lib/transactions").then(async ({ checkReceipt }) => {
      const updates = await Promise.all(waiting.map(async r => ({
        hash: r.hash, result: await checkReceipt(r.hash!, r.method).catch(() => null),
      })));
      if (!active) return;
      setActivity(list => list.map(r => {
        const update = updates.find(item => item.hash === r.hash);
        return update ? { ...r, ...(update.result ?? { phase: "Unresolved" as const }) } : r;
      }));
      if (updates.some(item => item.result?.phase === "Confirmed")) void refresh();
    });
    return () => { active = false; };
  }, [wallet, refresh]);

  useEffect(() => {
    if (receipt?.phase !== "Confirmed") return;
    const id = window.setTimeout(() => setReceipt(null), 14_000);
    return () => window.clearTimeout(id);
  }, [receipt]);

  useEffect(() => {
    if (!wallet || !activity.length) return;
    try { localStorage.setItem(historyKey(wallet.address), JSON.stringify(activity)); } catch {
      // Keep the in-memory receipt if browser storage is unavailable.
    }
  }, [activity, wallet]);

  async function connect(kind: Wallet["kind"]) {
    if (connecting.current || lock.current) return false;
    connecting.current = true;
    setConnection(kind === "demo" ? "Opening demo wallet…" : "Checking Freighter…");
    setConnectError("");
    try {
      const { connectWallet } = await import("@/lib/wallet");
      const connected = await connectWallet(kind, setConnection);
      setWallet(connected);
      return true;
    } catch (err) {
      setConnectError(errorText(err));
      return false;
    } finally {
      setConnection("");
      connecting.current = false;
    }
  }

  async function disconnect() {
    if (lock.current) return;
    (await import("@/lib/wallet")).disconnect();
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
    let record: Receipt = { label, phase: "Preparing", time: Date.now(), method: action.method };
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
      update(await execute(wallet, action, update));
      await refresh();
      return record.phase === "Confirmed";
    } catch (err) {
      update({ phase: "Failed", error: errorText(err) });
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
      const { checkReceipt } = await import("@/lib/transactions");
      const result = await checkReceipt(item.hash, item.method).catch(() => null);
      const updated: Receipt = { ...item, ...(result || { phase: "Unresolved", error: "Confirmation is not available yet." }) };
      setReceipt(updated);
      setActivity(list => list.map(r => r.hash === item.hash ? updated : r));
      if (result) await refresh();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return {
    vault, balances, wallet, refresh, refreshing, loadError, connect, disconnect, connection,
    connectError, clearConnectError: () => setConnectError(""), submit, busy, receipt, activity, recheck,
    dismiss: () => setReceipt(null),
  };
}
export type Elastic = ReturnType<typeof useElastic>;

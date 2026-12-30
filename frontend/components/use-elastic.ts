import { useCallback, useEffect, useRef, useState } from "react";
import { activeWalletKey, epochs, outcomes, WalletCanceled, type Action, type Balances, type Protocol, type Receipt, type Wallet } from "@/lib/model";
import { defaultVault, vaults, type VaultConfig, type VaultId } from "@/lib/vaults";
import { riskMintToken } from "@/lib/risk";
import type { PortfolioAccounts, RiskBalances } from "@/lib/portfolio";

export type RiskPools = Partial<Record<VaultId, RiskBalances | null>>;

function errorText(error: unknown) {
  if (error instanceof Error && error.message.length < 240) return error.message;
  return "Testnet didn’t respond. Refresh and try again.";
}

function historyKey(address: string, cfg: VaultConfig) {
  return "elastic.testnet.receipts." + cfg.contracts.elasticVault + "." + address;
}

function rawAmount(value: unknown) {
  return typeof value === "string" && /^\d{1,39}$/.test(value);
}

function savedActivity(address: string, cfg: VaultConfig): Receipt[] {
  try {
    const list = JSON.parse(localStorage.getItem(historyKey(address, cfg)) ?? "[]");
    if (!Array.isArray(list)) return [];
    return list.filter(r => r && typeof r.label === "string" && typeof r.method === "string" &&
      ["Submitting", "Pending", "Confirmed", "Unresolved", "Failed"].includes(r.phase) &&
      Number.isSafeInteger(r.time) && r.time > 0 && r.time < 8_640_000_000_000_000 &&
      typeof r.hash === "string" && /^[0-9a-f]{64}$/.test(r.hash) &&
      (r.outcome === undefined || [...outcomes, ...epochs].includes(r.outcome)) &&
      (r.error === undefined || typeof r.error === "string") &&
      (r.ledger === undefined || Number.isSafeInteger(r.ledger)) &&
      (r.recipient === undefined || typeof r.recipient === "string") &&
      (r.token === undefined || [...cfg.symbols, "eUSD", "weUSD", "sUSD", "xBASKET", "USDC"].includes(r.token)) &&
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
        r.claimsCreated.every((s: unknown) => cfg.symbols.some(symbol => symbol === s)))) &&
      (r.returned === undefined || (Array.isArray(r.returned) && [1, cfg.symbols.length].includes(r.returned.length) &&
        r.returned.every(rawAmount)))).slice(0, 30);
  } catch {
    return [];
  }
}

export function useElastic(initial: Protocol | null, cfg: VaultConfig = defaultVault, view = "Overview") {
  const cache = useRef<Map<VaultId, Protocol>>(
    new Map(initial ? [[initial.vaultId ?? defaultVault.id, initial]] : []),
  );
  const [singleVault, setVault] = useState<Protocol | null>(() => cache.current.get(cfg.id) ?? null);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [singleBalances, setBalances] = useState<Balances | null>(null);
  const [book, setBook] = useState<{ address: string; accounts: PortfolioAccounts }>();
  const [pools, setPools] = useState<{ address?: string; values: RiskPools }>();
  const [refreshing, setRefreshing] = useState(false);
  const [singleError, setLoadError] = useState("");
  const [connection, setConnection] = useState("");
  const [connectNotice, setConnectNotice] = useState<{ text: string; canceled: boolean }>();
  const [unfunded, setUnfunded] = useState<string>();
  const [session, setSession] = useState(0);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [activity, setActivity] = useState<Receipt[]>([]);
  const [activityKey, setActivityKey] = useState("");
  const lock = useRef(false);
  const request = useRef(0);
  const connecting = useRef(false);
  const prevVaultId = useRef<VaultId>(cfg.id);
  const browsing = view === "Vaults";
  const comparing = view === "RiskDirectory";
  // Selecting a different row in Portfolio must not start a second wallet read
  // or leave the trade editor paired with the preceding vault's balances.
  const scope = comparing || (view === "Portfolio" && wallet) ? null : cfg;
  const accounts = !scope && !comparing && wallet && book?.address === wallet.address ? book.accounts : undefined;
  const riskPools = comparing && pools?.address === wallet?.address ? pools?.values : undefined;
  const account = accounts?.[cfg.id];
  const vault = account?.vault ?? singleVault;
  const balances = scope ? singleBalances : account?.vault ? account.balances : null;
  const loadError = scope ? singleError : accounts && !balances ? "Couldn’t read " + cfg.name + " balances." : "";

  // When switching between live vaults, swap immediately to any cached snapshot
  // and clear stale balances/receipts from the previous vault.
  useEffect(() => {
    if (prevVaultId.current === cfg.id) return;
    prevVaultId.current = cfg.id;
    setVault(cache.current.get(cfg.id) ?? null);
    setBalances(null);
    setLoadError("");
    setReceipt(null);
  }, [cfg.id]);

  // A detail page can open before its next refresh completes. Seed its controls
  // with the same pair of vault and wallet snapshots used for the selected row.
  useEffect(() => {
    if (!account) return;
    if (account.vault) setVault(account.vault);
    setBalances(account.vault ? account.balances : null);
    setLoadError(loadError);
  }, [account, loadError]);

  const refresh = useCallback(async () => {
    const generation = ++request.current;
    setRefreshing(true);
    try {
      const { readBalances, readProtocol, readPortfolio, readRisk } = await import("@/lib/read");
      if (comparing) {
        // The two public pool reads also return positions when connected. Render
        // each as it arrives so one slow pool never locks the other vault.
        const address = wallet?.address;
        await Promise.all(vaults.map(async config => {
          const result = await readRisk(address, config).catch(() => null);
          if (request.current !== generation) return;
          setPools(previous => ({
            address,
            values: { ...(previous?.address === address ? previous?.values : {}), [config.id]: result },
          }));
        }));
        return;
      }
      if (!scope) {
        if (!wallet) return;
        const accounts = await readPortfolio(wallet.address);
        if (request.current !== generation) return;
        for (const { id } of vaults) {
          const snapshot = accounts[id]?.vault;
          if (snapshot) cache.current.set(id, snapshot);
        }
        setBook({ address: wallet.address, accounts });
        return;
      }
      const [protocol, account] = await Promise.allSettled([
        readProtocol(true, scope),
        wallet ? readBalances(wallet.address, scope) : Promise.resolve(null),
      ]);
      if (request.current !== generation) return;
      if (protocol.status === "fulfilled") {
        cache.current.set(scope.id, protocol.value);
        setVault(protocol.value);
      }
      setBalances(protocol.status === "fulfilled" && account.status === "fulfilled" ? account.value : null);
      if (protocol.status === "rejected") {
        setLoadError("Can’t refresh the vault. Any visible prices are from the previous update.");
      } else if (account.status === "rejected") {
        setLoadError("Couldn’t load your balances. Retry to trade.");
      } else setLoadError("");
    } catch {
      if (request.current === generation) {
        if (comparing) setPools({ address: wallet?.address, values: Object.fromEntries(vaults.map(v => [v.id, null])) });
        else if (!scope && wallet) setBook({ address: wallet.address, accounts: {} });
        setBalances(null);
        setLoadError("Couldn’t load Testnet data. Check your connection.");
      }
    } finally {
      if (request.current === generation) setRefreshing(false);
    }
  }, [wallet, scope, comparing]);

  // A receipt may settle after navigation. Refresh the view that is now open.
  const latestRefresh = useRef(refresh);
  useEffect(() => { latestRefresh.current = refresh; }, [refresh]);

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
    if (scope || comparing) setBook(undefined);
    if (!comparing) setPools(undefined);
    // The directory only needs public totals. Keep connected wallets up to date.
    if (browsing && !wallet) {
      setRefreshing(false);
      return;
    }
    const hasInitial = scope?.id === (initial?.vaultId ?? defaultVault.id) && !!initial;
    if (!hasInitial || wallet || session) void refresh();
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
  }, [wallet, refresh, initial, session, scope, browsing, comparing]);

  useEffect(() => {
    if (!wallet) { setActivity([]); setActivityKey(""); return; }
    const records = savedActivity(wallet.address, cfg);
    setActivityKey(historyKey(wallet.address, cfg));
    setActivity(records);
    const waiting = records.filter(r => ["Submitting", "Pending", "Unresolved"].includes(r.phase));
    if (!waiting.length) return;
    const latest = waiting[0];
    setReceipt({ ...latest, phase: "Pending", error: undefined });
    let active = true;
    const api = import("@/lib/transactions");
    for (const item of waiting) {
      void api.then(({ checkReceipt }) => checkReceipt(item.hash!, item.method, wallet.address, cfg))
        .catch(() => null).then(result => {
          if (!active) return;
          const merge = (r: Receipt): Receipt => {
            if (r.hash !== item.hash || r.phase === "Confirmed" || r.phase === "Failed") return r;
            return { ...r, ...(result ?? { phase: "Unresolved" }) };
          };
          setActivity(list => list.map(merge));
          setReceipt(current => current && merge(current));
          if (result?.phase === "Confirmed") void latestRefresh.current();
        });
    }
    return () => { active = false; };
  }, [wallet, cfg]);

  useEffect(() => {
    // The previous vault's records are still in state on the first render after a switch.
    if (!wallet || !activity.length || activityKey !== historyKey(wallet.address, cfg)) return;
    try { localStorage.setItem(activityKey, JSON.stringify(activity)); } catch {
      // Keep the in-memory receipt if browser storage is unavailable.
    }
  }, [activity, activityKey, wallet, cfg]);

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
        .then(api => api.readPositionBalance(wallet.address, position, cfg)).catch(() => undefined) : undefined;
      const before = snapshot();
      const result = await execute(wallet, action, update, cfg);
      update(result);
      const refreshed = latestRefresh.current();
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
      void latestRefresh.current();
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
        api.checkReceipt(item.hash!, item.method, wallet?.address, cfg)).catch(() => null);
      const updated: Receipt = { ...item, ...(result || { phase: "Unresolved", error: "Confirmation is not available yet." }) };
      setReceipt(current => current?.hash === updated.hash ? updated : current);
      setActivity(list => list.map(r => r.hash === item.hash ? updated : r));
      if (result) await latestRefresh.current();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const activeVaultData = vault && (!vault.vaultId || vault.vaultId === cfg.id) ? vault : null;

  return {
    vault: activeVaultData, balances: activeVaultData ? balances : null, accounts, riskPools,
    wallet, session, refresh, refreshing, loadError, connect, disconnect, connection,
    connectNotice, unfunded, clearConnectError, submit, busy, receipt, recheck,
    activity: wallet && activityKey === historyKey(wallet.address, cfg) ? activity : [],
    dismiss: () => setReceipt(null),
  };
}
export type Elastic = ReturnType<typeof useElastic>;

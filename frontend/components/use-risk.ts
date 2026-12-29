import { useEffect, useState } from "react";
import type { TradeContext } from "@/lib/model";
import type { readRisk } from "@/lib/read";

type RiskState = Awaited<ReturnType<typeof readRisk>>;

export function useRisk({ wallet, vault, balances, busy }: TradeContext, enabled = true) {
  const address = wallet?.address;
  const [data, setData] = useState<Pick<TradeContext, "vault" | "balances"> & { user?: string; state: RiskState }>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) {
      setData(undefined);
      setFailed(false);
      return;
    }
    if (busy) return;
    let current = true;
    setLoading(true);
    import("@/lib/read").then(({ readRisk }) => readRisk(address)).then(result => {
      if (current) { setData({ user: address, vault, balances, state: result }); setFailed(false); }
    }).catch(() => { if (current) setFailed(true); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [address, vault, balances, attempt, busy, enabled]);
  const snapshot = enabled && !failed && data?.user === address ? data : undefined;
  return {
    failed, loading, retry: () => setAttempt(n => n + 1),
    state: snapshot?.state, snapshot,
  };
}

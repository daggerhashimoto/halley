import { useEffect, useState } from "react";
import { symbols, type Outcome, type Receipt, type Shock, type TradeContext } from "@/lib/model";
import type { Reading } from "@/lib/read";
import { formatUnits as fmt, money, USD, utc } from "@/lib/units";
import { Coin, ExplorerLink, Icon, Status } from "./ui";

const shocks = [
  { method: "fx_carry_tick", name: "FX carry", detail: "tCETES bond yield", icon: "bank", bps: 100 },
  { method: "equity_rally", name: "Equity rally", detail: "tAAPL and tNVDA", icon: "up", bps: 500 },
  { method: "equity_crash", name: "Equity crash", detail: "tAAPL and tNVDA", icon: "crash", bps: 2500 },
] as const;

const previewText = {
  Applied: "The vault would accept the new prices.",
  Partial: "The vault would carry forward at least one stale price.",
  Tripped: "The breaker would freeze prices and save a pending snapshot.",
};

function Move({ bps, down }: { bps: number; down: boolean }) {
  return <strong className={down ? "negative" : "positive"}>{down ? "−" : "+"}{(bps / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%</strong>;
}

export function Simulator({ context, details, last }: {
  context: TradeContext; details: () => void; last?: Receipt;
}) {
  const { vault, wallet, balances, busy, submit, connect } = context;
  const [method, choose] = useState<Shock>("fx_carry_tick");
  const [input, setInput] = useState("100");
  const [market, setMarket] = useState<Reading[] | null>(null);
  const [preview, setPreview] = useState<Outcome | null>(null);
  const [error, setError] = useState(false);
  const bps = Number(input);
  const down = method === "equity_crash";
  const valid = Number.isInteger(bps) && bps >= 1 && bps <= 9900;
  const shock = shocks.find(s => s.method === method)!;
  const sync = last?.method === "sync_rebase";
  const disabled = busy || (!!wallet && !balances);

  useEffect(() => {
    let current = true;
    import("@/lib/read").then(({ readMarket, previewSync }) =>
      Promise.all([readMarket(), previewSync().catch(() => null)]),
    ).then(([list, outcome]) => {
      if (current) { setMarket(list); setPreview(outcome); setError(false); }
    }).catch(() => { if (current) { setMarket(null); setPreview(null); setError(true); } });
    return () => { current = false; };
  }, [vault.ledger, last?.hash]);

  return <div className="workspace sim-grid">
    <section className="card inset shocks">
      <div className="section-title"><h2>Market simulator</h2><Icon name="pulse" size={23} /></div>
      <p className="help intro">Shocks compound on the shared Testnet oracle. Apply a shock, then sync to see how the vault responds.</p>
      <div className="scenarios" role="group" aria-label="Market shock">
        {shocks.map(s => <button key={s.method} aria-pressed={s.method === method}
          onClick={() => { choose(s.method); setInput(String(s.bps)); }}>
          <Icon name={s.icon} size={20} />
          <span>{s.name}<small>{s.detail}</small></span>
          <Move bps={s.method === method && valid ? bps : s.bps} down={s.method === "equity_crash"} />
        </button>)}
      </div>
      <label className="stepper bps">Shock size
        <span><input type="text" inputMode="numeric" maxLength={4} aria-label="Shock size in basis points"
          value={input} onChange={e => { if (/^\d*$/.test(e.target.value)) setInput(e.target.value); }} /> bps</span>
      </label>
      {!valid && <p className="field-error">Choose 1 to 9,900 basis points.</p>}
      {down && <p className="help">A 25% crash from normal prices trips the breaker on sync. Prices stay frozen until the vault accepts a reading.</p>}
      <button className="primary large" disabled={disabled || !valid} onClick={() => wallet
        ? void submit({ method, bps }, shock.name + " " + (down ? "−" : "+") + input + " bps") : connect()}>
        {wallet ? "Apply " + (method === "fx_carry_tick" ? shock.name : shock.name.toLowerCase()) : "Connect wallet"}
      </button>
      <button className="link reset-shocks" disabled={disabled} onClick={() => wallet
        ? void submit({ method: "demo_reset" }, "Reset shocks") : connect()}>
        <Icon name="history" size={16} />Reset shocks
      </button>
    </section>
    <section className="card inset rebase">
      <div className="section-title"><h2>Rebase</h2><Status value={vault.status} /></div>
      <p className="help intro">Compare accepted prices with the latest oracle readings. A sync checks freshness, medians and price limits before updating the vault.</p>
      <table className="market-table">
        <thead><tr><th>Asset</th><th>Accepted</th><th>Latest oracle</th></tr></thead>
        <tbody>{vault.basket.map((asset, i) => {
          const sample = market?.[i];
          return <tr key={asset.token}>
            <th scope="row"><span className="token-name"><Coin symbol={symbols[i]} size={28} />{symbols[i]}</span></th>
            <td title={utc(asset.price_obs_ts)}>{money(asset.price_usd, USD)}</td>
            <td title={sample ? utc(sample.timestamp) : ""}>
              {sample ? "$" + fmt(sample.price, 14, 7, 7) : market || error ? "Unavailable" : <span className="skeleton line" />}
            </td>
          </tr>;
        })}</tbody>
      </table>
      {preview && <p className="help sync-preview">
        <strong>Sync preview</strong> {previewText[preview]}
      </p>}
      {balances && <p className="help personal-rebase">Your balance is {fmt(balances.eusd)} eUSD. Your weUSD is backed by {fmt(balances.underlying)} eUSD.</p>}
      {vault.pending && <div className="notice warning">
        <span>Pending NAV {money(vault.pending.new_nav)}</span>
        <button className="link" onClick={details}>Review prices<Icon name="right" size={14} /></button>
      </div>}
      {last && <div className="last-sync">
        <span>{sync ? "Last sync outcome · " + (last.outcome ?? "Confirmed") : last.label + " confirmed. Sync to update prices."}</span>
        {last.hash && <ExplorerLink id={last.hash} type="tx">Receipt</ExplorerLink>}
      </div>}
      <button className="primary large" disabled={disabled}
        onClick={() => wallet ? void submit({ method: "sync_rebase" }, "Sync rebase") : connect()}>
        <Icon name="sync" size={17} />Sync rebase
      </button>
    </section>
  </div>;
}

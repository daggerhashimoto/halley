import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from "react";
import { assets, explorer, symbols, type SymbolName, type Protocol } from "@/lib/model";
import { shortId } from "@/lib/units";

const paths = {
  wallet: "M19 8V5a1 1 0 0 0-1.2-1L5 6.3A2.4 2.4 0 0 0 3 8.7V18a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2H5.5M21 12h-4a2 2 0 0 0 0 4h4M17.5 14h.1",
  history: "M3.5 11a8.7 8.7 0 1 1 2.1 7M3.5 5.7v5.4h5.3M12 7.5V12l3 2",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  external: "M6 18 18 6M7 6h11v11",
  right: "m9 6 6 6-6 6",
  down: "m6 9 6 6 6-6",
  vertical: "M12 4v16m-6-6 6 6 6-6",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 4v-4m0-4h.01",
  sync: "M3.5 10a8.6 8.6 0 0 1 14.9-3.7L21 9m0-5v5h-5m4.5 5a8.6 8.6 0 0 1-14.9 3.7L3 15m5 0H3v5",
  exchange: "M3 8h17m-4-4 4 4-4 4M21 16H4m4-4-4 4 4 4",
  switch: "M8 20V4L4 8m4-4 4 4m4-4v16l-4-4m4 4 4-4",
  close: "m6 6 12 12M18 6 6 18",
  check: "m4.5 12 5 5 10-10",
  copy: "M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM15 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2",
  caution: "M12 9v4m0 3h.01M10.4 4.7 2.7 18a1.8 1.8 0 0 0 1.6 2.6h15.4a1.8 1.8 0 0 0 1.6-2.6L13.6 4.7a1.85 1.85 0 0 0-3.2 0Z",
  faucet: "M3 9h5c1-2 5-2 6 0h2a5 5 0 0 1 5 5v1h-5v-1a1 1 0 0 0-1-1h-1c-1 2-5 2-6 0H3M3 6v10m8-9V4M7 4h8m3.5 13.6c-.5.9-1.4 1.5-1.4 2.4a1.4 1.4 0 0 0 2.8 0c0-.9-.9-1.5-1.4-2.4Z",
  send: "m3 11 18-8-8 18-2-8-8-2Zm8 2L21 3",
  star: "M4 12a8 8 0 0 1 14.6-4.5M20 12a8 8 0 0 1-14.6 4.5M2 13 22 3M2 21 22 11",
  pulse: "M2 12h5l3-9 4 18 3-9h5",
  up: "m3 17 6-6 4 4 8-9m-6 0h6v6",
  crash: "m3 7 6 6 4-4 8 9m-6 0h6v-6",
  bank: "m3 9 9-6 9 6H3Zm2 3v6m4.6-6v6m4.8-6v6m4.6-6v6m-16 3h18",
  globe: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18m-9-9c-5 5-5 13 0 18m0-18c5 5 5 13 0 18",
  basket: "M3 10h18l-2 10H5L3 10Zm4 0 4-6m6 6-4-6m-4 9v4m6-4v4",
  logout: "M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m-1-8h12m-5-5 5 5-5 5",
  layers: "m2 8 10-5 10 5-10 5L2 8Zm0 4 10 5 10-5M2 16l10 5 10-5",
  plus: "M5 12h14M12 5v14",
  minus: "M5 12h14",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3.5 2",
};

export function Icon({ name, size = 18, className }: { name: keyof typeof paths; size?: number; className?: string }) {
  return <svg aria-hidden="true" className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

export function Mark({ size = 34 }: { size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 36 36" fill="currentColor">
    <path d="M8.5 3H35l-7.5 7.5H1zm0 11.25H30l-7.5 7.5H1zm0 11.25H35L27.5 33H1z" />
  </svg>;
}

export function Coin({ symbol, size = 34 }: { symbol: SymbolName | "eUSD" | "weUSD" | "Shares"; size?: number }) {
  const isAsset = symbol in assets;
  const color = isAsset ? assets[symbol as SymbolName].color : symbol === "weUSD" ? "#233b36" : "#117856";
  const stable = symbol === "tUSDC" || symbol === "tEURC";
  return <span className={"coin coin-" + symbol} aria-hidden="true" style={{ "--coin": color, "--size": size + "px" } as CSSProperties}>
    {stable && <svg viewBox="0 0 32 32" width="100%" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round">
      <path d="M12 5.7a11 11 0 0 0 0 20.6m8 0a11 11 0 0 0 0-20.6" />
      {symbol === "tUSDC"
        ? <path strokeWidth="1.95" d="M19.7 12.6c-1-3.7-7.4-3.1-7.4.5 0 4.3 7.6 1.3 7.6 5.8 0 3.7-6.9 4.3-7.9.3M16 8.5v1.7m0 11.5v1.8" />
        : <path strokeWidth="1.9" d="M20.1 11a5.1 5.1 0 0 0-3-1c-5.9 0-6.4 12 .1 12a5 5 0 0 0 3-1.1m-9.6-6.6h7.1m-7.1 3.4h6.7" />}
    </svg>}
    {symbol === "tCETES" && <Icon name="bank" size={size * 0.64} />}
    {(symbol === "tAAPL" || symbol === "tNVDA") && <span className="brand-glyph" />}
    {!isAsset && (symbol === "Shares" ? <Icon name="layers" size={size * 0.63} /> : <Mark size={size * 0.59} />)}
  </span>;
}

export function Coins() {
  return <span className="coin-stack">{symbols.map(s => <Coin key={s} symbol={s} size={28} />)}</span>;
}

export function Status({ value }: { value: Protocol["status"] }) {
  return <span className={"status " + (value === "Live" ? "good" : "warning")}>
    <i className="dot" />{value === "CircuitBreakerTripped" ? "Breaker tripped" : value}
  </span>;
}

export function Panel({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === dialog.current) close(); }}>
    <div className="panel">
      <div className="section-title"><h2 id={heading}>{title}</h2>
        <button className="icon-button" onClick={close} aria-label="Close"><Icon name="close" size={21} /></button>
      </div>
      {children}
    </div>
  </dialog>;
}

export function Details({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="details">{rows.map(([name, value]) =>
    <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

export function ExplorerLink({ id, type = "contract", children }: {
  id: string; type?: "account" | "contract" | "tx"; children?: ReactNode;
}) {
  return <a className="link" href={explorer + "/" + type + "/" + id} rel="noreferrer" target="_blank">
    {children ?? shortId(id)}<Icon name="external" size={15} />
  </a>;
}

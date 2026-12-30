import { useEffect, useId, useRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { Token, Coin as Medal, TokenArt } from "@/velorum/marks";
import { NoiseBackground } from "@/velorum/components/ui/stock";
import { GlowingEffect } from "@/velorum/components/ui/atelier";
import { explorer, type SymbolName, type Protocol } from "@/lib/model";
import { shortId } from "@/lib/units";

const paths = {
  edit: "M14 7l3 3M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15l-1 5Z",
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
  zap: "M13 2 4 14h7l-1 8 9-12h-7l1-8Z",
};

export function Icon({ name, size = 18, className }: { name: keyof typeof paths; size?: number; className?: string }) {
  return <svg aria-hidden="true" className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

export function Coin({ symbol, size = 34 }: { symbol: SymbolName | "eUSD" | "weUSD" | "Shares" | "sUSD" | "sUSD shares" | "xBASKET" | "USDC"; size?: number }) {
  if (symbol === "sUSD" || symbol === "sUSD shares" || symbol === "xBASKET") {
    const token = symbol === "sUSD shares" ? "sUSD" : symbol;
    return <span className="tranche-coin" data-token={token}
      style={{ width: size, height: size }} aria-hidden="true">
      <TokenArt symbol={token} />
    </span>;
  }
  if (symbol === "eUSD" || symbol === "Shares" || symbol === "weUSD") {
    return <Medal wrapped={symbol === "weUSD"} size={size} />;
  }
  return <Token symbol={symbol} size={size} />;
}

export function Ticket({ title, children, className = "" }: { title: string; children: ReactNode; className?: string }) {
  return <section className={className ? "ticket " + className : "ticket"} aria-label={title}>
    <NoiseBackground />
    <GlowingEffect />
    {children}
  </section>;
}

export function Primary({ children, type = "button", ...props }: ComponentPropsWithoutRef<"button">) {
  return <button {...props} type={type} className="primary large">
    <svg aria-hidden="true" className="moving-border" width="100%" height="100%">
      <rect x=".75" y=".75" width="100%" height="100%" pathLength="100" rx="13" ry="13"
        fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="8 92" />
    </svg>
    {children}
  </button>;
}

export function Status({ value }: { value: Protocol["status"] }) {
  return <span className={"status " + (value === "Live" ? "good" : "warning")}>
    <i className="dot" />{value === "CircuitBreakerTripped" ? "Breaker tripped" : value}
  </span>;
}

export function Panel({ title, children, close, back }: {
  title: string; children: ReactNode; close: () => void; back?: { label: string; go: () => void };
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const node = dialog.current!;
    const opener = document.activeElement;
    node.showModal();
    return () => {
      node.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={dialog} aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === dialog.current) close(); }}>
    <div className="panel">
      <div className="section-title"><h2 id={heading} className={back ? "sr-only" : undefined}>{title}</h2>
        {back && <button className="link panel-back" aria-label={"Back to " + back.label.toLowerCase()} onClick={back.go}>
          <Icon name="arrow" />{back.label}
        </button>}
        <button type="button" className="icon-button" onClick={close} aria-label="Close"><Icon name="close" size={21} /></button>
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

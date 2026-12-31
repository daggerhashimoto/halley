import type { ReactNode } from "react";
import { Icon } from "@/velorum/icons";

export function Ticker({ symbol, asset = false }: { symbol: string; asset?: boolean }) {
  return <span className="docs-ticker">
    <img src={"/tokens/velorum/" + symbol + ".svg"} width="23" height="23" alt="" data-asset={asset} />
    {symbol}
  </span>;
}

export function Note({ children }: { children: ReactNode }) {
  return <div className="docs-note"><Icon name="info" size={19} /><p>{children}</p></div>;
}

export function AppLink({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} className="docs-app-link">{children} <Icon name="diagonal" size={16} /></a>;
}

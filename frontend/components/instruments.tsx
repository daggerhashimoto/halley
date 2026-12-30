import { useId, type CSSProperties, type ReactNode } from "react";
import { NumberFlow } from "@/velorum/components/ui/atelier";
import { type Protocol } from "@/lib/model";
import { vaultPalette } from "@/lib/vaults";
import { basketValue, tokenValue, dollarValue, formatUnits, quantity, money, weight } from "@/lib/units";
import { useVault } from "./vault-context";
import { Coin, Icon } from "./ui";

export function Pair({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <div className="pair"><span>{label}</span><b>{children}</b></div>;
}

export function ReceiptAmount({ amount, unit, label }: { amount?: string; unit: string; label?: string }) {
  return <h3 className="receipt-value" aria-label={label}>
    {amount && <><b style={{ "--characters": amount.length } as CSSProperties}>{amount}</b>{" "}</>}
    <span>{unit}</span>
  </h3>;
}

export function Delta({ from, to }: { from: string; to: string }) {
  return <span className="delta">
    <span>{from}</span><Icon name="arrow" size={16} /><span className="sr-only">to</span>
    <NumberFlow value={to} />
  </span>;
}

export function Scale({ label, value, change, range }: {
  label: string; value: number; change: (n: number) => void; range: number;
}) {
  const id = useId();
  const percent = (p: number) => (p > 0 ? "+" : p < 0 ? "−" : "") + Math.abs(p) + "%";
  return <div className="scale">
    <div className="line">
      <label htmlFor={id}>{label}</label>
      <output htmlFor={id} className={value < 0 ? "loss" : value > 0 ? "gain" : ""}>{percent(value)}</output>
    </div>
    <div className="engraving" style={{ "--point": (50 + value / range * 50) + "%", "--origin": "50%" } as CSSProperties}>
      <div className="marks" aria-hidden="true">
        {Array.from({ length: 61 }, (_, i) => <i key={i} style={{ height: i % 10 === 0 ? 15 : i % 5 === 0 ? 11 : 6 }} />)}
      </div>
      <div className="gauge"><i /></div>
      <span className="needle" aria-hidden="true" />
      <input id={id} type="range" min={-range} max={range} value={value} aria-valuetext={percent(value)}
        onChange={e => change(Number(e.target.value))} />
    </div>
    <div className="line scale-ends">
      <button type="button" onClick={() => change(-range)}>{percent(-range)}</button>
      <button type="button" onClick={() => change(0)}>Reset</button>
      <button type="button" onClick={() => change(range)}>{percent(range)}</button>
    </div>
  </div>;
}

export function PrecisionToggle({ exact, setExact }: { exact: boolean; setExact: (next: boolean) => void }) {
  return <button type="button" className="link precision-toggle" onClick={() => setExact(!exact)}>
    {exact ? "Show rounded amounts" : "Show exact amounts"}
  </button>;
}

export function Breakdown({ amounts, vault, label, exact = false }: {
  amounts: bigint[] | undefined; vault: Protocol; label: string; exact?: boolean;
}) {
  const cfg = useVault();
  const fmt = exact ? formatUnits : quantity;
  const total = amounts && basketValue(amounts, vault.basket);
  return <div className="breakdown-wrap" data-exact={exact}><table className="breakdown" aria-label={label}>
    <thead><tr><th>Asset</th><th>Units</th><th>Value</th></tr></thead>
    <tbody>{cfg.symbols.map((symbol, i) => {
      const value = amounts && tokenValue(amounts[i], vault.basket[i]);
      return <tr key={symbol}>
        <th scope="row"><span className="token-name"><Coin symbol={symbol} size={26} />{symbol}</span></th>
        <td title={amounts && formatUnits(amounts[i], vault.basket[i].token_decimals)}>{amounts ? fmt(amounts[i], vault.basket[i].token_decimals) : "—"}</td>
        <td title={value === undefined ? undefined : money(value, 7)}>{value === undefined ? "—" : dollarValue(value)}</td>
      </tr>;
    })}</tbody>
    <tfoot><tr><th scope="row" colSpan={2}>{label}</th><td>{total === undefined ? "—" : dollarValue(total)}</td></tr></tfoot>
  </table></div>;
}

export function Allocation({ vault }: { vault: Protocol }) {
  const colors = vaultPalette(useVault());
  const total = vault.basket.reduce((sum, row) => sum + row.value_usd, 0n);
  return <div className="bar-map" aria-hidden="true">{vault.basket.map((row, i) =>
    <i key={row.token} style={{ flex: weight(row.value_usd, total), background: colors[i] }} />)}</div>;
}

// The concentric dial gives each view a distinct center. Only the colored arcs encode data.
export function Orrery({ children, portion }: { children: ReactNode; portion?: number }) {
  return <div className="orrery" aria-hidden="true">
    <svg viewBox="0 0 340 260" fill="none" stroke="currentColor">
      <g>
        <circle cx="170" cy="130" r="120" strokeDasharray="1 7" opacity=".58" />
        <circle cx="170" cy="130" r="111" opacity=".32" />
        {Array.from({ length: 72 }, (_, i) => <path key={i}
          transform={"rotate(" + (i * 5) + " 170 130)"} opacity={i % 3 === 0 ? ".84" : ".42"}
          d={"M170 19v" + (i % 9 === 0 ? 11 : i % 3 === 0 ? 7 : 3)} />)}
      </g>
      <ellipse cx="170" cy="130" rx="174" ry="51" transform="rotate(-24 170 130)" opacity=".62" />
      <ellipse cx="170" cy="130" rx="157" ry="43" transform="rotate(26 170 130)" stroke="#9bbfff" opacity=".56" />
      <path d="M170 5v250M44 130h252" strokeDasharray="2 5" opacity=".47" />
      {portion !== undefined && <g transform="rotate(-90 170 130)" strokeWidth="7">
        <circle cx="170" cy="130" r="87" stroke="var(--junior)" />
        <circle cx="170" cy="130" r="87" stroke="var(--senior)" pathLength="100" strokeDasharray={portion + " 100"} />
      </g>}
    </svg>
    {children}
  </div>;
}

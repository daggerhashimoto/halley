import type { PriceRule } from "@/lib/read";
import type { PriceBreach } from "@/lib/model";
import { priceBreaches } from "@/lib/simulation";
import { formatUnits } from "@/lib/units";
import { useVault } from "./vault-context";
import { Coin } from "./ui";

export function PriceLimits({ accepted, prices, rules, estimate = false }: {
  accepted: bigint[]; prices: (bigint | null)[]; rules: PriceRule[]; estimate?: boolean;
}) {
  const cfg = useVault();
  return <PriceMoves moves={priceBreaches(accepted, prices, rules, cfg)} estimate={estimate} />;
}

export function PriceMoves({ moves, estimate = false }: { moves: PriceBreach[]; estimate?: boolean }) {
  if (!moves.length) return null;
  return <div className="price-limits">
    <strong>{estimate ? "This edit could pause deposits" : "Moves beyond the vault limits"}</strong>
    <ul>
      {moves.map(({ symbol, bps, limit, outside }) => <li key={symbol}>
        <span className="token-name"><Coin symbol={symbol} size={24} />{symbol}</span>
        <b>{bps > 0n && "+"}{formatUnits(bps, 2)}%</b>
        <span>{outside ? "Outside range" : formatUnits(limit, 2) + "% limit"}</span>
      </li>)}
    </ul>
    <p>{estimate ? "Estimated from the latest quotes. The vault checks the total move since the last accepted prices." :
      "Each change compares the pending price with the last accepted price."}</p>
  </div>;
}

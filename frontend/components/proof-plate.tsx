import type { ProofTopic } from "@/lib/proof-guide";
import { tokenArtSrc } from "@/velorum/marks";
import { useVault } from "./vault-context";

// Keep the asset relationships readable independently of the artwork.
export function ProofPlate({ topic }: { topic: ProofTopic }) {
  const cfg = useVault();
  const { eUSD, weUSD, sUSD, xBASKET } = cfg.tokens;
  const descriptions: Record<ProofTopic, string> = {
    Vault: `${eUSD} and its four basket assets, ${cfg.symbols.join(", ")}`,
    Wrap: `${eUSD} shares can be wrapped into ${weUSD} and unwrapped again.`,
    Tranches: `${weUSD} backs the ${sUSD} and ${xBASKET} positions.`,
    Prices: "The vault checks a price for each of the four basket assets.",
  };
  const split = topic === "Tranches";
  const wrap = topic === "Wrap";
  return <svg className="proof-plate" viewBox="0 0 420 144" role="img" aria-label={descriptions[topic]} fill="none">
    {wrap ? <>
      <image href={tokenArtSrc(eUSD)} x="57" y="22" width="100" height="100" />
      <path d="M184 65H236L228 57M236 79H184L192 87" stroke="var(--accent)" strokeWidth="2" />
      <image href={tokenArtSrc(weUSD)} x="263" y="22" width="100" height="100" />
    </> : split ? <>
      <image href={tokenArtSrc(weUSD)} x="27" y="22" width="100" height="100" />
      <path d="M154 72H210V36H280M210 72V108H280" stroke="var(--accent)" strokeWidth="1.6" />
      <image href={tokenArtSrc(sUSD)} x="317" y="6" width="60" height="60" />
      <image href={tokenArtSrc(xBASKET)} x="317" y="78" width="60" height="60" />
    </> : <>
      {cfg.symbols.map((symbol, index) => <g key={symbol} transform={`translate(${index * 54 + 23} 72)`}>
        <image className="proof-asset" href={tokenArtSrc(symbol)} x="-19" y="-19" width="38" height="38" />
      </g>)}
      <path d="M222 72H262L254 64M262 72L254 80" stroke="var(--accent)" strokeWidth="2" />
      {topic === "Vault" ? <image href={tokenArtSrc(eUSD)} x="297" y="22" width="100" height="100" /> :
        <g transform="translate(348 72)" stroke="var(--ink)" strokeWidth="2">
          <circle r="44" />
          <path d="M0-35v6M35 0h-6M0 35v-6M-35 0h6" />
          <path d="M0-22V0L16 10" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
        </g>}
    </>}
  </svg>;
}

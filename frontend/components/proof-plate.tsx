import { useId } from "react";
import { symbols } from "@/lib/model";
import type { ProofTopic } from "@/lib/proof-guide";

const descriptions: Record<ProofTopic, string> = {
  Vault: "eUSD and its four basket assets, " + symbols.join(", "),
  Wrap: "eUSD shares can be wrapped into weUSD and unwrapped again.",
  "Risk split": "weUSD backs the sUSD and xBASKET positions.",
  Prices: "The vault checks a price for each of the four basket assets.",
};

// The same graduated dial carries the token marks across all four subjects.
export function ProofPlate({ topic }: { topic: ProofTopic }) {
  const id = useId();
  const gold = "url(#" + id + "-metal)";
  const ink = "url(#" + id + "-ink)";
  function coin(symbol: string, x: number, y: number, r: number) {
    const seal = symbol === "xBASKET" || symbol === "sUSD";
    const size = seal ? r * 2.34 : r * 1.54;
    return <g key={symbol} transform={"translate(" + x + " " + y + ")"}>
      {!seal && <>
        <circle r={r} fill={ink} stroke={gold} strokeWidth=".95" />
        <circle r={r - 3.2} stroke={gold} opacity=".48" strokeWidth=".6" />
        {r > 22 && <circle r={r - 6} stroke={gold} opacity=".72" strokeDasharray=".6 2.25" strokeWidth="1.8" />}
      </>}
      <image href={"/tokens/velorum/" + symbol + (seal ? "-seal" : "") + ".svg"}
        x={-size / 2} y={-size / 2} width={size} height={size} />
    </g>;
  }
  return <svg className="proof-plate" viewBox="0 0 420 158" role="img" aria-label={descriptions[topic]} fill="none">
    <defs>
      <linearGradient id={id + "-metal"} x1="0" y1="0" x2=".86" y2="1">
        <stop stopColor="#f1b468" /><stop offset=".33" stopColor="#ffedb5" />
        <stop offset=".62" stopColor="#a56d37" /><stop offset="1" stopColor="#ffe6b1" />
      </linearGradient>
      <radialGradient id={id + "-ink"} cx=".35" cy="0" r="1">
        <stop stopColor="#273a5e" /><stop offset="1" stopColor="#080e1c" />
      </radialGradient>
      <path id={id + "-star"} d="M0 -8Q.8 -1 7 0Q1 1 0 8Q-1 1 -7 0Q-1 -1 0 -8" fill="#ffdc98" />
    </defs>
    <g transform="translate(210 79)">
      <g stroke={gold} strokeWidth=".7">
        <ellipse rx="184" ry="42" transform="rotate(-8)" opacity=".55" />
        <ellipse rx="184" ry="42" transform="rotate(8)" opacity=".66" />
        <ellipse rx="200" ry="30" opacity=".7" strokeDasharray="1 4.5" />
        <circle r="70" opacity=".58" strokeDasharray="1 4.5" />
        <circle r="62" opacity=".55" />
        <circle r="57.2" strokeWidth="3.4" strokeDasharray=".72 2.275" />
        <circle r="51" opacity=".66" />
        <path d="M-203 0H203M0-77V77" opacity=".44" />
      </g>
      <g className="proof-gleam">
        <use href={"#" + id + "-star"} x="-138" y="-46" />
        <use href={"#" + id + "-star"} x="140" y="45" />
        <use href={"#" + id + "-star"} x="0" y="-62" />
      </g>
      <g fill="#ffe2a7">
        <circle cx="-82" cy="45" r="2" /><circle cx="91" cy="-47" r="2" />
        <circle cx="0" cy="62" r="2" /><circle cx="-195" r="1.8" /><circle cx="195" r="1.8" />
      </g>
      {topic === "Wrap" ? <>
        {coin("eUSD", -86, 0, 42)}{coin("weUSD", 86, 0, 42)}
        <path d="M-21-6H21L13-14M21 6H-21L-13 14" stroke="#ffdfaa" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
      </> : topic === "Risk split" ? <>
        {coin("sUSD", -119, 0, 37)}{coin("xBASKET", 119, 0, 37)}{coin("weUSD", 0, 0, 43)}
      </> : <>
        {coin(symbols[0], -156, 2, 18)}{coin(symbols[1], -95, 27, 18)}
        {coin(symbols[2], 95, -27, 18)}{coin(symbols[3], 156, -2, 18)}
        {topic === "Vault" ? coin("eUSD", 0, 0, 43) : <g>
          <circle r="43" fill={ink} stroke={gold} strokeWidth="1.3" />
          <path d="M0-35v6M35 0h-6M0 35v-6M-35 0h6" stroke={gold} strokeWidth="2" />
          <path d="M0-22V0L16 10" stroke="#ffe1a5" strokeWidth="3" strokeLinecap="round" />
          <circle r="3" fill="#ffe8a7" />
        </g>}
      </>}
    </g>
  </svg>;
}

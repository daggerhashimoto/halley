import { useId, type ReactNode } from "react";
import { symbols } from "@/lib/model";
import type { readRisk } from "@/lib/read";
import { positionAmount, type Position } from "@/lib/risk";
import { dollarValue, formatUnits, SHARES, USD } from "@/lib/units";
import { Logo } from "@/velorum/marks";
import { Coin, Icon } from "./ui";
import { ApyButton } from "./apy";

export const positions = ["sUSD", "xBASKET"] as const;
export const roles = { sUSD: "More protection", xBASKET: "Higher growth potential" };
const descriptions = {
  sUSD: "Your balance can grow at new basket highs. xBASKET covers losses first.",
  xBASKET: "Your token price can rise faster than the basket. It falls before sUSD loses value.",
};

export function RiskSeal({ token, size = 88 }: { token: Position; size?: number }) {
  return <img className="rs-seal" src={"/tokens/velorum/" + token + "-seal.svg"} width={size} height={size} alt="" />;
}

function Basket() {
  return <div className="rs-source" role="img" aria-label={"Backed by " + symbols.join(", ")}>
    <svg viewBox="0 0 400 102" fill="none" aria-hidden="true">
      <ellipse cx="200" cy="50" rx="191" ry="29" transform="rotate(-6 200 50)" stroke="#edd19c" strokeWidth=".73" opacity=".5" />
      <ellipse cx="200" cy="50" rx="173" ry="33" transform="rotate(7 200 50)" stroke="#bbcfff" strokeWidth=".7" opacity=".48" />
      <path d="M16 50H384" stroke="#e9c58c" opacity=".36" strokeWidth=".8" strokeDasharray="1 4" />
      <circle cx="200" cy="50" r="39" stroke="#ffd09b" strokeDasharray="1 4.1" opacity=".69" />
      <circle cx="200" cy="50" r="31" fill="#0e172b" stroke="#e2b270" strokeWidth=".95" />
      <path d="m28 46 1 6 6 1-6 1-1 6-1-6-6-1 6-1Z" fill="#ffe3ac" />
      <path d="m370 35 1 6 6 1-6 1-1 6-1-6-6-1 6-1Z" fill="#c7dcff" />
      <circle cx="91" cy="22" r="2" fill="#ffdda1" />
      <circle cx="322" cy="17" r="1.5" fill="#d8e7ff" />
      <g transform="translate(168 18)"><Logo size={64} /></g>
    </svg>
    {symbols.map(symbol => <Coin key={symbol} symbol={symbol} size={40} />)}
  </div>;
}

export function Constellation({ stake, move, active }: {
  stake?: ReactNode; move?: number; active?: Position;
}) {
  const id = useId();
  const comparing = stake !== undefined;
  return <div className={"rs-figure" + (comparing ? " is-flow" : "")}>
    {!comparing && <Basket />}
    <div className="rs-linkage">
      <svg viewBox="0 0 800 110" preserveAspectRatio="none" fill="none" aria-hidden="true" key={move}>
        <defs><path id={id} d={comparing ? "M400 37 C340 102 229 4 200 94" : "M402 7 C354 58 241 7 200 100"} /></defs>
        {positions.map((token, i) => <g key={token} data-symbol={token}
          className={"rs-branch" + (active && token !== active ? " dim" : "")}
          transform={i ? "translate(800 0) scale(-1 1)" : undefined}>
          <use href={"#" + id} className="rs-glow" />
          <use href={"#" + id} className="rs-wire" />
          <use href={"#" + id} className="rs-spark" />
          <path fill="currentColor" d="M0-9Q1-1 9 0 1 1 0 9-1 1-9 0-1-1 0-9Z"
            transform={comparing ? "translate(279 55)" : "translate(295 38)"} />
          {!comparing && <circle cx="230" cy="61" r="2" fill="currentColor" />}
        </g>)}
      </svg>
      {comparing ? <span className="rs-stake">{stake}</span> : <span>All-Weather basket</span>}
    </div>
  </div>;
}

export type Choices = {
  selected?: Position;
  select: (token: Position, mint: boolean) => void;
  busy: boolean;
};

export function PositionButton({ token, selected, select, busy, owned }: Choices & { token: Position; owned?: boolean }) {
  const active = token === selected;
  return <button type="button" className="rs-go" aria-pressed={selected ? active : undefined}
    aria-label={active ? token + " selected" : owned ? "Mint more " + token : undefined}
    disabled={busy} onClick={() => select(token, true)}>
    {active ? "Selected" : owned ? "Mint more" : (selected ? "Switch to " : "Choose ") + token}
    <Icon name={active ? "check" : "arrow"} size={17} />
  </button>;
}

type Account = Awaited<ReturnType<typeof readRisk>>["account"];

export function PositionGuide({ account, juniorValue, portfolio, ...choices }: Choices & {
  account?: Account; juniorValue: bigint; portfolio: () => void;
}) {
  const id = useId();
  return <>
    <h1 tabIndex={-1}>How much risk suits you?</h1>
    <p className="rs-intro">Choose a position with more protection against losses or one with greater potential gains.</p>
    <Constellation active={choices.selected} />
    <div className="rs-branches">
      {positions.map(token => {
        const senior = token === "sUSD";
        const owned = !choices.selected && account && !!(senior ? account.shares : account.junior);
        const amount = account && (senior ? account.senior : account.junior);
        const decimals = senior ? USD : SHARES;
        return <section key={token} className="rs-option" data-symbol={token} aria-labelledby={id + token}>
          <RiskSeal token={token} />
          <h2 id={id + token}>{token}</h2>
          <ApyButton token={token} />
          <p className="rs-role">{roles[token]}</p>
          {owned && amount != null ? <div className="rs-holding">
            <span>Your position</span>
            <strong>{dollarValue(senior ? amount : juniorValue)}</strong>
            <span title={formatUnits(amount, decimals) + " " + token}>{positionAmount(amount, decimals)} {token}</span>
          </div> : <p className="rs-description">{descriptions[token]}</p>}
          <PositionButton token={token} owned={!!owned} {...choices} />
          {owned && <button className="link rs-redeem" disabled={choices.busy} aria-label={"Redeem " + token}
            onClick={() => choices.select(token, false)}>Redeem</button>}
        </section>;
      })}
    </div>
    {!choices.selected && !!(account?.shares || account?.junior) &&
      <button className="link rs-portfolio" onClick={portfolio}>View full portfolio <Icon name="arrow" size={17} /></button>}
  </>;
}

import { useId, type ReactNode } from "react";
import { tokenLabel } from "@/lib/vaults";
import type { readRisk } from "@/lib/read";
import { positionAmount, type Position } from "@/lib/risk";
import { dollarValue, formatUnits, SHARES, USD } from "@/lib/units";
import { tokenArtSrc } from "@/velorum/marks";
import { useVault } from "./vault-context";
import { Coin, Icon } from "./ui";
import { ApyButton } from "./apy";

export const positions = ["sUSD", "xBASKET"] as const;
export const roles = { sUSD: "More protection", xBASKET: "Higher growth potential" };

export function RiskSeal({ token, size = 88 }: { token: Position; size?: number }) {
  const symbol = useVault().tokens[token];
  return <img className="rs-seal" data-token={symbol} src={tokenArtSrc(symbol)}
    width={size} height={size} alt="" draggable={false} />;
}

function Basket() {
  const cfg = useVault();
  return <div className="rs-source" role="img" aria-label={"Backed by " + cfg.symbols.join(", ")}>
    <svg viewBox="160 11 80 80" fill="none" aria-hidden="true">
      <image href="/halley.svg" x="166" y="17" width="68" height="68" />
    </svg>
    {cfg.symbols.map(symbol => <Coin key={symbol} symbol={symbol} size={30} />)}
  </div>;
}

export function Constellation({ stake, move, active }: {
  stake?: ReactNode; move?: number; active?: Position;
}) {
  const cfg = useVault();
  const id = useId();
  const comparing = stake !== undefined;
  return <div className={"rs-figure" + (comparing ? " is-flow" : "")}>
    {!comparing && <Basket />}
    <div className="rs-linkage">
      <svg viewBox="0 0 800 110" preserveAspectRatio="none" fill="none" aria-hidden="true" key={move}>
        <defs><path id={id} pathLength="1" d={comparing ? "M400 37 C340 102 229 4 200 94" : "M402 7 C354 58 241 7 200 100"} /></defs>
        {positions.map((token, i) => <g key={token} data-symbol={token}
          className={"rs-branch" + (active && token !== active ? " dim" : "")}
          transform={i ? "translate(800 0) scale(-1 1)" : undefined}>
          <use href={"#" + id} className="rs-wire" />
          <use href={"#" + id} className="rs-pulse" />
        </g>)}
      </svg>
      {comparing ? <span className="rs-stake">{stake}</span> : <span>{cfg.name} basket</span>}
    </div>
  </div>;
}

export type Choices = {
  selected?: Position;
  select: (token: Position, mint: boolean) => void;
  busy: boolean;
};

export function PositionButton({ token, selected, select, busy, owned, compact }: Choices & { token: Position; owned?: boolean; compact?: boolean }) {
  const cfg = useVault();
  const shown = tokenLabel(cfg, token);
  const active = token === selected;
  return <button type="button" className="rs-go" aria-pressed={selected ? active : undefined}
    aria-label={active ? shown + " selected" : owned ? "Mint more " + shown : compact ? "Choose " + shown : undefined}
    disabled={busy} onClick={() => select(token, true)}>
    {active ? "Selected" : owned ? "Mint more" : compact ? "Choose" : (selected ? "Switch to " : "Choose ") + shown}
    <Icon name={active ? "check" : "arrow"} size={17} />
  </button>;
}

type Account = Awaited<ReturnType<typeof readRisk>>["account"];

const compactAmount = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 4 });

export function PositionHolding({ account, token, juniorValue, compact }: {
  account: NonNullable<Account>; token: Position; juniorValue: bigint; compact?: boolean;
}) {
  const shown = tokenLabel(useVault(), token);
  const senior = token === "sUSD";
  const amount = senior ? account.senior : account.junior;
  const decimals = senior ? USD : SHARES;
  const value = senior ? amount : juniorValue;
  const dollars = dollarValue(value);
  const units = positionAmount(amount, decimals);
  const short = (n: bigint, d: number) => compactAmount.format(n / 10n ** BigInt(d));
  return <div className="rs-holding">
    <span>Your position</span>
    <strong title={dollars}>{compact && dollars.length > 11 ? "$" + short(value, USD) : dollars}</strong>
    <span title={formatUnits(amount, decimals) + " " + shown}>{compact && units.length > 10 ? short(amount, decimals) : units} {shown}</span>
  </div>;
}

export function PositionGuide({ account, juniorValue, portfolio, ...choices }: Choices & {
  account?: Account; juniorValue: bigint; portfolio: () => void;
}) {
  const cfg = useVault();
  const { sUSD, xBASKET } = cfg.tokens;
  const descriptions: Record<Position, string> = {
    sUSD: `Your balance can grow at new basket highs. ${xBASKET} covers losses first.`,
    xBASKET: `Your token price can rise faster than the basket. It falls before ${sUSD} loses value.`,
  };
  const id = useId();
  return <>
    <h1 tabIndex={-1}>How much risk suits you?</h1>
    <p className="rs-intro">Choose a position with more protection against losses or one with greater potential gains.</p>
    <Constellation active={choices.selected} />
    <div className="rs-branches">
      {positions.map(token => {
        const shown = tokenLabel(cfg, token);
        const senior = token === "sUSD";
        const owned = !choices.selected && account && !!(senior ? account.shares : account.junior);
        return <section key={token} className="rs-option" data-symbol={token} aria-labelledby={id + token}>
          <RiskSeal token={token} />
          <h2 id={id + token}>{shown}</h2>
          <ApyButton token={token} />
          <p className="rs-role">{roles[token]}</p>
          {owned ? <PositionHolding account={account} token={token} juniorValue={juniorValue} /> :
            <p className="rs-description">{descriptions[token]}</p>}
          <PositionButton token={token} owned={!!owned} {...choices} />
          {owned && <button className="link rs-redeem" disabled={choices.busy} aria-label={"Redeem " + shown}
            onClick={() => choices.select(token, false)}>Redeem</button>}
        </section>;
      })}
    </div>
    {!choices.selected && !!(account?.shares || account?.junior) &&
      <button className="link rs-portfolio" onClick={portfolio}>View full portfolio <Icon name="arrow" size={17} /></button>}
  </>;
}

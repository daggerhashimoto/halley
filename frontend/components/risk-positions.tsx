import { useId, type ReactNode } from "react";
import type { Position } from "@/lib/risk";
import { Star } from "@/velorum/marks";
import { Coin, Icon } from "./ui";
import { positionLabels } from "./token-guide";

const positions = ["sUSD", "xBASKET"] as const;
const descriptions = {
  sUSD: "Your balance can grow with a share of the gains. xBASKET covers losses before you do.",
  xBASKET: "You get the gains left after sUSD and take losses first. That can mean bigger price swings than weUSD.",
};

type Choices = {
  token?: Position;
  select: (token: Position) => void;
  mint: boolean;
  busy: boolean;
};

export function PositionChoices({ token, select, mint, busy }: Choices) {
  return <div className="tranche-options" role="group" aria-label="Choose a position">
    {positions.map(t => <button key={t} aria-pressed={t === token} disabled={busy} onClick={() => select(t)}>
      <Coin symbol={t} size={48} />
      <span>{t}<small>{mint ? positionLabels[t] : "Redeem for weUSD"}</small></span>
      <Icon name={t === token ? "check" : "arrow"} size={23} />
    </button>)}
  </div>;
}

function PoolFork() {
  return <div className="pool-fork" aria-hidden="true">
    <div className="pool-source">
      <span className="pool-orbit"><Star size={13} /></span>
      <Coin symbol="weUSD" size={116} />
      <span className="pool-name">weUSD pool</span>
    </div>
    <div className="pool-paths">
      {positions.map(t => <span key={t} data-symbol={t}>
        <svg viewBox="0 0 200 90" preserveAspectRatio="none" fill="none">
          <path d="M200 0 C200 62 0 28 0 90" stroke="currentColor" vectorEffect="non-scaling-stroke" strokeWidth="1.6" />
        </svg>
        <Star size={12} className="path-star" /><Star size={18} className="path-end" />
      </span>)}
      <Star size={20} className="path-start" />
    </div>
  </div>;
}

export function PositionGuide({ token, select, busy, mint, explain, children }: Choices & {
  explain?: (view: "example" | "gains") => void; children?: ReactNode;
}) {
  const id = useId();
  return <section className="position-guide">
    <h1 tabIndex={-1}>One pool, two positions</h1>
    <p className="position-intro">Deposit weUSD (wrapped eUSD) to get either sUSD or xBASKET.</p>
    <div className="position-map" data-selected={token}>
      <PoolFork />
      <div className="position-paths">
        {positions.map(t => <div key={t} data-symbol={t}>
          <h2>
            <button type="button" aria-label={(mint ? "Choose " : "Redeem ") + t} aria-describedby={id + t}
              aria-pressed={token === t} disabled={busy} onClick={() => select(t)}>
              <Coin symbol={t} size={92} />
              <span>{t}<Icon name="right" /></span>
            </button>
          </h2>
          <p id={id + t}>{descriptions[t]}</p>
        </div>)}
      </div>
    </div>
    {children}
    {explain && <div className="lesson-links">
      <button className="link" onClick={() => explain("example")}>Compare $10 in each <Icon name="right" /></button>
      <button className="link" onClick={() => explain("gains")}>How gains are shared <Icon name="right" /></button>
    </div>}
  </section>;
}

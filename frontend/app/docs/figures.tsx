"use client";

import { useState } from "react";
import { Optical } from "@/components/optical";
import { VaultProvider } from "@/components/vault-context";
import { vaults, type TokenRole } from "@/lib/vaults";
import { settlement } from "@/lib/risk";
import { DOLLAR, money, projectSplit, weight } from "@/lib/units";
import { Icon } from "@/velorum/icons";
import { Ticker } from "./articles/shared";

const roles: { token: TokenRole; description: string; href: string }[] = [
  { token: "eUSD", description: "Balance follows the basket", href: "/docs/tokens#reserve" },
  { token: "weUSD", description: "Price follows the basket", href: "/docs/tokens#wrapped" },
  { token: "sUSD", description: "First claim on the pool", href: "/docs/tranches#senior" },
  { token: "xBASKET", description: "Absorbs losses first", href: "/docs/tranches#junior" },
];

export function PositionMap() {
  const [vault, setVault] = useState(vaults[0]);
  return <figure className="docs-map" data-vault={vault.id} aria-label="Vault and token map">
    <div className="docs-map-tabs" role="group" aria-label="Choose a vault">
      {vaults.map(option => <button key={option.id} aria-pressed={vault.id === option.id}
        onClick={() => setVault(option)}>{option.name}</button>)}
    </div>
    <div className="docs-map-body">
      <div className="docs-model">
        <VaultProvider value={vault}><Optical key={vault.id} scene="vault" /></VaultProvider>
      </div>
      <svg className="docs-branches" viewBox="0 0 84 240" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 120H24Q36 120 36 108V42Q36 30 48 30H84M0 120H24Q36 120 36 132V198Q36 210 48 210H84M36 102Q36 90 48 90H84M36 138Q36 150 48 150H84" />
      </svg>
      <div className="docs-roles" aria-live="polite" aria-atomic="true">
        {roles.map(({ token, description, href }) => {
          const symbol = vault.tokens[token];
          return <a href={href} key={symbol}>
            <img src={"/tokens/velorum/" + symbol + ".svg"} width="36" height="36" alt="" />
            <span><b>{symbol}</b><small>{description}</small></span>
            <Icon name="right" size={16} />
          </a>;
        })}
      </div>
    </div>
  </figure>;
}

const start = { hwm_rate: DOLLAR, senior_nav_usd: 100n * DOLLAR };
const backing = 125n * DOLLAR;

export function TrancheExample() {
  const [move, setMove] = useState(-10);
  const rate = DOLLAR * BigInt(100 + move) / 100n;
  const total = backing * rate / DOLLAR;
  const label = (move > 0 ? "+" : "") + move + "%";
  return <figure className="docs-demo" aria-label="Example tranche pools">
    <div className="docs-demo-head">
      <label htmlFor="basket-change">Basket move <b>{label}</b></label>
      <button onClick={() => setMove(0)}><Icon name="reset" size={15} /> Reset</button>
    </div>
    <div className="docs-slider">
      <div aria-hidden="true"><span style={{ width: (move + 30) / 60 * 100 + "%" }} /></div>
      <input id="basket-change" type="range" min={-30} max={30} step={1} value={move}
        aria-valuetext={label} onChange={e => setMove(e.target.valueAsNumber)} />
    </div>
    <div className="docs-range" aria-hidden="true"><span>−30%</span><span>0%</span><span>+30%</span></div>
    <div aria-live="polite" aria-atomic="true">
      <div className="docs-pool-total">Pool value <strong>{money(total)}</strong></div>
      {vaults.map(cfg => {
        const { paid } = settlement(start, rate, total, cfg);
        const claim = start.senior_nav_usd + paid;
        const split = projectSplit(backing, claim, move);
        const { sUSD, xBASKET } = cfg.tokens;
        return <div key={cfg.id} className="docs-pool" data-vault={cfg.id}>
          <div className="docs-pool-title">
            <b>{cfg.name}</b>
            <span>{weight(total, claim).toFixed(1)}% coverage</span>
          </div>
          <div className="docs-meter" aria-hidden="true">
            <span style={{ width: weight(split.senior, total) + "%" }} />
          </div>
          <div className="docs-sides">
            <span><Ticker symbol={sUSD} /> <strong>{money(split.senior)}</strong></span>
            <span><Ticker symbol={xBASKET} /> <strong>{money(split.junior)}</strong></span>
          </div>
        </div>;
      })}
    </div>
    <figcaption aria-live="polite">{move < -20 ? "Junior is worth zero. Senior holders share the remaining loss in proportion to their shares." :
      move === -20 ? "The entire junior balance is gone. Any further drop reaches senior holders." :
      move <= -8 ? "Junior absorbs the loss. At or below 115% coverage, a senior mint or junior exit would leave too little backing." :
      move < 0 ? "Junior absorbs this loss. Both senior claims are still covered." :
      move > 0 ? "All-Weather gives senior holders 65% of the growth on their claim. Omnichain Yield gives them 75%. Junior holders keep the rest." :
      "Both pools start at 125% coverage with $100 senior and $25 junior."}</figcaption>
  </figure>;
}

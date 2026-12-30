import { useEffect, useState, type CSSProperties } from "react";
import type { ZapTarget } from "@/lib/model";
import { useVault } from "./vault-context";
import type { TrancheState } from "@/lib/read";
import { tradePause } from "@/lib/risk";
import { cent, displayBalance, isSmall, percentOf, positionValue, type Holding } from "@/lib/portfolio";
import { dollarValue, DOLLAR, formatUnits, price, quantity, SHARES, weight } from "@/lib/units";
import { Coin, Icon, Primary } from "./ui";
import { PositionSeal } from "./vault-positions";
import { ApyButton, ApyLabel } from "./apy";

const lesson = {
  eUSD: "Your balance follows the basket",
  weUSD: "Your token count stays the same",
  sUSD: "You can earn at new highs",
  xBASKET: "Your gains can outpace the basket",
};

function Explanation({ row, first = false }: { row: Holding; first?: boolean }) {
  const { eUSD, weUSD, sUSD, xBASKET } = useVault().tokens;
  const firstLesson = {
    eUSD: `Why your ${eUSD} balance changes`,
    weUSD: `How ${weUSD} changes in value`,
    sUSD: `How your ${sUSD} balance grows`,
    xBASKET: `How ${xBASKET} works`,
  };
  const { token, value } = row;
  const move = (percent: bigint) => displayBalance(value * percent / 100n);
  return <div className={first ? "pf-lesson first-lesson" : "pf-lesson"}>
    <h3>{first ? firstLesson[token] : lesson[token]}</h3>
    <p>{token === "eUSD" ? <>
      Each {eUSD} targets $1. {value < DOLLAR ? "Your balance rises or falls with the value of the basket." :
        first ? <>If the basket rises 2%, your <b>{displayBalance(value)} {eUSD}</b> becomes <b>{move(102n)} {eUSD}</b>. If it falls 2% instead, you’ll have <b>{move(98n)} {eUSD}</b>.</> :
          <>A 1% gain in the basket brings your balance to <b>{move(101n)} {eUSD}</b>. If the basket dips, your balance dips too.</>}
    </> : token === "weUSD" ? <>
      The price of {weUSD} rises or falls with the basket. At today’s rate, your <b>{displayBalance(row.units, SHARES)} {weUSD}</b> unwrap into <b>{quantity(value)} {eUSD}</b>.
    </> : token === "sUSD" ? <>
      Your balance can grow when the pool reaches a new high and has enough backing. <b>{xBASKET}</b> covers losses first, up to its value.
    </> : <>
      You share in the growth left after the pool covers <b>{sUSD}</b>. In return, {xBASKET} absorbs losses first and can lose its full value.
    </>}</p>
  </div>;
}

function BalanceDetails({ row, juniorSupply }: { row: Holding; juniorSupply?: bigint }) {
  const tokens = useVault().tokens;
  const { eUSD, weUSD, sUSD, xBASKET } = tokens;
  const { token, units, value, rate } = row;
  const share = token === "eUSD" || token === "sUSD";
  const junior = token === "xBASKET";
  const label = share ? "shares" : "balance";
  const balance = quantity(units, SHARES);
  const unit = token === "weUSD" ? eUSD : tokens[token];
  const perUnit = junior ? price(rate) : quantity(rate);
  const result = junior ? dollarValue(value) : quantity(value);
  const exact = formatUnits(units, SHARES);
  const [full, setFull] = useState(false);
  return <details className="pf-equation">
    <summary>{share ? "Balance details" : junior ? "Value details" : "Unwrap rate"} <Icon name="down" size={16} /></summary>
    <div className="pf-factors" data-long={Math.max(balance.length, perUnit.length, result.length) > 7}>
      <span><small>{share ? "Your shares" : "Your " + tokens[token]}</small><strong>{balance}</strong></span>
      <span>×</span>
      <span><small>{share ? "Per share" : junior ? "Per token" : "Per " + weUSD}</small>
        <strong>{perUnit}{!junior && " " + unit}</strong>
      </span>
      <span>≈</span>
      <span><small>{share ? "Balance" : junior ? "Value" : "If unwrapped"}</small>
        <strong>{result}{!junior && " " + unit}</strong>
      </span>
    </div>
    <p>{token === "eUSD" ? `Your shares stay the same as the basket rises or falls. The amount of ${eUSD} per share changes.` :
      token === "weUSD" ? `The ${eUSD} you’d receive is already counted in your portfolio as ${weUSD}.` :
        token === "sUSD" ? value >= cent && units > 1n ?
          <>Half your balance is {quantity(units / 2n, SHARES)} shares, worth about {quantity(value / 2n)} {sUSD} at today’s rate.</> :
          `Your shares track your portion of ${sUSD}. When you redeem, you choose how many shares to use.` :
          (juniorSupply ? "You own " + percentOf(units, juniorSupply) + ` of all ${xBASKET}. ` : "") +
          `Each token represents a share of the pool’s value after ${sUSD} is covered.`}</p>
    {full && <div className="pf-precise">
      <span>Exact {label} <b>{exact}{!share && " " + tokens[token]}</b></span>
      <span>{junior ? "Token price" : "Exchange rate"} <b>{junior ? "$" : ""}{formatUnits(rate)}{!junior && " " + unit}</b></span>
      <span>Current value <b>${formatUnits(value)}</b></span>
    </div>}
    <button className="link" aria-expanded={full} onClick={() => setFull(!full)}>
      {full ? "Hide" : "Show"} exact {label}
    </button>
  </details>;
}

export function PositionList({ rows, active, select, clearSelection, firstPosition, disabled }: {
  rows: Holding[]; active?: ZapTarget; select: (token: ZapTarget) => void; clearSelection: () => void;
  firstPosition: boolean; disabled?: boolean;
}) {
  const cfg = useVault();
  const regular = rows.filter(row => !isSmall(row));
  const small = rows.filter(isSmall);
  const [expanded, expand] = useState(false);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const layout = window.matchMedia("(min-width: 861px)");
    const update = () => setWide(layout.matches);
    update();
    layout.addEventListener("change", update);
    return () => layout.removeEventListener("change", update);
  }, []);
  const hasSelectedSmall = small.some(row => row.token === active);
  const visible = expanded || hasSelectedSmall;
  // Reflow all visible rows together so their columns always line up.
  const length = Math.max(...(visible || !regular.length ? rows : regular).map(row =>
    Math.max(displayBalance(row.amount, row.decimals).length + 1, dollarValue(row.value).length)));
  function entry(row: Holding) {
    const { token, amount, decimals, value } = row;
    return <button className="pf-entry" key={token} data-symbol={token} disabled={disabled}
      aria-pressed={wide ? active === token : undefined} onClick={() => select(token)}>
      <span className="pf-name"><Coin symbol={token} size={34} /><span>{cfg.tokens[token]}<ApyLabel token={token} /></span></span>
      <span className="pf-count" title={formatUnits(amount, decimals) + " " + cfg.tokens[token]}>
        <span className="sr-only">Balance </span>{!amount && row.rate > 0n ? "<0.01" : displayBalance(amount, decimals)}
      </span>
      <strong><span className="sr-only">Value </span>{positionValue([row], value)}</strong>
      <Icon name="right" size={17} />
    </button>;
  }
  return <section className="pf-list" data-vault={cfg.id} aria-labelledby={"pf-" + cfg.id}
    style={{ "--digits": length } as CSSProperties}
    data-length={length > 10 ? "long" : length > 7 ? "medium" : "short"}>
    <div className="line">
      <h2 id={"pf-" + cfg.id}>{cfg.name}</h2>
      <span>{rows.length} {rows.length === 1 ? "position" : "positions"}</span>
    </div>
    <div className="pf-columns" aria-hidden="true"><span>Token</span><span>Balance</span><span>Value</span></div>
    <div>{regular.map(entry)}</div>
    {!!small.length && (regular.length ? <>
      <button className="pf-tiny" aria-expanded={visible} aria-controls={"pf-tiny-" + cfg.id} onClick={() => {
        if (hasSelectedSmall) clearSelection();
        expand(!visible);
      }}>
        Small balances ({small.length}) <b>{positionValue(small, small.reduce((n, row) => n + row.value, 0n))}</b><Icon name="down" size={16} />
      </button>
      <div className="pf-tiny-rows" id={"pf-tiny-" + cfg.id} hidden={!visible}>{small.map(entry)}</div>
    </> : <div>{small.map(entry)}</div>)}
    {firstPosition && rows.length === 1 && <Explanation row={rows[0]} first />}
  </section>;
}

export type PositionAction = "Mint" | "Redeem" | "Wrap" | "Unwrap";

export function PositionSummary({ row, total, pool, act, compare, checkPool }: {
  row: Holding; total?: bigint; pool?: TrancheState; act: (action: PositionAction) => void;
  compare: () => void; checkPool: () => void;
}) {
  const cfg = useVault();
  const { token, value, amount, decimals } = row;
  const shown = cfg.tokens[token];
  const worth = positionValue([row], value);
  const unitPrice = token === "eUSD" || token === "sUSD" ? "$1.00" : price(row.rate);
  const action = token === "eUSD" ? "Wrap" : token === "weUSD" ? "Unwrap" : null;
  const tranche = token === "sUSD" || token === "xBASKET";
  const mintHold = pool && tranche && tradePause(pool, token, true, cfg);
  const redeemHold = pool && tranche && tradePause(pool, token, false, cfg);
  return <div className="pf-summary vault-positions" data-position={token}>
    <div className="pf-intro" data-length={worth.length > 12 ? "long" : worth.length > 8 ? "medium" : "short"}>
      <div>
        <h2 tabIndex={-1}>{shown}</h2>
        <div className="pf-position-value">{worth}</div>
        <p>{!amount && row.rate > 0n ? "<0.01" : displayBalance(amount, decimals)} {shown} × {unitPrice}</p>
        <ApyButton token={token} />
      </div>
      <PositionSeal token={token} />
    </div>
    {!!total && <div className="pf-allocation">
      <div className="line">Share of portfolio <strong>{percentOf(value, total)}</strong></div>
      <div aria-hidden="true"><i style={{ width: weight(value, total) + "%" }} /></div>
    </div>}
    <Explanation row={row} />
    <BalanceDetails row={row} juniorSupply={pool?.total_junior_shares} />
    {(mintHold || redeemHold) && <p className="pf-hold" role="status">
      {mintHold && !redeemHold && pool?.underlying_status ?
        `You can redeem ${cfg.tokens.sUSD} at the last accepted prices. New deposits are on hold.` : redeemHold || mintHold}
    </p>}
    <div className="pf-actions-row">
      {redeemHold && pool?.underlying_status ? <a className="secondary large" href="#simulator/shared">Check price sync <Icon name="arrow" /></a> :
        redeemHold ? <Primary onClick={checkPool}>Check pool backing</Primary> :
          <>
            {!mintHold && <Primary onClick={() => act("Mint")}>Mint more</Primary>}
            <button className="secondary large" onClick={() => act("Redeem")}>Redeem</button>
          </>}
    </div>
    <button className="link pf-alt" onClick={() => action ? act(action) : compare()}>
      {action ? action + " " + shown : "How risk split works"} <Icon name="right" size={16} />
    </button>
  </div>;
}

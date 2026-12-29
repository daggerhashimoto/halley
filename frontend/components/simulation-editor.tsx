import { useEffect, useRef, useState } from "react";
import { legacy, type TradeContext } from "@/lib/model";
import type { PriceRule, Reading } from "@/lib/read";
import { estimatePriceEdit, priceBreaches, shockBps } from "@/lib/simulation";
import { inputUnits } from "@/lib/units";
import { Coin, Icon, Primary } from "./ui";
import { PriceMoves } from "./price-limits";

const choices = legacy ? [
  { method: "fx_carry_tick", name: "Bond carry", tokens: "tCETES", bps: 100, icon: "bank" },
  { method: "equity_rally", name: "Equity rally", tokens: "tAAPL and tNVDA", bps: 500, icon: "up" },
  { method: "equity_crash", name: "Equity crash", tokens: "tAAPL and tNVDA", bps: 2500, icon: "crash" },
] as const : [
  { method: "move_asset", name: "Credit", tokens: "deJAAA", bps: 100 },
  { method: "move_asset", name: "T-bills", tokens: "deJTRSY", bps: 50 },
  { method: "move_asset", name: "Peso", tokens: "CETES", bps: 200 },
  { method: "move_asset", name: "Gold", tokens: "XAUM", bps: 500 },
] as const;
type Choice = (typeof choices)[number];
type Unit = "%" | "bps";
const size = (bps: number, unit: Unit) => unit === "%" ? inputUnits(BigInt(bps), 2) : String(bps);

export function SharedPriceEditor({ context, back, done, readings, rules }: {
  context: TradeContext; back: () => void; done: () => void;
  readings?: Reading[]; rules?: PriceRule[] | null;
}) {
  const { busy, wallet, balances, loadError, connect, review } = context;
  const heading = useRef<HTMLHeadingElement>(null);
  const [choice, setChoice] = useState<Choice>(choices[0]);
  const [unit, setUnit] = useState<Unit>("%");
  const [input, setInput] = useState(size(choice.bps, unit));
  const bps = shockBps(input, unit);
  const [decrease, setDecrease] = useState(false);
  const down = choice.method === "move_asset" ? decrease : choice.method === "equity_crash";
  const target = choice.method === "move_asset" ? choice.tokens : choice.method === "fx_carry_tick" ? "tCETES" : "stocks";
  const estimated = readings && bps ? estimatePriceEdit(readings, target, down ? -bps : bps) : undefined;
  const estimatedBreaches = rules && estimated ? priceBreaches(context.vault.accepted.prices, estimated, rules) : undefined;
  const incomplete = estimated && estimated.filter(price => price !== null).length < (target === "stocks" ? 2 : 1);
  const locked = busy || !balances || !!loadError;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    if (window.matchMedia("(max-width: 860px)").matches) {
      heading.current?.closest(".ticket")?.scrollIntoView({ block: "start" });
    }
  }, []);

  function changeUnit(next: Unit) {
    setInput(bps ? size(bps, next) : "");
    setUnit(next);
  }

  return <div className="sim-editor" onKeyDown={event => {
    if (event.key === "Escape") back();
  }}>
    <button className="link back-sync" onClick={back}><Icon name="right" size={16} />Back to sync</button>
    <h2 ref={heading} tabIndex={-1}>Edit shared prices</h2>
    <p className="help">Each change applies to the current Testnet price. Everyone sees it, even before the next sync.</p>
    <div className="sim-presets" role="group" aria-label="Shared price changes">
      {choices.map(c => <button key={c.name} aria-pressed={c === choice}
        onClick={() => { setChoice(c); setInput(size(c.bps, unit)); }}>
        {c.method === "move_asset" ? <><Coin symbol={c.tokens} size={29} /><span>{c.name}</span><b>{c.tokens}</b></> : <>
          <i><Icon name={c.icon} size={20} /></i><span>{c.name}</span>
          <b className={c.method === "equity_crash" ? "loss" : "gain"}>
            {c === choice && !bps ? "—" : <>{c.method === "equity_crash" ? "−" : "+"}{size(c === choice && bps ? bps : c.bps, "%")}%</>}
          </b>
        </>}
      </button>)}
    </div>
    {!legacy && <div className="move-direction" role="group" aria-label="Price direction">
      <button aria-pressed={!decrease} onClick={() => setDecrease(false)}>Increase</button>
      <button aria-pressed={decrease} onClick={() => setDecrease(true)}>Decrease</button>
    </div>}
    <div className="shock-size">
      <div className="line">
        <label htmlFor="price-size">Shock size<span className="sr-only">{unit === "%" ? " in percent" : " in basis points"}</span></label>
        <div className="unit-switch" role="radiogroup" aria-label="Price change unit">
          {(["%", "bps"] as const).map(value => <label key={value}>
            <input type="radio" name="shock-unit" value={value} checked={value === unit} onChange={() => changeUnit(value)} />
            <span>{value}</span>
          </label>)}
        </div>
      </div>
      <div className={"shock-number " + (down ? "loss" : "gain")}>
        <span aria-hidden="true">{down ? "−" : "+"}</span>
        <input id="price-size"
          aria-invalid={!bps} aria-describedby="price-equivalent" autoComplete="off"
          inputMode={unit === "%" ? "decimal" : "numeric"} value={input} maxLength={7}
          onChange={event => setInput(event.target.value.replace(",", "."))} onFocus={event => event.currentTarget.select()} />
        <span>{unit}</span>
      </div>
      <p id="price-equivalent" className={bps ? "help" : "field-error"} aria-live="polite">
        {bps ? <>{choice.tokens} {down ? "down" : "up"} {size(bps, "%")}% · {bps.toLocaleString("en-US")}
          {bps === 1 ? " basis point" : " basis points"}</> :
          unit === "%" ? "Enter 0.01 to 99 with up to two decimal places." : "Enter a whole number from 1 to 9,900."}
      </p>
    </div>
    {bps && <div role="status">
        {estimatedBreaches && <PriceMoves estimate moves={estimatedBreaches} />}
      {(rules === null || incomplete) && <p className="help">
        Some price checks are unavailable. A large combined move can pause Risk split deposits.
      </p>}
    </div>}
    {wallet ? <Primary disabled={locked || !bps}
      onClick={() => bps && review(choice.method === "move_asset"
        ? { method: choice.method, asset: choice.tokens, bps: down ? -bps : bps, estimatedBreaches }
        : { method: choice.method, bps, estimatedBreaches },
        choice.name + " " + (down ? "−" : "+") + size(bps, "%") + "%", done)}>
      Review {choice.name} <Icon name="arrow" />
    </Primary> : <Primary disabled={busy} onClick={connect}>Connect wallet <Icon name="wallet" /></Primary>}
    {wallet && <button className="link review-reset" disabled={locked}
      onClick={() => review({ method: "demo_reset" }, "Reset shocks", done)}>
      <Icon name="sync" size={16} />Review reset
    </button>}
    <p className="ticket-note">{wallet ? "Reset clears all shared price changes." : "Connect to review a change or reset the feed."}
      {" "}Updating balances requires a separate sync.</p>
  </div>;
}

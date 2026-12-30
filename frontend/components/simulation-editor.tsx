import { useEffect, useRef, useState } from "react";
import type { SymbolName, TradeContext } from "@/lib/model";
import type { PriceRule, Reading } from "@/lib/read";
import { estimatePriceEdit, priceBreaches, shockBps } from "@/lib/simulation";
import { inputUnits } from "@/lib/units";
import { Coin, Icon, Primary } from "./ui";
import { PriceMoves } from "./price-limits";

type Choice = { name: string; token: SymbolName; bps: number };
type Unit = "%" | "bps";
const size = (bps: number, unit: Unit) => unit === "%" ? inputUnits(BigInt(bps), 2) : String(bps);

export function SharedPriceEditor({ context, back, done, readings, rules }: {
  context: TradeContext; back: () => void; done: () => void;
  readings?: Reading[]; rules?: PriceRule[] | null;
}) {
  const { config: cfg, busy, wallet, balances, loadError, connect, review } = context;
  const choices: Choice[] = cfg.symbols
    .filter(token => cfg.assets[token].mutableShock)
    .map(token => ({ name: cfg.assets[token].groupLabel, token, bps: cfg.assets[token].shockBps }));
  const crossChainFeeds = cfg.symbols.filter(token => !cfg.assets[token].mutableShock);
  const heading = useRef<HTMLHeadingElement>(null);
  const [selectedToken, setSelectedToken] = useState<SymbolName>(choices[0].token);
  const choice = choices.find(c => c.token === selectedToken) ?? choices[0];
  const [unit, setUnit] = useState<Unit>("%");
  const [input, setInput] = useState(size(choice.bps, unit));
  const bps = shockBps(input, unit);
  const [down, setDown] = useState(false);
  const estimated = readings && bps ? estimatePriceEdit(readings, choice.token, down ? -bps : bps, cfg) : undefined;
  const estimatedBreaches = rules && estimated ? priceBreaches(context.vault.accepted.prices, estimated, rules, cfg) : undefined;
  const incomplete = estimated?.every(price => price === null);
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
    {crossChainFeeds.length > 0 && <p className="help">
      {crossChainFeeds.join(", ")} rates are pushed from EVM via LayerZero V2. Only native Stellar feeds can be edited here.
    </p>}
    <div className="sim-presets" role="group" aria-label="Shared price changes">
      {choices.map(c => <button key={c.token} aria-pressed={c.token === choice.token}
        onClick={() => { setSelectedToken(c.token); setInput(size(c.bps, unit)); }}>
        <Coin symbol={c.token} size={29} /><span>{c.name}</span><b>{c.token}</b>
      </button>)}
    </div>
    <div className="move-direction" role="group" aria-label="Price direction">
      <button aria-pressed={!down} onClick={() => setDown(false)}>Increase</button>
      <button aria-pressed={down} onClick={() => setDown(true)}>Decrease</button>
    </div>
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
        {bps ? <>{choice.token} {down ? "down" : "up"} {size(bps, "%")}% · {bps.toLocaleString("en-US")}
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
      onClick={() => bps && review({ method: "move_asset", asset: choice.token, bps: down ? -bps : bps, estimatedBreaches },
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

import { useState, type CSSProperties } from "react";
import { type Balances, type Protocol, type Rebase } from "@/lib/model";
import { vaultPalette } from "@/lib/vaults";
import { compareTokens, largestEffect, type BasketPreview, type Scenario, type Target, type previewWallet } from "@/lib/simulation";
import { assetsFor, DOLLAR, dollarValue, formatUnits as fmt, inputUnits, money, quantity, ONE_SHARE, parseUnits, price, SHARES, USD, weight } from "@/lib/units";
import { useVault } from "./vault-context";
import { Coin, Icon, Panel, Primary } from "./ui";
import { Pair, Scale } from "./instruments";
import { StakeValues } from "./risk-scenarios";
import type { useRisk } from "./use-risk";

type Estimate = { vault: Protocol; preview: BasketPreview };
type Choose = { choose: (target: Target) => void };

export function PriceMove({ scenario: { move, target } }: { scenario: Scenario }) {
  const cfg = useVault();
  const meta = target === "all" ? undefined : cfg.assets[target];
  const subject = target === "all" ? "all prices" : meta?.subject ?? target;
  const plural = target === "all" ? true : meta?.plural ?? false;
  const direction = move < 0 ? "fall" : "rise";
  return <h1>{move === 0 ? "Prices stay the same" : <>
    What if {subject} {direction}{!plural && "s"} <em>{Math.abs(move)}%</em>?</>}</h1>;
}

function difference(now: bigint, after: bigint) {
  const delta = after - now;
  return delta < 0n ? "−" + dollarValue(-delta) : delta > 0n ? "+" + dollarValue(delta) : "No change";
}

function Change({ now, after, kind = "value", exact = false }: {
  now: bigint; after: bigint; kind?: "count" | "rate" | "value"; exact?: boolean;
}) {
  const compact = kind === "rate" ? price : kind === "count" ?
    (n: bigint) => n > 0n && n < DOLLAR / 100n ? quantity(n) : fmt(n, USD, 2, 2) : dollarValue;
  const format = exact ? (n: bigint) => (kind === "count" ? "" : "$") + fmt(n, USD, USD, 2) : compact;
  if (!exact && now !== after && compact(now) === compact(after)) {
    const delta = after > now ? after - now : now - after;
    return <span className="sim-change">
      <span>{compact(now)}</span>
      <b className={after < now ? "loss" : "gain"}>{after > now ? "+" : "−"}{kind === "value" ? dollarValue(delta) :
        kind === "rate" && delta < 10n ? "<$0.000001" : (kind === "rate" ? "$" : "") + quantity(delta)}</b>
    </span>;
  }
  return <span className="sim-change">
    <span>{format(now)}</span>
    <Icon name="arrow" size={18} /><span className="sr-only">to</span>
    <b className={after < now ? "loss" : after > now ? "gain" : ""}>{format(after)}</b>
  </span>;
}

export function RebaseImpact({ rebase, balances, exact = false }: { rebase: Rebase; balances: Balances | null; exact?: boolean }) {
  const cfg = useVault();
  const { eUSD, weUSD } = cfg.tokens;
  const { before, after, shares: totalShares } = rebase;
  const at = (shares: bigint, supply: bigint) => assetsFor(shares, { totalShares, supply });
  return <div className="rebase-impact">
    <Pair label="Reserve"><Change exact={exact} now={before} after={after} /></Pair>
    <Pair label={"1 " + weUSD}><Change exact={exact} kind="rate" now={at(ONE_SHARE, before)} after={at(ONE_SHARE, after)} /></Pair>
    {balances && balances.shares > 0n && at(balances.shares, before) === balances.eusd &&
      <Pair label={"Your " + eUSD}><Change exact={exact} kind="count" now={balances.eusd} after={at(balances.shares, after)} /></Pair>}
  </div>;
}

export function BasketEffect({ now, after }: { now: bigint; after: bigint }) {
  const digits = Math.max(dollarValue(now).length, dollarValue(after).length);
  return <div className={"sim-outcome" + (digits > 14 ? " stacked" : "")}
    style={{ "--amount-width": Math.max(6, digits) } as CSSProperties} role="status" aria-atomic="true">
    <span><b>{dollarValue(now)}</b><small>Now</small></span>
    <Icon name="arrow" size={48} />
    <span><b className={after < now ? "loss" : after > now ? "gain" : ""}>{dollarValue(after)}</b>
      <small>{after === now ? "After" : after < now ? "After the drop" : "After the rise"}</small>
    </span>
  </div>;
}

function percent(value: number, digits: number) {
  return value > 0 && value < 10 ** -digits ? "<" + 10 ** -digits + "%" :
    Number(value.toFixed(digits)) + "%";
}

export function PriceImpact({ vault, preview, scenario, choose, details }: Estimate & Choose & {
  scenario: Scenario; details: () => void;
}) {
  const cfg = useVault();
  const colors = vaultPalette(cfg);
  const { move, target } = scenario;
  const { selected, share, change } = preview;
  const magnitude = percent(Math.abs(change), 2);
  const weights = vault.basket.map(row => weight(row.value_usd, vault.supply));
  // Keep tickers legible even when their share of the basket is small.
  const columns = weights.map(w => `minmax(max-content, ${w || 0.001}fr)`).join(" ");
  return <>
    <div className="sim-basket" role="group" aria-label="Starting mix. Select one asset to change its price">
      <div className="sim-mix">
        <button className="link" onClick={details} aria-label="Basket mix and vault details">
          Basket mix <Icon name="external" size={15} />
        </button>
        <span>Select a token to test it</span>
      </div>
      <div className="sim-band" aria-hidden="true">
        {vault.basket.map((row, i) => {
          const sym = cfg.symbols[i];
          const share = weights[i];
          const selectedHere = selected.includes(sym);
          return <label key={row.token} htmlFor={"sim-" + sym} title={"Simulate " + cfg.assets[sym].name + " only"}
            style={{ width: share + "%", backgroundColor: colors[i] }}>
            {share >= 7.5 && <b>{percent(share, share < 12 ? 0 : 1)}</b>}
            {selectedHere && move !== 0 && <i data-direction={move < 0 ? "down" : "up"} style={{ width: Math.abs(move) + "%" }} />}
          </label>;
        })}
      </div>
      <div className="sim-coins" style={{ gridTemplateColumns: columns }}>
        {cfg.symbols.map((symbol, i) => {
          const value = weights[i];
          return <button type="button" key={symbol} id={"sim-" + symbol} onClick={() => choose(symbol)}
            aria-label={"Simulate " + symbol + " only"} aria-pressed={symbol === target}
            aria-description={cfg.assets[symbol].name + " · " + percent(value, 2) + " of the basket"}
            data-affected={selected.includes(symbol)} title={cfg.assets[symbol].name + " · " + percent(value, 2) + " of the basket"}>
            <Coin symbol={symbol} size={28} />
            <span className="sim-ticker">{symbol}</span>
          </button>;
        })}
      </div>
    </div>
    <p className="sim-reason">{move === 0 ? "Choose a token or move the slider to try a price change." :
      target === "all" ? <>All prices move together. The basket {move < 0 ? "falls" : "rises"} by <strong>{magnitude}</strong>.</> :
        <>{target} {target === "CETES" ? "tracks the peso and makes" : selected.length > 1 ? "make" : "makes"} up <strong>{percent(share, 1)}</strong> of the basket.
          {" "}A {Math.abs(move)}% {move < 0 ? "drop" : "rise"} {change === 0 ? "leaves the total unchanged." :
            <>{move < 0 ? "cuts" : "lifts"} the basket’s value by <strong>{magnitude}</strong>.</>}</>}
    </p>
  </>;
}

type Wallet = ReturnType<typeof previewWallet>;

function WalletBreakdown({ wallet }: { wallet: NonNullable<Wallet> }) {
  const cfg = useVault();
  const largest = largestEffect(wallet);
  const total = wallet.after > wallet.now ? wallet.after - wallet.now : wallet.now - wallet.after;
  return <>
    {largest && largest.value >= DOLLAR / 100n && largest.value < total &&
      dollarValue(largest.value) !== dollarValue(total) && <p className="help wallet-impact">
        Your {largest.claim && "unclaimed "}<strong>{largest.token}</strong> accounts for{" "}
        <strong>{dollarValue(largest.value)}</strong> of the {dollarValue(total)} {wallet.after < wallet.now ? "loss" : "gain"}.
      </p>}
    <div className="sim-rows wallet-deltas">
      {wallet.holdings.map(row => {
        const changes = <>
          <span className="holding-change">{difference(row.now, row.after)}</span>
          <Change now={row.now} after={row.after} />
        </>;
        if ("items" in row) return <details key={row.label}>
          <summary className="effect-row">
            <span><Icon name="right" size={21} />{row.label}</span>{changes}
          </summary>
          {row.items.map(item => <Pair key={item.symbol} label={quantity(item.amount, cfg.assets[item.symbol].decimals) + " " + item.symbol}>
            <Change now={item.now} after={item.after} />
          </Pair>)}
        </details>;
        return <div key={row.label} className="effect-row">
          <span><Coin symbol={row.label} size={30} />{row.label}</span>{changes}
        </div>;
      })}
    </div>
  </>;
}

export function TokenEffect({ vault, preview, amount, wallet, wrapped }: Estimate & {
  amount: bigint; wallet?: Wallet; wrapped?: bigint;
}) {
  const cfg = useVault();
  const { eUSD, weUSD, sUSD, xBASKET } = cfg.tokens;
  if (wallet) return <>
    <div className="sim-wallet-title"><h2>Your holdings</h2>
      <strong className={wallet.after > wallet.now ? "gain" : wallet.after < wallet.now ? "loss" : ""}>
        {difference(wallet.now, wallet.after)}
        {wallet.now > 0n && wallet.after !== wallet.now && " (" +
          percent(weight(wallet.after < wallet.now ? wallet.now - wallet.after : wallet.after - wallet.now, wallet.now), 2) + ")"}
      </strong>
    </div>
    <WalletBreakdown wallet={wallet} />
    <p className="help">
      {wrapped ? <>Your {quantity(wrapped, SHARES)} {weUSD} stays in your wallet. Only its value changes. </> : null}
      {wallet.holdings.some(row => row.label === xBASKET || row.label === sUSD) &&
        <>{xBASKET} takes losses before {sUSD}. Values are shown before the next settlement. </>}
      Estimates assume the vault accepts these prices. No tokens move.
    </p>
  </>;
  return <>
    <h2>What changes for holders?</h2>
    <div className="sim-rows">
      <div className="effect-row">
        <span><Coin symbol="eUSD" size={32} />{eUSD}</span><span>Token count</span>
        <Change kind="count" now={amount} after={preview.example} />
      </div>
      <div className="effect-row">
        <span><Coin symbol="weUSD" size={32} />{weUSD}</span><span>Price per token</span>
        <Change kind="rate" now={vault.rate} after={preview.rate} />
      </div>
    </div>
    <p className="help">A rebase changes how many {eUSD} you hold. Your {weUSD} count stays fixed.
      This example assumes the vault accepts the new prices.</p>
  </>;
}

export function ExampleAmount({ amount, close, apply }: { amount: bigint; close: () => void; apply: (value: bigint) => void }) {
  const cfg = useVault();
  const [input, setInput] = useState(inputUnits(amount, USD));
  const cents = parseUnits(input, 2);
  const valid = cents && cents > 0n;
  return <Panel title="Example amount" close={close}>
    <p>Try any starting value in {cfg.tokens.eUSD}. This changes only your local example.</p>
    <form className="example-form" onSubmit={e => { e.preventDefault(); if (valid) apply(cents * DOLLAR / 100n); }}>
      <label className="address-field">Starting value in dollars
        <input inputMode="decimal" autoComplete="off" maxLength={16} value={input} aria-invalid={!valid}
          aria-describedby={valid ? undefined : "example-error"} onFocus={e => e.currentTarget.select()} onChange={e => setInput(e.target.value.replace(",", "."))} />
      </label>
      <div className="amount-examples">{[10, 100, 1000].map(n => <button type="button" className="secondary"
        key={n} onClick={() => setInput(String(n))}>{money(BigInt(n) * DOLLAR, 0)}</button>)}</div>
      {!valid && <p role="alert" id="example-error" className="field-error">Enter a positive amount with up to two decimal places.</p>}
      <Primary type="submit" disabled={!valid}>Update example <Icon name="arrow" /></Primary>
    </form>
  </Panel>;
}

export function PriceImpactTable({ vault, preview, choose, close }: Estimate & Choose & { close: () => void }) {
  const cfg = useVault();
  const { eUSD, weUSD } = cfg.tokens;
  return <Panel title="All basket prices" close={close}>
    <div className="price-impact">
      <Pair label="Reserve value"><Change now={vault.supply} after={preview.supply} /></Pair>
      <Pair label="Reserve change">{difference(vault.supply, preview.supply)}</Pair>
      <p className="help">The vault holds the same quantities. As prices move, each token’s share of the total can change. Weights are rounded.</p>
      <table className="market-table" aria-label="Local price impact">
        <thead><tr><th>Asset</th><th>Now</th><th>After</th><th>New weight</th></tr></thead>
        <tbody>{vault.basket.map((row, i) => {
          const asset = cfg.symbols[i];
          const next = preview.basket[i];
          return <tr key={asset}>
            <th scope="row"><button aria-label={"Simulate just " + asset} onClick={() => choose(asset)} className="link">
              <Coin symbol={asset} size={23} />{asset}</button></th>
            <td>{price(row.price_usd)}</td>
            <td className={row.price_usd > next.price_usd ? "loss" : row.price_usd < next.price_usd ? "gain" : ""}>
              {price(next.price_usd)}</td>
            <td>{percent(weight(next.value_usd, preview.supply), 1)}</td>
          </tr>;
        })}</tbody>
      </table>
      <p className="help">Select a token to change just that price. Local previews skip the vault’s price checks.</p>
      <details className="more"><summary>Exact amounts</summary>
        {cfg.symbols.map((s, i) => <Pair key={s} label={s}>
          {money(vault.basket[i].price_usd, USD)} → {money(preview.basket[i].price_usd, USD)}
        </Pair>)}
        <Pair label={"1 " + weUSD}>{fmt(vault.rate)} → {fmt(preview.rate)} {eUSD}</Pair>
      </details>
      <Primary onClick={close}>Back to preview</Primary>
    </div>
  </Panel>;
}

export function TokenComparison({ vault, preview, risk, scenario, change, close, refresh }: Estimate & {
  risk: ReturnType<typeof useRisk>; scenario: Scenario; change: (value: number) => void;
  close: () => void; refresh: () => void;
}) {
  const cfg = useVault();
  const { eUSD, weUSD, sUSD, xBASKET } = cfg.tokens;
  const result = risk.state && compareTokens(vault, risk.state.value, preview);
  return <Panel title="Compare four tokens" close={close}>
    <div className="sim-comparison">
      <p>Start with <strong>${fmt(preview.stake)}</strong> in each token. See how the same price move affects each position.</p>
      <Scale label={scenario.target === "all" ? "All assets" : scenario.target} value={scenario.move} change={change} range={50} />
      {result ? <>
        <StakeValues result={result} stake={preview.stake} bars />
        <p>{eUSD} and {weUSD} follow the same basket. {scenario.move > 0 ?
          `Gains restore any shortfall in ${sUSD} first. The rest goes to ${xBASKET} until the next settlement.` :
          result.xBASKET === 0n ? `${xBASKET} has absorbed all it can. Any further losses reduce ${sUSD}.` :
            `${xBASKET} takes losses first. Once it runs out, ${sUSD} loses value too.`}</p>
        <p className="help">Uses the current Testnet pool before settlement. These examples assume the new prices are accepted
          and no one deposits or withdraws.</p>
      </> : <div className="sim-state" role="status">
        {risk.failed ? <>Couldn’t read the risk pool. <button className="link" onClick={risk.retry} disabled={risk.loading}>Retry</button></> :
          result === null ? <>Vault and pool prices changed. <button className="link" onClick={refresh}>Refresh prices</button></> :
            "Reading the risk pool…"}
      </div>}
      <Primary onClick={close}>Back to preview <Icon name="arrow" /></Primary>
    </div>
  </Panel>;
}

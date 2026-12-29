import { type CSSProperties } from "react";
import { palette } from "@/velorum/marks";
import { Allocation, Pair } from "./instruments";
import { assets, contracts, v2, symbols, type Protocol, type SymbolName } from "@/lib/model";
import { formatUnits as fmt, money, SHARES, USD, utc, weight } from "@/lib/units";
import { Coin, Details, ExplorerLink, Icon, Panel, Status, Primary } from "./ui";

type VaultProps = { vault: Protocol; details: () => void };

export function ReserveNotice({ vault, details, risk }: VaultProps & { risk?: boolean }) {
  if (risk && vault.status !== "Live") return <a className="notice warning risk-notice" href="#simulator/shared">
    <Icon name="clock" />
    <span>Deposits and xBASKET withdrawals need {vault.status === "Partial" ? "fresh prices." : "price confirmation."}</span>
    <span>Check sync</span><Icon name="right" size={16} />
  </a>;
  return <>
    {(vault.status !== "Live" || vault.mintPaused || vault.pending) &&
      <div className="notice warning">
        <Icon name="caution" />
        <div>
          {vault.status === "Partial" && "Some prices are out of date. "}
          {vault.status === "CircuitBreakerTripped" && "A large price move needs confirmation. "}
          {vault.mintPaused ? "Minting is paused. You can still redeem eUSD for basket tokens." :
            "You can still mint and redeem eUSD at the last accepted prices."}
        </div>
        {vault.status !== "Live" ?
          <a className="link" href="#simulator/shared">Check price sync <Icon name="right" size={15} /></a> :
          <button className="link" onClick={details}>Vault details <Icon name="right" size={15} /></button>}
      </div>}
  </>;
}

export function priceSource(vault: Protocol, symbol: SymbolName) {
  const { feed } = assets[symbol];
  if (vault.live[symbol === "tCETES" ? "MXN" : feed] === null) return "Unavailable";
  if (symbol === "tCETES") return vault.live.MXN ? "Live FX" : "Fallback FX";
  return vault.live[feed] ? "Live" : "Fallback";
}

export function About({ vault, close, simulate }: { vault: Protocol; close: () => void; simulate: () => void }) {
  return <Panel title="How eUSD works" close={close}>
    <p>Five tokens back the vault. When it accepts new prices, the value of your share of that basket can rise or fall.</p>
    <Allocation vault={vault} />
    <div className="info-pair">
      <Coin symbol="eUSD" size={42} /><div><h3>eUSD changes in quantity</h3>
        <p>The vault counts one eUSD per dollar of reserve value. A rebase changes your balance while your share count stays fixed.</p>
      </div>
    </div>
    <div className="info-pair">
      <Coin symbol="weUSD" size={42} /><div><h3>weUSD changes in value</h3>
        <p>Wrap one share into one weUSD. Your token count stays fixed and its eUSD value follows the basket.</p>
      </div>
    </div>
    <Pair label="1 weUSD now">{fmt(vault.rate)} eUSD</Pair>
    <p className="help">Redemption returns the underlying test tokens in proportion to your shares. The dollar value is an accounting unit.</p>
    <Primary onClick={() => simulate()}>Simulate a rebase <Icon name="arrow" /></Primary>
  </Panel>;
}

export function AssetDetails({ symbol, vault, close, simulate }: {
  symbol: SymbolName; vault: Protocol; close: () => void; simulate: (index: number) => void;
}) {
  const { name, feed, source: provider } = assets[symbol];
  const index = symbols.indexOf(symbol);
  const row = vault.basket[index];
  const total = vault.basket.reduce((sum, item) => sum + item.value_usd, 0n);
  const pending = vault.pending;
  return <Panel title={symbol} close={close}>
    <div className="profile" style={{ "--tone": palette[index] } as CSSProperties}>
      <div className="compass">
        <svg aria-hidden="true" width="100%" viewBox="0 0 140 140" fill="none" stroke="currentColor">
          <circle cx="70" cy="70" r="64" pathLength="300" strokeDasharray=".5 2.5" strokeWidth="4" opacity=".5" />
          <circle cx="70" cy="70" r="55" strokeOpacity=".14" strokeWidth="5" />
          <circle cx="70" cy="70" r="55" stroke="var(--tone)" strokeWidth="5" strokeLinecap="round"
            pathLength="100" strokeDasharray={weight(row.value_usd, total) + " 100"} transform="rotate(-90 70 70)" />
        </svg>
        <Coin symbol={symbol} size={56} />
      </div>
      <div><small>{name} · {weight(row.value_usd, total).toFixed(2)}% of reserve</small><strong>{money(row.value_usd)}</strong></div>
    </div>
    <Details rows={[
      ["Pool balance", fmt(row.pool_balance) + " " + symbol],
      ["Reserved claims", fmt(row.reserved_claims) + " " + symbol],
      ["Accepted price", money(row.price_usd, USD)],
      ["Observed", utc(row.price_obs_ts)],
      ["Reserve value", money(row.value_usd, USD)],
      ["Basket weight", weight(row.value_usd, total).toFixed(4) + "%"],
      ["Price source", provider],
      [feed + " feed", vault.live[feed] === null ? "Unavailable" : vault.live[feed] ? "Live" : symbol === "tCETES" ? "Simulated" : "Fallback"],
      ...(symbol === "tCETES" ? [["MXN/USD feed", vault.live.MXN === null ? "Unavailable" : vault.live.MXN ? "Live" : "Fallback"] as [string, string]] : []),
      ["Token contract", <ExplorerLink key="token" id={row.token} />],
    ]} />
    {pending && <div className="notice warning">Pending {money(pending.prices[index], USD)} · {utc(pending.obs_ts[index])}</div>}
    {symbol === "tCETES" && <p className="help">The oracle multiplies a simulated local bond value, starting at 1.08 MXN, by MXN/USD.</p>}
    {(symbol === "tAAPL" || symbol === "tNVDA") && <p className="help">The Pyth adapter uses a relayed 24/7 equity index. If unavailable, the oracle starts from {symbol === "tAAPL" ? "$200" : "$160"} before simulated shocks.</p>}
    <button className="secondary large" onClick={() => simulate(index)}>Simulate a price change <Icon name="arrow" /></button>
  </Panel>;
}

function SnapshotRows({ vault, pending = false }: { vault: Protocol; pending?: boolean }) {
  const data = pending && vault.pending ? vault.pending : vault.accepted;
  return <div className="snapshot-list">{symbols.map((sym, i) =>
    <div className="snapshot-line" key={sym}>
      <Coin symbol={sym} size={30} />
      <div><strong>{sym}</strong><small>{priceSource(vault, sym)} · {assets[sym].source}</small></div>
      <div><strong>{money(data.prices[i], USD)}</strong><small className="timestamp">{utc(data.obs_ts[i])}</small></div>
    </div>)}</div>;
}

export function VaultDetails({ vault, close }: { vault: Protocol; close: () => void }) {
  const pending = vault.pending;
  return <Panel title="Vault details" close={close}>
    {vault.status !== "Live" && <div className="sync-invite">
      <p>{pending ? "A large price move needs another sync. Waiting alone won’t update the vault." :
        "A sync checks whether the vault can accept fresh prices."}</p>
      <a className="link" href="#simulator/shared" onClick={close}>Check price sync <Icon name="right" /></a>
    </div>}
    <Allocation vault={vault} />
    <Details rows={[
      ["Valuation", <Status key="valuation" value={vault.status} />],
      ["Net asset value", money(vault.supply, USD)],
      ["eUSD supply", fmt(vault.supply) + " eUSD"],
      ["Total shares", fmt(vault.totalShares, SHARES)],
      ["Locked seed shares", fmt(vault.lockedSeed, SHARES)],
      ["1 weUSD", fmt(vault.rate, USD, USD, USD) + " eUSD"],
      ["Minting", vault.mintPaused ? "Paused" : "Open"],
      ["Oldest observation", utc(vault.minObs)],
    ]} />
    {pending && <>
      <h3>Pending snapshot</h3>
      <p className="help">Tripped at {utc(pending.tripped_at)}. A new, agreeing observation after 15 minutes can confirm a large move within price bounds.</p>
      <Details rows={[["Pending NAV", money(pending.new_nav, USD)], ["Partial", pending.partial ? "Yes" : "No"]]} />
      <SnapshotRows vault={vault} pending />
    </>}
    <h3>Accepted snapshot</h3>
    <p className="help">Prices and times reflect the last accepted readings. Source labels show upstream availability now. Testnet shocks can change either live or fallback prices.</p>
    <SnapshotRows vault={vault} />
    <p className="help">tCETES combines its local bond price with MXN/USD. Select it in the basket to inspect both feeds. Each equity feed uses a fallback until its Pyth update arrives.</p>
    <details className="more"><summary>Testnet contracts</summary>
    <Details rows={[
      ["Elastic vault", <ExplorerLink key="vault" id={contracts.elasticVault} />],
      ["weUSD wrapper", <ExplorerLink key="we" id={contracts.weUsd} />],
      ["Stress oracle", <ExplorerLink key="oracle" id={contracts.stressOracle} />],
      ["Basket faucet", <ExplorerLink key="faucet" id={contracts.basketFaucet} />],
      ["Pyth adapter", <ExplorerLink key="pyth" id={contracts.pythPriceAdapter} />],
      ["Tranche vault", <ExplorerLink key="tranche" id={v2.trancheVault} />],
      ["xBASKET", <ExplorerLink key="junior" id={v2.xBasket} />],
    ]} /></details>
  </Panel>;
}

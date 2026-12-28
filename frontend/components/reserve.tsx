import { useState } from "react";
import { assets, contracts, feeds, symbols, type Protocol, type SymbolName } from "@/lib/model";
import { formatUnits as fmt, money, SHARES, USD, utc, weight } from "@/lib/units";
import { Coin, Details, ExplorerLink, Icon, Panel, Status } from "./ui";

type VaultProps = { vault: Protocol; details: () => void };

export function ReserveHeader({ vault, details }: VaultProps) {
  return <>
    <section className="reserve-header" aria-label="Protocol overview">
      <div className="reserve-copy">
        <div className="reserve-label">
          <h1>Total reserve value</h1>
          <button className="info" aria-label="View vault details" onClick={details}><Icon name="info" size={16} /></button>
          <Status value={vault.status} />
        </div>
        <div className="nav-value" title={money(vault.supply, USD)}>{money(vault.supply)}</div>
        <dl className="metrics">
          <div><dt>eUSD price</dt><dd>$1.00</dd></div>
          <div><dt>Total shares</dt><dd title={fmt(vault.totalShares, SHARES)}>{fmt(vault.totalShares, SHARES, 4, 2)}</dd></div>
          <div><dt>weUSD rate</dt><dd title={fmt(vault.rate) + " eUSD"}>{fmt(vault.rate, USD, 5, 4)} <span>eUSD</span></dd></div>
        </dl>
      </div>
    </section>
    {(vault.status !== "Live" || vault.mintPaused || vault.pending) &&
      <div className="notice warning">
        <Icon name="caution" />
        <div>
          {vault.mintPaused && "Minting is paused. "}
          {vault.status === "Partial" && "A stale feed kept its last accepted price. "}
          {vault.status === "CircuitBreakerTripped" && "The circuit breaker froze the accepted prices. "}
          {vault.pending && "Pending NAV is " + money(vault.pending.new_nav) + ". "}
          In-kind redemption remains open.
        </div>
        <button className="link" onClick={details}>View snapshot <Icon name="right" size={15} /></button>
      </div>}
  </>;
}

export function ReserveBasket({ vault, details }: VaultProps) {
  const [selected, select] = useState<SymbolName | null>(null);
  const [hovered, hover] = useState<SymbolName | null>(null);
  const total = vault.basket.reduce((sum, item) => sum + item.value_usd, 0n);
  const weights = vault.basket.map(item => weight(item.value_usd, total));
  const liveFeeds = feeds.filter(feed => vault.live[feed]).length;
  const simulated = vault.live.CETES ? 0 : 1;
  const fallback = feeds.length - liveFeeds - simulated;
  return <section className="card basket-card">
    <div className="section-title">
      <h2>Reserve basket</h2>
      <button className="link details-link" onClick={details}>Vault details <Icon name="external" size={16} /></button>
    </div>
    <div className="allocation" aria-hidden="true" onMouseLeave={() => hover(null)}>
      {symbols.map((sym, i) => <div key={sym}
        onMouseEnter={() => hover(sym)} onClick={() => select(sym)}
        style={{ flexGrow: weights[i], background: assets[sym].color, opacity: !hovered || sym === hovered ? 1 : 0.35 }} />)}
    </div>
    <table className="assets-table" aria-label="Vault collateral at accepted prices">
      <thead><tr>
        <th>Asset</th><th className="pool-col">Pool balance</th><th>Price</th><th>Value</th><th>Weight</th><th aria-label="Details" />
      </tr></thead>
      <tbody onMouseLeave={() => hover(null)}>
        {vault.basket.map((item, i) => {
          const sym = symbols[i];
          return <tr key={sym} onClick={() => select(sym)}
            className={hovered === sym ? "highlight" : ""}
            onMouseEnter={() => hover(sym)}>
            <th scope="row">
              <button className="asset-link" aria-label={"View " + sym + " details"}
                onFocus={() => hover(sym)} onBlur={() => hover(null)}>
                <Coin symbol={sym} /><span>{sym}</span>
              </button>
            </th>
            <td className="pool-col" title={fmt(item.pool_balance)}>{fmt(item.pool_balance, USD, 4, 2)}</td>
            <td title={money(item.price_usd, USD)}>{money(item.price_usd, item.price_usd < 20_000_000n ? 4 : 2)}</td>
            <td title={money(item.value_usd, USD)}>{money(item.value_usd)}</td>
            <td>{weights[i].toFixed(2)}%</td>
            <td><Icon name="right" size={16} /></td>
          </tr>;
        })}
      </tbody>
    </table>
    <div className="basket-foot">
      <span><i className="dot good" />{liveFeeds} live {liveFeeds === 1 ? "feed" : "feeds"}</span>
      {fallback > 0 && <span><i className="dot muted-dot" />{fallback} fallback</span>}
      {simulated > 0 && <span><i className="dot" />{simulated} simulated</span>}
      <button className="info" aria-label="Explain oracle sources" onClick={details}><Icon name="info" size={15} /></button>
    </div>
    {selected && <AssetDetails symbol={selected} vault={vault} close={() => select(null)} />}
  </section>;
}

function source(vault: Protocol, symbol: SymbolName) {
  const { feed } = assets[symbol];
  if (symbol === "tCETES") return vault.live.MXN ? "Live FX" : "Fallback FX";
  return vault.live[feed] ? "Live" : "Fallback";
}

function AssetDetails({ symbol, vault, close }: { symbol: SymbolName; vault: Protocol; close: () => void }) {
  const { name, feed, source: provider } = assets[symbol];
  const index = symbols.indexOf(symbol);
  const row = vault.basket[index];
  const total = vault.basket.reduce((sum, item) => sum + item.value_usd, 0n);
  const pending = vault.pending;
  return <Panel title={symbol} close={close}>
    <div className="asset-name"><Coin symbol={symbol} size={42} />{name}</div>
    <Details rows={[
      ["Pool balance", fmt(row.pool_balance) + " " + symbol],
      ["Reserved claims", fmt(row.reserved_claims) + " " + symbol],
      ["Accepted price", money(row.price_usd, USD)],
      ["Observed", utc(row.price_obs_ts)],
      ["Reserve value", money(row.value_usd, USD)],
      ["Basket weight", weight(row.value_usd, total).toFixed(4) + "%"],
      ["Price source", provider],
      [feed + " feed", vault.live[feed] ? "Live" : symbol === "tCETES" ? "Simulated" : "Fallback"],
      ...(symbol === "tCETES" ? [["MXN/USD feed", vault.live.MXN ? "Live" : "Fallback"] as [string, string]] : []),
      ["Token contract", <ExplorerLink key="token" id={row.token} />],
    ]} />
    {pending && <div className="notice warning">Pending {money(pending.prices[index], USD)} · {utc(pending.obs_ts[index])}</div>}
    {symbol === "tCETES" && <p className="help">The oracle multiplies a simulated local bond value, starting at 1.08 MXN, by MXN/USD.</p>}
    {(symbol === "tAAPL" || symbol === "tNVDA") && <p className="help">The Pyth adapter uses a relayed 24/7 equity index. If unavailable, the oracle starts from {symbol === "tAAPL" ? "$200" : "$160"} before simulated shocks.</p>}
  </Panel>;
}

function SnapshotRows({ vault, pending = false }: { vault: Protocol; pending?: boolean }) {
  const data = pending && vault.pending ? vault.pending : vault.accepted;
  return <div className="snapshot-list">{symbols.map((sym, i) =>
    <div className="snapshot-line" key={sym}>
      <Coin symbol={sym} size={30} />
      <div><strong>{sym}</strong><small>{source(vault, sym)} · {assets[sym].source}</small></div>
      <div><strong>{money(data.prices[i], USD)}</strong><small>{utc(data.obs_ts[i])}</small></div>
    </div>)}</div>;
}

export function VaultDetails({ vault, close }: { vault: Protocol; close: () => void }) {
  const pending = vault.pending;
  return <Panel title="Vault details" close={close}>
    <p className="help">A rebase changes your eUSD balance while each eUSD stays at $1.00. One weUSD holds one share, so its eUSD value changes instead.</p>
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
    <p className="help">tCETES uses two feeds, a {vault.live.CETES ? "live" : "simulated"} bond price and {vault.live.MXN ? "live" : "fallback"} MXN/USD. Each equity feed uses a fallback until its Pyth update arrives.</p>
    <h3>Testnet contracts</h3>
    <Details rows={[
      ["Elastic vault", <ExplorerLink key="vault" id={contracts.elasticVault} />],
      ["weUSD wrapper", <ExplorerLink key="we" id={contracts.weUsd} />],
      ["Stress oracle", <ExplorerLink key="oracle" id={contracts.stressOracle} />],
      ["Basket faucet", <ExplorerLink key="faucet" id={contracts.basketFaucet} />],
      ["Pyth adapter", <ExplorerLink key="pyth" id={contracts.pythPriceAdapter} />],
    ]} />
  </Panel>;
}

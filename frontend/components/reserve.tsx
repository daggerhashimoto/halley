import { type CSSProperties } from "react";
import { palette } from "@/velorum/marks";
import { Allocation, Pair } from "./instruments";
import { assets, contracts, legacy, reference, v2, symbols, type Protocol, type SymbolName } from "@/lib/model";
import { dollarValue, money, price, quantity, SHARES, utc, weight } from "@/lib/units";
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
  if (!legacy) return "Simulated";
  if (symbol === "tCETES") return vault.live.MXN ? "Live FX" : "Fallback FX";
  return vault.live[feed] ? "Live" : "Fallback";
}

export function About({ vault, close, simulate }: { vault: Protocol; close: () => void; simulate: () => void }) {
  return <Panel title="How eUSD works" close={close}>
    <p>{legacy ? "Five tokens back this vault." :
      "The All-Weather basket combines corporate credit, US Treasury bills, Mexican government bills and gold."} When the vault accepts new prices, your share of the basket can rise or fall.</p>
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
    <Pair label="1 weUSD now">{quantity(vault.rate)} eUSD</Pair>
    <p className="help">Redemption returns the underlying test tokens in proportion to your shares. The dollar value is an accounting unit.</p>
    <Primary onClick={() => simulate()}>Simulate a rebase <Icon name="arrow" /></Primary>
  </Panel>;
}

const exposure = {
  deJAAA: "This token models AAA-rated slices of pooled corporate loans. It accounts for over half the starting basket, so a move in credit prices has the largest effect.",
  deJTRSY: "This token models short-term US government debt. Its price can change as interest accrues or market yields move.",
  CETES: "This token models Mexican government bills. Its dollar price reflects both the bills and the peso. A weaker peso can offset interest earned.",
  XAUM: "This token models the dollar price of gold. It can rise or fall independently of the three credit and government debt positions.",
};

export function AssetDetails({ symbol, vault, close, simulate }: {
  symbol: SymbolName; vault: Protocol; close: () => void; simulate: (index: number) => void;
}) {
  const { name, feed, source: provider } = assets[symbol];
  const index = symbols.indexOf(symbol);
  const row = vault.basket[index];
  const ref = reference.assets.find(asset => asset.symbol === symbol);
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
    {ref && <p className="help">{exposure[symbol as keyof typeof exposure]}</p>}
    <Details rows={[
      ["Pool balance", quantity(row.pool_balance, row.token_decimals) + " " + symbol],
      ["Reserved claims", quantity(row.reserved_claims, row.token_decimals) + " " + symbol],
      ["Accepted price", price(row.price_usd)],
      ["Testnet reading", utc(row.price_obs_ts)],
      ["Reserve value", dollarValue(row.value_usd)],
      ["Basket weight", weight(row.value_usd, total).toFixed(2) + "%"],
      [legacy ? "Price source" : "Modeled on", provider],
      ...(ref ? [
        ["Starting weight", ref.targetBps / 100 + "%"],
        ["RedStone snapshot", price(BigInt(ref.price8) / 10n)],
        ["Snapshot time", utc(Date.parse(ref.observedAtUtc) / 1000)],
      ] as [string, string][] : []),
      [feed + " feed", vault.live[feed] === null ? "Unavailable" : vault.live[feed] ? "Live" : ref || symbol === "tCETES" ? "Simulated" : "Fallback"],
      ...(symbol === "tCETES" ? [["MXN/USD feed", vault.live.MXN === null ? "Unavailable" : vault.live.MXN ? "Live" : "Fallback"] as [string, string]] : []),
      ["Token contract", <ExplorerLink key="token" id={row.token} />],
    ]} />
    {pending && <div className="notice warning">Pending {price(pending.prices[index])} · {utc(pending.obs_ts[index])}</div>}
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
      <div><strong>{price(data.prices[i])}</strong><small className="timestamp">{utc(data.obs_ts[i])}</small></div>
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
      ["Net asset value", money(vault.supply)],
      ["eUSD supply", quantity(vault.supply) + " eUSD"],
      ["Total shares", quantity(vault.totalShares, SHARES)],
      ["Locked seed shares", quantity(vault.lockedSeed, SHARES)],
      ["1 weUSD", quantity(vault.rate) + " eUSD"],
      ["Minting", vault.mintPaused ? "Paused" : "Open"],
      ["Oldest observation", utc(vault.minObs)],
    ]} />
    {pending && <>
      <h3>Pending snapshot</h3>
      <p className="help">Tripped at {utc(pending.tripped_at)}. A new, agreeing observation after 15 minutes can confirm a large move within price bounds.</p>
      <Details rows={[["Pending NAV", money(pending.new_nav)], ["Partial", pending.partial ? "Yes" : "No"]]} />
      <SnapshotRows vault={vault} pending />
    </>}
    <h3>Accepted snapshot</h3>
    <p className="help">{legacy ? "Prices and times reflect the last accepted readings. Testnet shocks can change live or fallback prices." :
      "These are simulated Testnet prices. The starting values come from a RedStone snapshot taken on " + reference.capturedAtUtc.slice(0, 10) +
      ". Shared simulations can change them. Times below show when the vault read them."}</p>
    <SnapshotRows vault={vault} />
    {legacy ? <p className="help">tCETES combines its local bond price with MXN/USD. Select it in the basket to inspect both feeds. Each equity feed uses a fallback until its Pyth update arrives.</p> :
      <p className="help">Starting weights are {reference.assets.map(a => a.targetBps / 100 + "% " + a.symbol).join(", ")}. Market moves change these weights. Minting and redemption follow the current mix.</p>}
    <details className="more"><summary>Testnet contracts</summary>
    <Details rows={[
      ["Elastic vault", <ExplorerLink key="vault" id={contracts.elasticVault} />],
      ["weUSD wrapper", <ExplorerLink key="we" id={contracts.weUsd} />],
      ["Stress oracle", <ExplorerLink key="oracle" id={contracts.stressOracle} />],
      ["Basket faucet", <ExplorerLink key="faucet" id={contracts.basketFaucet} />],
      ...("pythPriceAdapter" in contracts ? [["Pyth adapter", <ExplorerLink key="pyth" id={contracts.pythPriceAdapter} />] as [string, React.ReactNode]] : []),
      ["Tranche vault", <ExplorerLink key="tranche" id={v2.trancheVault} />],
      ["xBASKET", <ExplorerLink key="junior" id={v2.xBasket} />],
    ]} /></details>
  </Panel>;
}

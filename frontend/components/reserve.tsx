import { type CSSProperties, type ReactNode } from "react";
import { Allocation, Pair } from "./instruments";
import { type Protocol, type SymbolName } from "@/lib/model";
import { defaultVault, vaultPalette, type VaultConfig } from "@/lib/vaults";
import { dollarValue, money, price, quantity, SHARES, utc, weight } from "@/lib/units";
import { useVault } from "./vault-context";
import { Optical } from "./optical";
import { Coin, Details, ExplorerLink, Icon, Panel, Status, Primary } from "./ui";

type VaultProps = { vault: Protocol; details: () => void };

export function ReserveNotice({ vault, details, risk }: VaultProps & { risk?: boolean }) {
  const cfg = useVault();
  const { eUSD, xBASKET } = cfg.tokens;
  if (risk && vault.status !== "Live") return <a className="notice warning risk-notice" href="#simulator/shared">
    <Icon name="clock" />
    <span>Deposits and {xBASKET} withdrawals need {vault.status === "Partial" ? "fresh prices." : "price confirmation."}</span>
    <span>Check sync</span><Icon name="right" size={16} />
  </a>;
  return <>
    {(vault.status !== "Live" || vault.mintPaused || vault.pending) &&
      <div className="notice warning">
        <Icon name="caution" />
        <div>
          {vault.status === "Partial" && "Some prices are out of date. "}
          {vault.status === "CircuitBreakerTripped" && "A large price move needs confirmation. "}
          {vault.mintPaused ? `Minting is paused. You can still redeem ${eUSD} for basket tokens.` :
            `You can still mint and redeem ${eUSD} at the last accepted prices.`}
        </div>
        {vault.status !== "Live" ?
          <a className="link" href="#simulator/shared">Check price sync <Icon name="right" size={15} /></a> :
          <button className="link" onClick={details}>Vault details <Icon name="right" size={15} /></button>}
      </div>}
  </>;
}

export function priceSource(vault: Protocol, symbol: SymbolName, cfg: VaultConfig = defaultVault) {
  const meta = cfg.assets[symbol];
  if (vault.live[meta?.feed ?? symbol] === null) return "Unavailable";
  return meta && !meta.mutableShock ? "LayerZero V2" : "Simulated";
}

export function About({ vault, close, simulate }: { vault: Protocol; close: () => void; simulate: () => void }) {
  const cfg = useVault();
  const { eUSD, weUSD } = cfg.tokens;
  return <Panel title={`How ${eUSD} works`} close={close}>
    <p className="intro">You hold 1 {eUSD} for every $1 your share of the basket is worth.</p>
    <div className="info-pair">
      <Coin symbol="eUSD" size={42} /><div><h3>{eUSD} · Your balance adjusts</h3>
        <p>When the vault accepts new prices, it adjusts your balance. This is called a rebase. You keep the same number of shares.</p>
      </div>
    </div>
    <Details rows={[
      ["Starting balance", `100 ${eUSD}`],
      ["If the basket gains 5%", `105 ${eUSD}`],
      ["If the basket loses 5%", `95 ${eUSD}`],
    ]} />
    <div className="info-pair">
      <Coin symbol="weUSD" size={42} /><div><h3>{weUSD} · The token price adjusts</h3>
        <p>Each {weUSD} represents one share. You keep the same number of tokens as their value rises or falls with the basket.</p>
      </div>
    </div>
    <Pair label={`1 ${weUSD} now`}>{quantity(vault.rate)} {eUSD}</Pair>
    <p className="help">When you redeem, you receive your share of each token in the basket.</p>
    <Primary onClick={() => simulate()}>Simulate a rebase <Icon name="arrow" /></Primary>
  </Panel>;
}

export function AssetDetails({ symbol, vault, close, simulate }: {
  symbol: SymbolName; vault: Protocol; close: () => void; simulate: (index: number) => void;
}) {
  const cfg = useVault();
  const meta = cfg.assets[symbol];
  const { name, feed, source: provider, exposure } = meta;
  const index = cfg.symbols.indexOf(symbol);
  const colors = vaultPalette(cfg);
  const row = vault.basket[index];
  const ref = cfg.reference.assets.find(asset => asset.symbol === symbol);
  const total = vault.basket.reduce((sum, item) => sum + item.value_usd, 0n);
  const pending = vault.pending;
  return <Panel title={symbol} close={close}>
    <div className="profile" style={{ "--tone": colors[index] } as CSSProperties}>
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
    {exposure && <p className="help">{exposure}</p>}
    <Details rows={[
      ["Pool balance", quantity(row.pool_balance, row.token_decimals) + " " + symbol],
      ["Reserved claims", quantity(row.reserved_claims, row.token_decimals) + " " + symbol],
      ["Accepted price", price(row.price_usd)],
      ["Testnet reading", utc(row.price_obs_ts)],
      ["Reserve value", dollarValue(row.value_usd)],
      ["Basket weight", weight(row.value_usd, total).toFixed(2) + "%"],
      ["Modeled on", provider],
      ...(ref ? [
        ["Starting weight", ref.targetBps / 100 + "%"],
        [meta.mutableShock ? "RedStone snapshot" : "Initial rate", price(BigInt(ref.price8) / 10n)],
        ["Snapshot time", utc(Date.parse(ref.observedAtUtc) / 1000)],
      ] as [string, string][] : []),
      [feed + " feed", priceSource(vault, symbol, cfg)],
      ["Token contract", <ExplorerLink key="token" id={row.token} />],
    ]} />
    {pending && <div className="notice warning">Pending {price(pending.prices[index])} · {utc(pending.obs_ts[index])}</div>}
    <button className="secondary large" onClick={() => simulate(index)}>Simulate a price change <Icon name="arrow" /></button>
  </Panel>;
}

function SnapshotRows({ vault, pending = false }: { vault: Protocol; pending?: boolean }) {
  const cfg = useVault();
  const data = pending && vault.pending ? vault.pending : vault.accepted;
  return <div className="snapshot-list">{cfg.symbols.map((sym, i) =>
    <div className="snapshot-line" key={sym}>
      <Coin symbol={sym} size={30} />
      <div><strong>{sym}</strong><small>{priceSource(vault, sym, cfg)} · {cfg.assets[sym].source}</small></div>
      <div><strong>{price(data.prices[i])}</strong><small className="timestamp">{utc(data.obs_ts[i])}</small></div>
    </div>)}</div>;
}

export function VaultDetails({ vault, close }: { vault: Protocol; close: () => void }) {
  const cfg = useVault();
  const { eUSD, weUSD, sUSD, xBASKET } = cfg.tokens;
  const pending = vault.pending;
  const contractRows: [string, ReactNode][] = [
    [`Elastic vault (${eUSD})`, <ExplorerLink key="vault" id={cfg.contracts.elasticVault} />],
    [`${weUSD} wrapper`, <ExplorerLink key="we" id={cfg.contracts.weUsd} />],
    ...(cfg.contracts.crossChainRateOracle
      ? [[`Cross-chain oracle`, <ExplorerLink key="ccoracle" id={cfg.contracts.crossChainRateOracle} />] as [string, ReactNode]]
      : []),
    ["Stress oracle", <ExplorerLink key="oracle" id={cfg.contracts.stressOracle} />],
    ...(cfg.contracts.basketFaucet
      ? [["Basket faucet", <ExplorerLink key="faucet" id={cfg.contracts.basketFaucet} />] as [string, ReactNode]]
      : []),
    [`Tranche vault (${sUSD})`, <ExplorerLink key="tranche" id={cfg.riskSplit.trancheVault} />],
    [xBASKET, <ExplorerLink key="junior" id={cfg.riskSplit.xBasket} />],
    ...(cfg.zapper
      ? [["USDC Zapper", <ExplorerLink key="zapper" id={cfg.zapper.contract} />] as [string, ReactNode]]
      : []),
  ];
  const nav = money(vault.supply);
  return <Panel title={<><Icon name="basket" size={21} />{cfg.name}<span className="sr-only"> · Vault details</span></>} close={close}>
    <div className="vault-sheet optical-cover">
      <Optical scene="vault" />
      <dl>
        <dt>Net asset value</dt>
        <dd style={{ "--characters": nav.length } as CSSProperties}>{nav}</dd>
      </dl>
    </div>
    {vault.status !== "Live" && <div className="sync-invite">
      <p>{pending ? "A large price move needs another sync. Waiting alone won’t update the vault." :
        "A sync checks whether the vault can accept fresh prices."}</p>
      <a className="link" href="#simulator/shared" onClick={close}>Check price sync <Icon name="right" size={15} /></a>
    </div>}
    <Allocation vault={vault} />
    <Details rows={[
      ["Valuation", <Status key="valuation" value={vault.status} />],
      [`${eUSD} supply`, quantity(vault.supply) + " " + eUSD],
      ["Total shares", quantity(vault.totalShares, SHARES)],
      ["Locked seed shares", quantity(vault.lockedSeed, SHARES)],
      [`1 ${weUSD}`, quantity(vault.rate) + " " + eUSD],
      ["Senior yield share", cfg.seniorShare + "%"],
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
    <p className="help">{cfg.oracleHelp}</p>
    <SnapshotRows vault={vault} />
    <p className="help">Starting weights are {cfg.reference.assets.map(a => a.targetBps / 100 + "% " + a.symbol).join(", ")}. Market moves change these weights. Minting and redemption follow the current mix.</p>
    <details className="more"><summary>Testnet contracts</summary>
    <Details rows={contractRows} /></details>
  </Panel>;
}

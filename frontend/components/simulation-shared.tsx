import { useEffect, useRef, useState, type ReactNode } from "react";
import { assets, legacy, symbols, type Protocol, type Receipt, type TradeContext } from "@/lib/model";
import type { PriceRule, Reading, SyncResult } from "@/lib/read";
import { confirmationDelay, syncExplanation } from "@/lib/simulation";
import { DOLLAR, dollarValue, formatUnits as fmt, money, price, utc } from "@/lib/units";
import { Pair } from "./instruments";
import { priceSource } from "./reserve";
import { Coin, ExplorerLink, Icon, Primary, Ticket } from "./ui";
import { SharedPriceEditor } from "./simulation-editor";
import { RebaseImpact } from "./simulation-results";
import { PriceLimits } from "./price-limits";

type Props = { context: TradeContext; details: () => void; last?: Receipt; mode: ReactNode };
type MarketRead<T> = { key: string; snapshot: Protocol; value: T };

// A feed can fail while the vault still returns a valid sync preview, or vice versa.
// Tie both results to the refresh that requested them, including manual retries.
function useMarket(vault: Protocol, hash?: string) {
  const [attempt, setAttempt] = useState(0);
  const [feeds, setFeeds] = useState<MarketRead<Reading[]>>();
  const [rules, setRules] = useState<MarketRead<PriceRule[] | null>>();
  const [sync, setSync] = useState<MarketRead<SyncResult | null>>();
  // Hold compatible values on screen during background refreshes. Manual
  // retries, new transactions and a changed reserve invalidate them immediately.
  const key = [hash, attempt, vault.status, vault.supply, vault.totalShares, ...vault.accepted.prices,
    ...vault.accepted.obs_ts, vault.pending?.tripped_at, ...(vault.pending?.prices ?? []),
    ...(vault.pending?.obs_ts ?? [])].join("/");
  useEffect(() => {
    let current = true;
    const lib = import("@/lib/read");
    lib.then(m => m.readPriceRules()).catch(() => null).then(value => {
      if (current) setRules({ key, snapshot: vault, value });
    });
    lib.then(m => m.readMarket()).catch(() => symbols.map(() => null)).then(value => {
      if (current) setFeeds({ key, snapshot: vault, value });
    });
    lib.then(m => m.previewSync()).catch(() => null).then(value => {
      if (current) setSync({ key, snapshot: vault, value });
    });
    return () => { current = false; };
  }, [vault, key]);
  return {
    readings: feeds?.key === key ? feeds.value : undefined,
    rules: rules?.key === key ? rules.value : undefined,
    preview: sync?.key === key ? sync.value : undefined,
    updating: (sync?.key === key && sync.snapshot !== vault) || (feeds?.key === key && feeds.snapshot !== vault),
    retry: () => setAttempt(n => n + 1),
  };
}

const verdict = {
  Applied: "Prices can update", Partial: "Some prices would stay", Tripped: "Prices would freeze",
};
const recoveryVerdict = {
  Applied: "Ready to sync", Partial: "Stale prices remain", Tripped: "Still on hold",
};

function Forecast({ preview, retry, stale, refresh, updating, recovering }: {
  preview?: SyncResult | null; retry: () => void; stale: boolean; refresh: () => void; updating: boolean;
  recovering: boolean;
}) {
  const change = preview?.rebase && preview.rebase.after - preview.rebase.before;
  return <section className="sync-forecast">
    <h1>{recovering ? "Can prices go live?" : "What would a sync do?"}</h1>
    <div className="sync-preview" role="status" aria-busy={updating}>
      {stale ? <>
        <p>The vault changed during the preview. Refresh to compare the latest prices.</p>
        <button className="link" onClick={refresh}>Refresh prices</button>
      </> : preview ? <>
        <span className={"status " + (preview.outcome === "Applied" ? "good" : "warning")}>
          <i className="dot" />{(recovering ? recoveryVerdict : verdict)[preview.outcome]}
        </span>
        <p>{recovering && preview.outcome === "Tripped" ?
          "The vault would keep its current prices. Risk split deposits and xBASKET withdrawals would stay on hold." :
          change === undefined ? syncExplanation[preview.outcome] : <>
          {preview.outcome === "Partial" && "Some prices are stale. "}
          The reserve would {change === 0n ? "stay the same" :
            <>{change > 0n ? "rise" : "fall"} by <strong className={change > 0n ? "gain" : "loss"}>
              {dollarValue(change > 0n ? change : -change)}</strong></>}.
        </>} {updating ? "Refreshing prices…" : "This preview sends no transaction."}</p>
      </> : preview === null ? <>
        <p>Couldn’t preview a sync.</p>
        <button className="link" onClick={retry}>Retry</button>
      </> : <p>Checking the latest prices with the vault…</p>}
    </div>
  </section>;
}

function OraclePrices({ vault, readings, retry, details }: {
  vault: Protocol; readings?: Reading[]; retry: () => void; details: () => void;
}) {
  return <section className="oracle-prices">
    <h2>Vault and oracle prices</h2>
    <table className="market-table" aria-label="Accepted vault prices and latest oracle readings">
      <thead><tr><th>Asset</th><th>Source</th><th>Vault price</th><th>Latest oracle</th></tr></thead>
      <tbody>{vault.basket.map((row, i) => {
        const asset = symbols[i];
        const source = priceSource(vault, asset);
        const quote = readings?.[i];
        const tag = <span className="feed-source" data-live={source.startsWith("Live")}
          data-composite={asset === "tCETES"}>{source}</span>;
        return <tr key={asset}>
          <th scope="row"><span className="token-name"><Coin symbol={asset} size={29} />{asset}</span>{tag}</th>
          <td>{tag}</td>
          <td>{price(row.price_usd)}</td>
          <td>{quote ? price(quote.price / DOLLAR) :
            quote === null ? <span className="warning">Unavailable</span> : "…"}</td>
        </tr>;
      })}</tbody>
    </table>
    {readings?.includes(null) && <div role="status" className="feed-error">
      <p>Some oracle readings are unavailable.</p>
      <button className="link" onClick={retry}>Retry readings</button>
    </div>}
    <div className="oracle-links">
      <details className="more oracle-rules">
        <summary>How prices are checked</summary>
        <p>The vault uses its last accepted prices until someone syncs it with the oracle. If a price is stale, the vault can keep the previous reading. A large move may need a second sync after 15 minutes.</p>
        {legacy ? <p>A live source has responded. Fallback uses a test price. tCETES combines a simulated bond price with the peso exchange rate.</p> :
          <p>Each Testnet price starts from a RedStone snapshot. Shared changes affect one token at a time. CETES already includes the peso exchange rate. Reset restores all four starting prices.</p>}
        <dl>{symbols.map((s, i) => {
          const sample = readings?.[i];
          return <div key={s}><dt>{s} · {assets[s].source}</dt>
            <dd>Vault · {utc(vault.basket[i].price_obs_ts)}</dd>
            <dd>Oracle · {sample ? "$" + fmt(sample.price, 14) + " · " + utc(sample.timestamp) : sample === null ? "Unavailable" : "Checking…"}</dd>
          </div>;
        })}</dl>
      </details>
      <button className="link" onClick={details}>{vault.pending ? "Review pending prices" : "Vault details"}
        <Icon name="external" size={16} /></button>
    </div>
  </section>;
}

function HoldTime({ trippedAt }: { trippedAt: bigint }) {
  const earliest = trippedAt + confirmationDelay;
  const remainingMinutes = () => Math.ceil((Number(earliest) * 1000 - Date.now()) / 60_000);
  const [minutes, setMinutes] = useState(remainingMinutes);
  useEffect(() => {
    const tick = window.setInterval(() => setMinutes(remainingMinutes()), 15_000);
    return () => window.clearInterval(tick);
  }, [earliest]);
  return <p>Earliest confirmation{minutes > 0 ? " · about " + minutes + " min left" : ""}<br />
    <strong>{utc(earliest)}</strong>
    {minutes <= 0 && <><br />Check again to see whether the latest prices qualify.</>}
  </p>;
}

export function SharedSimulator({ context, details, last, mode }: Props) {
  const { vault, wallet, busy, balances, loadError, review, connect } = context;
  const market = useMarket(vault, last?.hash);
  const { preview } = market;
  const recovering = vault.status !== "Live";
  const rebase = preview?.rebase;
  const stale = !!rebase && (rebase.before !== vault.supply || rebase.shares !== vault.totalShares);
  const checking = context.refreshing || market.updating || preview === undefined;
  const waiting = recovering && (stale || preview?.outcome !== "Applied");
  const [editing, setEditing] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);

  function closeEditor() {
    setEditing(false);
    requestAnimationFrame(() => editButton.current?.focus({ preventScroll: true }));
  }

  function reviewSync() {
    if (preview && !stale && !checking) {
      review({ method: "sync_rebase", preview: preview.outcome, rebase }, "Sync vault prices");
    }
  }
  const disabled = busy || !balances || !!loadError || !preview || stale || checking;

  return <>
    <div className={recovering ? "shared-info recovering" : "shared-info"}>
      <Forecast preview={preview} retry={market.retry} stale={stale} refresh={context.refresh}
        updating={market.updating} recovering={recovering} />
      <OraclePrices vault={vault} readings={market.readings} retry={market.retry} details={details} />
    </div>
    <Ticket title="Shared Testnet actions">
      {mode}
      {editing ? <SharedPriceEditor context={context} readings={market.readings} rules={market.rules}
        back={closeEditor} done={() => setEditing(false)} /> : <>
        <h2>{recovering ? waiting ? "Why prices are on hold" : "Restore live prices" : "Update Testnet prices"}</h2>
        {recovering ? <div className="sync-recovery">
          {vault.pending && market.rules && <PriceLimits rules={market.rules} accepted={vault.accepted.prices}
            prices={vault.pending.prices} />}
          {vault.pending && market.rules === null && <p>Individual price limits are unavailable. The vault still checks them.</p>}
          {vault.pending && waiting && <>
            <p>A second sync can confirm the move after 15 minutes. New readings must be within 2% of the pending prices and inside the allowed range.</p>
            <HoldTime key={String(vault.pending.tripped_at)} trippedAt={vault.pending.tripped_at} />
          </>}
          {!vault.pending && <p>{vault.status === "Partial" ?
            "At least one price is stale. All prices must be fresh for Risk split deposits." :
            "There’s no pending price set. A sync will check the current readings against the vault’s limits."}</p>}
          {!waiting && <p>The vault is ready to accept fresh prices. Review and sign a sync to apply them for everyone.</p>}
        </div> : <ol className="token-steps">
          <li><i aria-hidden="true">1</i>
            <div><strong>Change oracle prices</strong>
              <span>Optional. This changes the price feed for everyone.</span>
              <button ref={editButton} className="link detail-link" onClick={() => setEditing(true)}>
                Edit shared prices <Icon name="right" size={16} />
              </button>
            </div>
          </li>
          <li><i aria-hidden="true">2</i>
            <div><strong>Sync the vault</strong>
              <span>Checks the current feed and can change everyone’s eUSD balance and the value of weUSD.</span>
            </div>
          </li>
        </ol>}
        {rebase && !stale ? <RebaseImpact rebase={rebase} balances={balances} /> :
          !recovering && <Pair label="Current reserve">{money(vault.supply)}</Pair>}
        {waiting ? <Primary disabled={checking || busy} onClick={context.refresh}>
          {checking ? "Checking prices…" : "Check again"} <Icon name="sync" />
        </Primary> : wallet ? <Primary disabled={disabled} onClick={reviewSync}>
          Review sync <Icon name="sync" /></Primary> :
          <Primary disabled={busy} onClick={connect}>Connect wallet <Icon name="wallet" /></Primary>}
        <p className="ticket-note">{recovering ? waiting ?
          "Checking is free. Only a signed sync can update prices." :
          "The pool still checks its backing before each trade." :
          "Each action needs a separate approval."}</p>
        {waiting && wallet && preview && !stale && <button className="link more-link" disabled={disabled}
          onClick={reviewSync}>Review sync <Icon name="right" size={16} /></button>}
        {recovering && <button className="link more-link" ref={editButton} onClick={() => setEditing(true)}>
          Edit shared prices <Icon name="right" size={16} />
        </button>}
        {last?.hash && <div className="last-sync">
          <span>Your last action · {last.label}{last.outcome && " · " + last.outcome}</span>
          <ExplorerLink id={last.hash} type="tx">Receipt</ExplorerLink>
        </div>}
      </>}
    </Ticket>
  </>;
}

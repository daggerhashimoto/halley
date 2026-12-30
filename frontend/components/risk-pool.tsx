import { useEffect, useId, useState, type ReactNode } from "react";
import { epochs, type TradeContext } from "@/lib/model";
import type { TrancheState, previewEpoch } from "@/lib/read";
import { formatUnits as fmt, quantity, dollarValue, SHARES, utc } from "@/lib/units";
import { Details, ExplorerLink, Icon, Panel, Primary } from "./ui";
import { RiskSeal } from "./risk-positions";

function Explain({ label, children }: { label: string; children: ReactNode }) {
  const [open, toggle] = useState(false);
  const id = useId();
  return <>
    <button type="button" aria-controls={id} aria-label={label} aria-expanded={open}
      className="icon-button" onClick={() => toggle(!open)}><Icon name="info" /></button>
    <p id={id} hidden={!open}>{children}</p>
  </>;
}

export function Epoch({ pool, context, close }: { pool: TrancheState; context: TradeContext; close: () => void }) {
  const cfg = context.config;
  const { eUSD, weUSD, sUSD, xBASKET } = cfg.tokens;
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewEpoch>> | null>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    setPreview(undefined);
    if (pool.underlying_status !== 0) return;
    import("@/lib/read").then(api => api.previewEpoch(cfg))
      .then(result => { if (current) setPreview(result); })
      .catch(() => { if (current) setPreview(null); });
    return () => { current = false; };
  }, [pool, retry, cfg]);
  const coverage = pool.cr_bps === 0xffffffff ? null : fmt(BigInt(pool.cr_bps), 4, 2, 2);
  const minimum = (cfg.settlementCoverage / 100).toFixed(2);
  const live = pool.underlying_status === 0;
  return <Panel title="Pool details" close={close}>
    <div className="rs-pool">
      <section>
        <h3>Pool composition</h3>
        <dl className="rs-capital">
          <div><dt>Total value</dt><dd>{dollarValue(pool.total_nav_usd)}</dd></div>
          <div data-symbol="sUSD"><dt><RiskSeal token="sUSD" size={32} />{sUSD}</dt><dd>{dollarValue(pool.eff_senior_nav_usd)}</dd></div>
          <div data-symbol="xBASKET"><dt><RiskSeal token="xBASKET" size={32} />{xBASKET}</dt><dd>{dollarValue(pool.junior_nav_usd)}</dd></div>
        </dl>
      </section>
      <section>
        <h3>Backing</h3>
        <Explain label="What does coverage mean?">
          {coverage === null ? "Coverage exceeds the pool’s display limit." :
            <>For every $1 owed to {sUSD}, the pool holds about {"$" + coverage}.</>} It must keep at least {"$" + minimum} after sharing gains.
        </Explain>
        <Details rows={[
          ["Current coverage", coverage === null ? "Unbounded" : coverage + "×"],
          ["Minimum coverage", minimum + "×"],
        ]} />
      </section>
      <section>
        <h3>Settlement</h3>
        <Explain label="How does settlement work?">{sUSD} can earn {cfg.seniorShare}% of the growth on its portion above the previous paid price. {xBASKET} gets the remaining gains and covers losses first.</Explain>
        <Details rows={[
          [`Current ${weUSD} price`, quantity(pool.current_weusd_rate) + " " + eUSD],
          ["Previous paid price", quantity(pool.hwm_rate) + " " + eUSD],
          ["Senior gain share", cfg.seniorShare + "%"],
          ["Next settlement", !live ? "Awaiting prices" : preview === null ? <button className="link" onClick={() => setRetry(n => n + 1)}>Retry</button> :
            !preview ? "Checking…" : preview.outcome === 2 ? "Shortfall" : preview.senior_nav_usd === pool.senior_nav_usd ? "No change" : dollarValue(preview.senior_nav_usd) + ` owed to ${sUSD}`],
        ]} />
        <details className="more">
          <summary>Settlement details</summary>
          <Details rows={[
            ["Last settlement", utc(pool.last_epoch_ts)],
            [`${weUSD} held`, quantity(pool.weusd_balance, SHARES)],
            [`${sUSD} claim`, dollarValue(pool.senior_nav_usd)],
          ]} />
          {!live ? <p className="warning">Settlement requires a live {eUSD} valuation.</p> :
            preview === null ? <p role="alert">Settlement preview unavailable. Retry the preview above.</p> :
            !preview ? <p role="status">Checking the next settlement…</p> :
            <p>{epochs[preview.outcome]} · {dollarValue(preview.senior_nav_usd)} owed to {sUSD}</p>}
          {context.wallet ? <Primary disabled={!preview || !live || context.busy || !context.balances}
            onClick={() => {
              if (!preview) return;
              close();
              context.review({ method: "sync_epoch", preview: epochs[preview.outcome], claim: preview.senior_nav_usd }, "Sync epoch");
            }}>Sync epoch <Icon name="sync" /></Primary> :
            <Primary onClick={() => { close(); context.connect(); }}>Connect wallet</Primary>}
        </details>
      </section>
      <section>
        <h3>Contracts</h3>
        <Details rows={[
          [`${sUSD} vault`, <ExplorerLink key="s" id={cfg.riskSplit.trancheVault} />],
          [xBASKET, <ExplorerLink key="x" id={cfg.riskSplit.xBasket} />],
        ]} />
      </section>
    </div>
  </Panel>;
}

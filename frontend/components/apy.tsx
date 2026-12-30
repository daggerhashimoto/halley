import { useState } from "react";
import { createPortal } from "react-dom";
import { afterOneYear, estimatedApy, hasEstimates } from "@/lib/apy";
import { zapTargets, type ZapTarget } from "@/lib/model";
import report from "@/verification/all-weather-apy.json";
import { Coin, Icon, Panel } from "./ui";

function Estimates({ close }: { close: () => void }) {
  return <Panel title="Estimated APY" close={close}>
    <div className="apy-study">
      <p>Here’s what <b>$1,000</b> could be worth after one year. Estimates include reinvested gains and changes in asset prices, before trading costs.</p>
      <table>
        <thead><tr><th>Position</th><th>Est. APY</th><th>After 1 year</th></tr></thead>
        <tbody>{zapTargets.map(token => <tr key={token} data-symbol={token}>
          <th scope="row"><span><Coin symbol={token} size={24} />{token}</span></th>
          <td>{estimatedApy(token)}</td><td>{afterOneYear(token)}</td>
        </tr>)}</tbody>
      </table>
      <p>eUSD and weUSD follow the same basket. Wrapping changes how you hold it without adding extra yield.</p>
      <p>These estimates come from simulations. Gold prices, exchange rates and pool coverage can change the result, including a loss. Testnet tokens pay no real yield.</p>
      <details>
        <summary>How we estimated APY <Icon name="down" size={16} /></summary>
        <p>Velorum’s All-Weather study ran {report.mc_paths.toLocaleString("en-US")} one-year simulations starting at {report.init_cr / 100}% coverage. It used the original basket weights and the pool’s {report.senior_share / 100}% sUSD gain share and {report.min_cr / 100}% coverage floor.</p>
        <p>The study reports the average return for the basket and sUSD. For xBASKET it reports the median. The middle 90% of xBASKET outcomes ranged from {report.mc.j_p05.toFixed(2)}% to {report.mc.j_p95.toFixed(2)}%.</p>
        <a className="link" href={report.source} target="_blank" rel="noreferrer">Simulation report · {report.generated_utc} <Icon name="external" size={16} /></a>
      </details>
    </div>
  </Panel>;
}

export function ApyButton({ token, basket = false }: { token?: ZapTarget; basket?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!hasEstimates) return null;
  return <>
    <button className="apy-button" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {token ? <><b>{estimatedApy(token)}</b> <span>est. APY{basket && <span className="apy-basket"> · eUSD &amp; weUSD</span>}</span></> : "About APY"}
      <Icon name="info" size={15} />
    </button>
    {open && createPortal(<Estimates close={() => setOpen(false)} />, document.body)}
  </>;
}

export function ApyLabel({ token }: { token: ZapTarget }) {
  return hasEstimates ? <span className="apy-label">{estimatedApy(token)} est. APY</span> : null;
}

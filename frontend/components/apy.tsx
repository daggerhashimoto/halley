import { useState } from "react";
import { createPortal } from "react-dom";
import { afterOneYear, estimatedApy, hasEstimatesFor } from "@/lib/apy";
import { zapTargets, type ZapTarget } from "@/lib/model";
import { tokenLabel } from "@/lib/vaults";
import { useVault } from "./vault-context";
import { Coin, Icon, Panel } from "./ui";

function Estimates({ close }: { close: () => void }) {
  const cfg = useVault();
  const est = cfg.estimate!;
  const { eUSD, weUSD } = cfg.tokens;
  return <Panel title="Estimated APY" close={close}>
    <div className="apy-study">
      <p>Here’s what <b>$1,000</b> could be worth after one year. Estimates include reinvested gains and changes in asset prices, before trading costs.</p>
      <table>
        <thead><tr><th>Position</th><th>Est. APY</th><th>After 1 year</th></tr></thead>
        <tbody>{zapTargets.map(token => <tr key={token} data-symbol={token}>
          <th scope="row"><span><Coin symbol={token} size={24} />{tokenLabel(cfg, token)}</span></th>
          <td>{estimatedApy(token, cfg)}</td><td>{afterOneYear(token, cfg)}</td>
        </tr>)}</tbody>
      </table>
      <p>{eUSD} and {weUSD} follow the same basket. Wrapping changes how you hold it without adding extra yield.</p>
      <p>{est.disclaimer}</p>
      <details>
        <summary>How we estimated APY <Icon name="down" size={16} /></summary>
        <p>{est.summary}</p>
        <p>{est.methodology}</p>
        {est.sourceUrl && est.sourceLabel &&
          <a className="link" href={est.sourceUrl} target="_blank" rel="noreferrer">{est.sourceLabel} <Icon name="external" size={16} /></a>}
      </details>
      <a className="link" href={`/docs/apy#${cfg.id}`} target="_blank" rel="noopener">
        Compare APY methods in Docs <Icon name="external" size={16} />
      </a>
    </div>
  </Panel>;
}

export function ApyButton({ token, basket = false }: { token?: ZapTarget; basket?: boolean }) {
  const cfg = useVault();
  const [open, setOpen] = useState(false);
  if (!hasEstimatesFor(cfg)) return null;
  const { eUSD, weUSD } = cfg.tokens;
  return <>
    <button className="apy-button" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {token ? <><b>{estimatedApy(token, cfg)}</b> <span>est. APY{basket && <span className="apy-basket"> · {eUSD} &amp; {weUSD}</span>}</span></> : "About APY"}
      <Icon name="info" size={15} />
    </button>
    {open && createPortal(<Estimates close={() => setOpen(false)} />, document.body)}
  </>;
}

export function ApyLabel({ token }: { token: ZapTarget }) {
  const cfg = useVault();
  return hasEstimatesFor(cfg) ? <span className="apy-label">{estimatedApy(token, cfg)} est. APY</span> : null;
}

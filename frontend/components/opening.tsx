import { Icon, Logo } from "@/velorum/marks";
import { Optical } from "./optical";

export function OpeningHeader() {
  return <header>
    <div className="shell mast opening">
      <div className="brand"><Logo /><span>Halley</span></div>
      <span className="smallprint">Stellar Testnet</span>
      <a className="docs-link" href="/docs" target="_blank" rel="noopener" title="Open documentation in a new tab">
        Docs <Icon name="diagonal" size={14} />
      </a>
    </div>
  </header>;
}

export function ReadingTestnet() {
  return <div className="spread" aria-busy="true">
    <section className="summary optical-cover opening">
      <Optical scene="vault" />
      <h1><span className="spinner" aria-hidden="true" /><span role="status">Reading Stellar Testnet…</span></h1>
    </section>
    <div className="ticket waiting-ticket skeleton" aria-hidden="true" />
    <div className="ledger-section opening-lines skeleton" aria-hidden="true" />
  </div>;
}

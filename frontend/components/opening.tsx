import { Logo } from "@/velorum/marks";

export function OpeningHeader() {
  return <header>
    <div className="shell mast opening">
      <div className="brand"><Logo /><span>Velorum</span></div>
      <span className="smallprint">Stellar Testnet</span>
    </div>
  </header>;
}

export function ReadingTestnet() {
  return <div className="spread" aria-busy="true">
    <section className="summary opening">
      <div className="atlas" aria-hidden="true"><div className="landscape" /></div>
      <h1><span className="spinner" aria-hidden="true" /><span role="status">Reading Stellar Testnet…</span></h1>
    </section>
    <div className="ticket waiting-ticket skeleton" aria-hidden="true" />
    <div className="ledger-section opening-lines skeleton" aria-hidden="true" />
  </div>;
}

import { Fragment, useEffect, useState } from "react";
import { proofGuideFor, type ProofTopic, type ProofQuestion } from "@/lib/proof-guide";
import report from "@/verification/proofs.json";
import { Icon, Panel, Ticket } from "./ui";
import { Star } from "@/velorum/marks";
import { ProofLibrary, ProofSource, proofRepo, useProofSource, wrapIdentifier } from "./proof-library";
import { ProofPlate } from "./proof-plate";
import { useVault } from "./vault-context";

const replays = Object.values(report.replay).reduce((sum, n) => sum + n, 0);
const format = (n: number) => n.toLocaleString("en-US");

function Verification({ close }: { close: () => void }) {
  return <Panel title="How we check the math" close={close}>
    <div className="proof-method">
      <h3>{format(report.theorems)} theorems checked</h3>
      <p>We translated the accounting rules from Rust into mathematical models. Lean {report.lean} checked the proofs for every case that meets each theorem’s assumptions.</p>
      <h3>{format(replays)} recorded steps matched</h3>
      <p>We replayed calls recorded from the Rust contracts in Lean and compared the results, including calls the contracts refused.</p>
      <dl>
        <div><dt>Vault calls</dt><dd>{report.replay.vault}</dd></div>
        <div><dt>Price syncs</dt><dd>{report.replay.prices}</dd></div>
        <div><dt>Tranche steps</dt><dd>{report.replay.pool}</dd></div>
      </dl>
      <h3>What the proofs assume</h3>
      <p>Tokens transfer the requested amount. The wrapper and pool follow their own code. Some results also require that an issuer leaves reserved tokens in place.</p>
      <h3>What’s outside the proofs</h3>
      <p>These checks cover the models. They don’t verify the compiled contracts, the accuracy of market prices, USDC swaps, signatures, allowances, minimum outputs, storage expiry or network limits.</p>
      <p>We compared how the vault and pool work together by reading the Rust code. Nine contract tests also check status changes and admin actions.</p>
      <details className="proof-reproduce">
        <summary>Reproduce the checks <Icon name="down" size={16} /></summary>
        <p>From the repository at revision <code>{report.revision.slice(0, 7)}</code>, run the checker with Lean {report.lean}.</p>
        <pre><code>cd proofs &amp;&amp; ./check.sh</code></pre>
        <p>The checker rejects unfinished proofs and unexpected axioms. This run used {report.axioms.join(", ")}.</p>
      </details>
      <a className="link" href={proofRepo} target="_blank" rel="noreferrer">Proofs on GitHub <Icon name="external" size={16} /></a>
    </div>
  </Panel>;
}

function Answer({ topic, entry, show }: {
  topic: ProofTopic; entry: ProofQuestion; show: (name: string) => void;
}) {
  return <Ticket title="Proof details" className="proof-answer">
    <div id="proof-answer" className="proof-answer-body">
      <ProofPlate topic={topic} />
      <div aria-live="polite" aria-atomic="true">
        <h2>{entry.title}</h2>
        <p>{entry.answer}</p>
        <div className="proof-limit">
          <h3>What to keep in mind</h3>
          <p>{entry.limit}</p>
        </div>
      </div>
      <h3 className="proof-source-title">Lean proofs</h3>
      {entry.proofs.map(name => <button key={name} className="proof-reference" onClick={() => show(name)} aria-haspopup="dialog">
        <code>{wrapIdentifier(name.split(".").at(-1)!)}</code><Icon name="right" size={16} />
      </button>)}
    </div>
  </Ticket>;
}

export default function Proofs({ library }: { library: boolean }) {
  const [topic, setTopic] = useState<ProofTopic>("Vault");
  const [active, setActive] = useState(0);
  const [compact, setCompact] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [method, setMethod] = useState(false);
  const [theorem, setTheorem] = useState<string>();
  const source = useProofSource(library || !!theorem);
  const cfg = useVault();
  const guide = proofGuideFor(cfg);
  const topics = Object.keys(guide) as ProofTopic[];
  const questions = guide[topic];

  useEffect(() => {
    setTheorem(undefined);
    setMethod(false);
  }, [library]);

  useEffect(() => {
    const layout = window.matchMedia("(max-width: 860px)");
    const update = () => { setCompact(layout.matches); setCollapsed(false); };
    update();
    layout.addEventListener("change", update);
    return () => layout.removeEventListener("change", update);
  }, []);

  function choose(index: number, row: HTMLButtonElement) {
    if (compact && index === active && !collapsed) {
      setCollapsed(true);
      return;
    }
    setActive(index);
    setCollapsed(false);
    // On phones the previous answer folds away above the newly selected row.
    if (compact) requestAnimationFrame(() => row.scrollIntoView({ block: "start" }));
  }

  return <>
    {library ? <ProofLibrary source={source} show={setTheorem} /> :
      <div className="proof-guide" style={{ gridTemplateRows: "repeat(" + (questions.length + 3) + ", max-content) 1fr" }}>
        <div className="proof-intro">
          <div className="line">
            <h1>Proofs</h1>
            <button className="link" onClick={() => setMethod(true)} aria-haspopup="dialog">
              <Icon name="info" size={17} />How we check
            </button>
          </div>
          <p>See how Halley calculates balances, shares gains and handles withdrawals. {cfg.id === "all-weather"
            ? "Lean 4 checks these rules in a model of the contracts."
            : `Examples use ${cfg.name} tickers and a ${cfg.seniorShare}% senior share. The Lean model uses All-Weather tickers and a 65% share.`}</p>
          <div className="proof-evidence">
            <a href="#proofs/library"><b>{format(report.theorems)}</b> theorems checked <Icon name="right" size={15} /></a>
            <button onClick={() => setMethod(true)} aria-haspopup="dialog">
              <b>{format(replays)}</b> contract steps matched <Icon name="right" size={15} />
            </button>
          </div>
        </div>
        <div className="proof-topics" role="group" aria-label="Proof topics">
          {topics.map(t => <button key={t} aria-pressed={topic === t} onClick={() => {
            if (t !== topic) { setTopic(t); setActive(0); setCollapsed(false); }
          }}>{t}</button>)}
        </div>
        {questions.map((entry, index) => <Fragment key={entry.question}>
          <button className="proof-question" aria-pressed={compact ? undefined : index === active}
            aria-expanded={compact ? !collapsed && index === active : undefined}
            aria-controls={!collapsed && index === active ? "proof-answer" : undefined}
            onClick={event => choose(index, event.currentTarget)}>
            <Star size={17} /><span>{entry.question}</span><Icon name="right" />
          </button>
          {!collapsed && index === active && <Answer topic={topic} entry={entry} show={setTheorem} />}
        </Fragment>)}
        <div className="proof-links">
          <a className="link" href="#proofs/library">Browse all {format(report.theorems)} theorems <Icon name="arrow" size={17} /></a>
          <a className="link" href={proofRepo} target="_blank" rel="noreferrer">GitHub <Icon name="external" size={16} /></a>
        </div>
      </div>}
    {method && <Verification close={() => setMethod(false)} />}
    {theorem && <ProofSource source={source} name={theorem} close={() => setTheorem(undefined)} />}
  </>;
}

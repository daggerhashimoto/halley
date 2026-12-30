import { Fragment, useEffect, useRef, useState } from "react";
import report from "@/verification/proofs.json";
import { Icon, Panel } from "./ui";

export const proofRepo = "https://github.com/kimbotai1337/elastic/tree/" + report.revision + "/proofs";
type Theorem = { name: string; file: string; line: number; code: string; doc?: string };
type Archive = { entries: Theorem[]; digest: string };

// Prefer wrapping at Lean namespace and word boundaries without adding text to copied code.
export function wrapIdentifier(text: string) {
  return text.split(/(?<=[._])(?=\w)/).map((chunk, i) =>
    <Fragment key={i}>{i > 0 && <wbr />}{chunk}</Fragment>);
}

export function useProofSource(enabled: boolean) {
  const [entries, setEntries] = useState<Theorem[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled || entries) return;
    const controller = new AbortController();
    setFailed(false);
    fetch("/lean-proofs.json?rev=" + report.revision, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error("Source unavailable");
        const data: Archive = await response.json();
        if (data.digest !== report.digest || !Array.isArray(data.entries) || data.entries.length !== report.theorems) {
          throw Error("Source mismatch");
        }
        if (!controller.signal.aborted) setEntries(data.entries);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [enabled, entries, attempt]);
  return { entries, failed, retry: () => setAttempt(n => n + 1) };
}
type Source = ReturnType<typeof useProofSource>;

function SourceStatus({ source }: { source: Source }) {
  return source.failed ? <div className="proof-error" role="alert">
    <p>We couldn’t load the matching Lean source.</p>
    <button className="link" onClick={source.retry}>Try again <Icon name="sync" /></button>
    <a className="link" href={proofRepo} target="_blank" rel="noreferrer">View on GitHub <Icon name="external" /></a>
  </div> : <p className="proof-wait" role="status">Loading Lean source…</p>;
}

function LeanCode({ entry }: { entry: Theorem }) {
  const [copy, setCopy] = useState<"ready" | "copied" | "failed">("ready");
  const end = entry.line + entry.code.split("\n").length - 1;
  const href = proofRepo.replace("/tree/", "/blob/") + "/" + entry.file + "#L" + entry.line + "-L" + end;
  useEffect(() => {
    if (copy !== "copied") return;
    const timer = setTimeout(() => setCopy("ready"), 2400);
    return () => clearTimeout(timer);
  }, [copy]);
  return <>
    <h3>{wrapIdentifier(entry.name)}</h3>
    {entry.doc && <p>{entry.doc}</p>}
    <div className="proof-source-actions">
      <a className="link" href={href} target="_blank" rel="noreferrer">
        {entry.file} · L{entry.line} <Icon name="external" size={15} /><span className="sr-only"> on GitHub</span>
      </a>
      <button className="link" aria-live="polite" onClick={async () => {
        try { await navigator.clipboard.writeText(entry.code); setCopy("copied"); }
        catch { setCopy("failed"); }
      }}><Icon name={copy === "copied" ? "check" : "copy"} size={16} />
        {copy === "copied" ? "Copied" : "Copy code"}
      </button>
    </div>
    {copy === "failed" && <p role="alert">Copying is unavailable. Select the code below to copy it manually.</p>}
    <pre><code>{entry.code.split(/(\b(?:theorem|by|have|let|intro|obtain|exact|apply|refine|show|where|calc|cases|fun)\b)/g)
      .map((part, i) => i % 2 ? <span key={i}>{part}</span> :
        <Fragment key={i}>{wrapIdentifier(part)}</Fragment>)}</code></pre>
  </>;
}

export function ProofSource({ name, source, close }: { name: string; source: Source; close: () => void }) {
  const entry = source.entries?.find(row => row.name === name);
  return <Panel title="Lean proof" close={close}>
    <div className="proof-source">
      {entry ? <LeanCode entry={entry} /> : source.entries ?
        <p role="alert">This theorem isn’t in the current library.</p> : <SourceStatus source={source} />}
    </div>
  </Panel>;
}

function normalize(text: string) {
  return text.toLowerCase().replace(/[._/\s]+/g, " ");
}

export function ProofLibrary({ source, show }: { source: Source; show: (name: string) => void }) {
  const [search, setSearch] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const query = normalize(search).trim();
  const files = new Map<string, Theorem[]>();
  let count = 0;
  for (const entry of source.entries ?? []) {
    if (query && !normalize(entry.name + " " + entry.file).includes(query)) continue;
    if (!files.has(entry.file)) files.set(entry.file, []);
    files.get(entry.file)!.push(entry);
    count++;
  }
  return <div className="proof-library">
    <a className="link back-link" href="#proofs"><Icon name="arrow" />Back to proofs</a>
    <h1>Theorem library</h1>
    <p>Explore the Lean source by file or search for a theorem. Each result opens the exact proof checked for this version.</p>
    <div className="proof-search">
      <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.7">
        <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" strokeLinecap="round" />
      </svg>
      <input ref={field} type="search" aria-label="Search by theorem or file" placeholder="Search by theorem or file"
        value={search} onChange={e => setSearch(e.target.value)} />
      {search && <button className="icon-button" aria-label="Clear search" onClick={() => {
        field.current?.focus();
        setSearch("");
      }}><Icon name="close" /></button>}
    </div>
    {!source.entries ? <SourceStatus source={source} /> : <>
      <div className="line proof-count">
        <span role="status">{count} {count === 1 ? "theorem" : "theorems"} in {files.size} {files.size === 1 ? "file" : "files"}</span>
        <a className="link" href={proofRepo} target="_blank" rel="noreferrer">GitHub <Icon name="external" size={16} /></a>
      </div>
      {count === 0 && <p>No matches. Try “redeem”, “backing” or “coverage”.</p>}
      {[...files].map(([file, group]) => <details key={file + query} open={!!query} className="proof-file">
        <summary><Icon name="right" /><span>{file}</span><small>{group.length}</small></summary>
        {group.map(entry => <button className="proof-reference" key={entry.name} aria-haspopup="dialog"
          onClick={() => show(entry.name)}>
          <code>{wrapIdentifier(entry.name)}</code><Icon name="right" size={16} />
        </button>)}
      </details>)}
    </>}
  </div>;
}

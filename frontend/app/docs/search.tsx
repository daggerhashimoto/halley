"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/velorum/icons";
import type { SearchEntry } from "./articles/types";

const normal = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const filler = new Set("a an and are can do does for how i is my the to use what where why".split(" "));

function matches(entries: SearchEntry[], query: string) {
  const cleaned = normal(query);
  if (!cleaned) return entries.filter(entry => !entry.href.includes("#")).slice(0, 6);
  const phrase = cleaned.split(" ").filter(word => !filler.has(word)).join(" ") || cleaned;
  const terms = phrase.split(" ");
  return entries.map(entry => {
    const title = normal(entry.title);
    const topic = normal(entry.topic);
    const body = normal(entry.text);
    const aliases = entry.aliases?.map(normal) ?? [];
    const keywords = normal(entry.terms ?? "") + " " + aliases.join(" ");
    if (!terms.every(word => [title, topic, body, keywords].some(field => field.includes(word)))) return null;
    const score = (title.includes(phrase) ? 10 : 0) + (topic.includes(phrase) ? 6 : 0)
      + (aliases.includes(phrase) ? 30 : 0)
      + ((" " + body + " ").includes(" " + phrase + " ") ? 4 : 0) + (entry.href.includes("#") ? 0 : 1)
      + terms.filter(word => title.includes(word)).length;
    return { entry, score };
  }).filter(item => item !== null).sort((a, b) => b.score - a.score).slice(0, 10).map(item => item.entry);
}

function Excerpt({ text, query }: { text: string; query: string }) {
  const match = query.trim().toLowerCase();
  if (!match) return null;
  const start = text.toLowerCase().indexOf(match);
  if (start === -1) return null;
  const end = start + match.length;
  const before = start > 58 ? "…" + text.slice(start - 49, start).replace(/^\S* /, "") : text.slice(0, start);
  const after = end + 70 < text.length ? text.slice(end, end + 70).replace(/ \S*$/, "") + "…" : text.slice(end);
  return <span className="docs-excerpt">{before}<mark>{text.slice(start, end)}</mark>{after}</span>;
}

export function Search({ entries }: { entries: SearchEntry[] }) {
  const box = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const results = matches(entries, query);
  function changeQuery(value: string) {
    setQuery(value);
    setActive(0);
    list.current?.scrollTo(0, 0);
  }
  function open() {
    if (document.querySelector("dialog[open]")) return;
    // The browser can dispatch the previous close event after a quick reopen.
    changeQuery("");
    box.current?.showModal();
    input.current?.focus();
  }
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.isComposing) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable=true]")) return;
      if (event.key === "/" || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")) {
        event.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  return <>
    <button type="button" className="docs-search" aria-haspopup="dialog" aria-label="Search docs"
      aria-keyshortcuts="Meta+k Control+k /" onClick={open}>
      <Icon name="search" size={19} /><span>Search docs</span><kbd>/</kbd>
    </button>
    <dialog ref={box} aria-label="Search docs" className="docs-find"
      onClick={event => { if (event.currentTarget === event.target) box.current?.close(); }}>
      <div className="docs-find-field">
        <Icon name="search" size={22} />
        <input aria-label="Search docs" ref={input} type="text" role="combobox" autoComplete="off"
          spellCheck={false} placeholder="Search docs" value={query} maxLength={120}
          aria-expanded="true" aria-controls="docs-results" aria-autocomplete="list"
          aria-activedescendant={results.length ? "hit-" + active : undefined}
          onChange={event => changeQuery(event.target.value)}
          onKeyDown={event => {
            if (!results.length || event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              event.preventDefault();
              document.getElementById("hit-" + active)?.click();
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const next = (active + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
              setActive(next);
              document.getElementById("hit-" + next)?.scrollIntoView({ block: "nearest" });
            }
          }} />
        <button className="round" aria-label="Close search" onClick={() => box.current?.close()}><Icon name="close" /></button>
      </div>
      <div role="status" className="docs-find-label">{!query.trim() ? "Suggested pages" :
        results.length ? "Search results" : "No matches. Try a token name, coverage or price hold."}</div>
      <div ref={list} id="docs-results" role="listbox" aria-label="Search results">
        {results.map(({ href, topic, title, text }, i) => <a role="option" id={"hit-" + i} key={href}
          href={href} tabIndex={-1} aria-selected={i === active} onPointerMove={() => setActive(i)}
          onClick={() => box.current?.close()}>
          <span><small>{topic}</small>{title}<Excerpt text={text} query={query} /></span><Icon name="arrow" />
        </a>)}
      </div>
    </dialog>
  </>;
}

"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { toggleTheme } from "@/lib/theme";
import { Icon, Logo } from "@/velorum/icons";
import { Search } from "./search";
import type { SearchEntry } from "./articles/types";

type Group = { title: string; icon: string; items: { href: string; label: string }[] };

export function Contents({ groups, close }: { groups: Group[]; close?: () => void }) {
  const path = usePathname();
  const current = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const link = current.current;
    if (!link) return;
    const panel = link.closest<HTMLElement>(".docs-left");
    if (!panel) return;
    const box = link.getBoundingClientRect();
    const edge = panel.getBoundingClientRect();
    if (box.top < edge.top || box.bottom > edge.bottom) {
      panel.scrollTop += box.top - edge.top - panel.clientHeight / 2;
    }
  }, [path]);

  return <nav aria-label="Documentation" className="docs-contents">
    {groups.map(group => <div key={group.title}>
      <strong><Icon name={group.icon} size={17} />{group.title}</strong>
      {group.items.map(({ href, label }) => <Link key={href} href={href} prefetch={false}
        ref={path === href ? current : undefined} aria-current={path === href ? "page" : undefined}
        onClick={close}>{label}</Link>)}
    </div>)}
  </nav>;
}

export function DocsHeader({ entries, groups }: { entries: SearchEntry[]; groups: Group[] }) {
  const menu = useRef<HTMLDialogElement>(null);
  const close = () => menu.current?.close();
  return <header className="docs-head">
    <a className="skip-link" href="#article">Skip to article</a>
    <div className="docs-bar">
      <button className="round docs-menu-toggle" aria-label="Open documentation menu" aria-haspopup="dialog"
        onClick={() => menu.current?.showModal()}><Icon name="menu" size={21} /></button>
      <Link className="docs-brand" href="/docs" prefetch={false}>
        <span className="brand"><Logo /><span>Halley</span></span><span>Docs</span>
      </Link>
      <Search entries={entries} />
      <div className="docs-tools">
        <button type="button" className="round theme-switch" onClick={toggleTheme}>
          <Icon name="sun" size={20} className="show-sun" />
          <Icon name="moon" size={20} className="show-moon" />
          <span className="sr-only show-sun">Switch to light mode</span>
          <span className="sr-only show-moon">Switch to dark mode</span>
        </button>
        <a href="/" className="docs-action" aria-label="Open app">
          <span><span>Open </span>app</span><Icon name="diagonal" size={15} />
        </a>
      </div>
    </div>
    <dialog className="docs-menu" aria-label="Documentation menu" ref={menu}
      onClick={event => { if (event.currentTarget === event.target) close(); }}>
      <div>
        <div className="docs-menu-title">Halley Docs
          <button className="round" aria-label="Close menu" onClick={close}><Icon name="close" /></button>
        </div>
        <Contents groups={groups} close={close} />
      </div>
    </dialog>
  </header>;
}

type Outline = { id: string; title: string }[];

export function SectionLinks({ outline }: { outline: Outline }) {
  const [active, setActive] = useState("");
  const mobile = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const sections = outline.map(({ id }) => document.getElementById(id));
    function update() {
      const bottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      // Multiple links near the end can land at the same scroll position.
      // Keep the chosen heading selected while it remains in view.
      const target = bottom && sections.find(el => el && "#" + el.id === location.hash);
      if (target && target.getBoundingClientRect().top > 64) return setActive(target.id);
      const current = sections.findLast(el => el && el.getBoundingClientRect().top < 135);
      setActive(bottom && window.scrollY > 0 ? outline.at(-1)?.id ?? "" : current?.id ?? "");
    }
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("hashchange", update);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("hashchange", update);
      window.removeEventListener("resize", update);
    };
  }, [outline]);

  const links = [{ id: "article", title: "Introduction" }, ...outline].map(({ id, title }) =>
    <a key={id} href={"#" + id} aria-current={(active || "article") === id ? "location" : undefined}
      onClick={() => { if (mobile.current) mobile.current.open = false; }}>{title}</a>);
  return <>
    <div className="docs-outline">
      <nav aria-label="On this page"><strong>On this page</strong>{links}</nav>
    </div>
    <details ref={mobile} className="docs-outline-small">
      <summary>On this page <Icon name="chevron" size={15} /></summary>
      <nav aria-label="On this page">{links}</nav>
    </details>
  </>;
}

export function CopyLink() {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  const fallback = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (state === "manual") fallback.current?.select();
    if (state !== "copied") return;
    const reset = window.setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(reset);
  }, [state]);
  if (state === "manual") return <input aria-label="Page address" ref={fallback}
    readOnly value={location.origin + location.pathname} onBlur={() => setState("idle")} />;
  return <button className="docs-copy" aria-live="polite" onClick={async () => {
    try {
      await navigator.clipboard.writeText(location.origin + location.pathname);
      setState("copied");
    } catch { setState("manual"); }
  }}>
    <Icon name={state === "copied" ? "check" : "copy"} size={15} />
    {state === "copied" ? "Link copied" : "Copy link"}
  </button>;
}

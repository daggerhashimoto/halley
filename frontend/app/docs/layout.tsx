import type { ReactNode } from "react";
import { groups, searchEntries } from "./articles";
import { docPath } from "./articles/types";
import { Contents, DocsHeader } from "./navigation";
import "./docs.css";
import "./figures.css";

export default function DocsLayout({ children }: { children: ReactNode }) {
  const links = groups.map(({ title, icon, pages }) => ({
    title, icon, items: pages.map(page => ({ href: docPath(page.slug), label: page.label })),
  }));
  return <div className="docs-site">
    <DocsHeader entries={searchEntries} groups={links} />
    <div className="docs-columns">
      <div className="docs-left"><Contents groups={links} /></div>
      {children}
    </div>
  </div>;
}

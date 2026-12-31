import { isValidElement, type ReactNode } from "react";
import { docPath, type SearchEntry } from "./types";
import { gettingStarted } from "./start";
import { usingHalley } from "./guides";
import { mechanics } from "./mechanics";
import { reference } from "./reference";

export const groups = [
  { title: "Get started", icon: "book", pages: gettingStarted },
  { title: "Using Halley", icon: "sliders", pages: usingHalley },
  { title: "Protocol mechanics", icon: "wrap", pages: mechanics },
  { title: "Reference", icon: "terminal", pages: reference },
];

export const articles = groups.flatMap(group => group.pages);

// Index the article text at build time. Interactive figures and computed tables
// supply extra terms on their section, without requiring a browser or an RPC.
function prose(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(prose).join(" ");
  if (!isValidElement<{ children?: ReactNode; symbol?: string }>(node)) return "";
  if (node.type === "table") return "";
  return node.props.symbol ?? prose(node.props.children);
}

export const searchEntries: SearchEntry[] = articles.flatMap(page => {
  const href = docPath(page.slug);
  const topic = page.label;
  return [
    { href, topic, title: page.title, text: page.description },
    ...page.sections.map(({ id, title, body, terms, aliases }) => ({
      href: href + "#" + id, topic, title, terms, aliases,
      text: prose(body).replace(/\s+/g, " ").replace(/ +([.,?!])/g, "$1").trim(),
    })),
  ];
});

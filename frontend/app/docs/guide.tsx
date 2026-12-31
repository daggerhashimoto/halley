import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/velorum/icons";
import { articles, groups } from "./articles";
import { type Article, docPath } from "./articles/types";
import { CopyLink, SectionLinks } from "./navigation";

export function pageMetadata(article: Article): Metadata {
  const title = article.title + " · Halley Docs";
  const description = article.description;
  const url = docPath(article.slug);
  const images = ["/halley-share.jpg"];
  return {
    title, description,
    alternates: { canonical: url },
    openGraph: { title, description, siteName: "Halley Docs", type: "article", url, images },
    twitter: { title, description, card: "summary_large_image", images },
  };
}

export function Guide({ article }: { article: Article }) {
  const index = articles.indexOf(article);
  const group = groups.find(group => group.pages.includes(article))!;
  const outline = article.sections.map(({ id, title }) => ({ id, title }));
  return <>
    <main id="article" className="docs-article" tabIndex={-1}>
      <div className="docs-kicker">
        <span>{group.title}</span>
        <CopyLink />
      </div>
      <h1>{article.title}</h1>
      <p className="docs-lead">{article.description}</p>
      {article.illustration}
      {article.sections.map(({ id, title, body }) => <section key={id}>
        <h2 id={id}><a href={"#" + id}>{title} <Icon name="link" size={19} /></a></h2>
        {body}
      </section>)}
      <nav aria-label="Continue reading" className="docs-pager">
        {[articles[index - 1], articles[index + 1]].map((target, i) => target &&
          <Link key={target.slug} href={docPath(target.slug)} rel={i ? "next" : "prev"} prefetch={false}>
            <Icon name="arrow" size={20} />
            <span><small>{i ? "Next" : "Previous"}</small>{target.label}</span>
          </Link>)}
      </nav>
    </main>
    <div className="docs-right">
      <SectionLinks key={article.slug} outline={outline} />
    </div>
  </>;
}

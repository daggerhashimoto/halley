import type { MetadataRoute } from "next";
import { articles } from "./docs/articles";
import { docPath } from "./docs/articles/types";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["/", ...articles.map(article => docPath(article.slug))]
    .map(path => ({ url: "https://halley.finance" + path }));
}

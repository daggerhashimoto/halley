import { notFound } from "next/navigation";
import { articles } from "../articles";
import { Guide, pageMetadata } from "../guide";

export const dynamicParams = false;

export function generateStaticParams() {
  return articles.filter(page => page.slug).map(({ slug }) => ({ slug }));
}

type Props = { params: Promise<{ slug: string }> };

async function findArticle({ params }: Props) {
  const { slug } = await params;
  const article = articles.find(page => page.slug === slug);
  if (!article) notFound();
  return article;
}

export async function generateMetadata(props: Props) {
  return pageMetadata(await findArticle(props));
}

export default async function Topic(props: Props) {
  return <Guide article={await findArticle(props)} />;
}

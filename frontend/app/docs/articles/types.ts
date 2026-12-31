import type { ReactNode } from "react";

export type Article = {
  slug: string;
  label: string;
  title: string;
  description: string;
  illustration?: ReactNode;
  sections: {
    id: string;
    title: string;
    body: ReactNode;
    terms?: string;
    aliases?: string[];
  }[];
};

export function docPath(slug: string) {
  return slug ? "/docs/" + slug : "/docs";
}

export type SearchEntry = {
  href: string;
  topic: string;
  title: string;
  text: string;
  terms?: string;
  aliases?: string[];
};

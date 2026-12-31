import { articles } from "./articles";
import { Guide, pageMetadata } from "./guide";

export const metadata = pageMetadata(articles[0]);

export default function Docs() {
  return <Guide article={articles[0]} />;
}

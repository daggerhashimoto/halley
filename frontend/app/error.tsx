"use client";

import { OpeningHeader } from "@/components/opening";

export default function ErrorPanel({ retry }: { retry: () => void }) {
  return <>
    <OpeningHeader />
    <main className="shell load-failure">
      <h1>Velorum couldn’t load this view</h1>
      <p>If you just signed a transaction, check Activity before submitting again.</p>
      <button className="primary" onClick={retry}>Reload view</button>
    </main>
  </>;
}

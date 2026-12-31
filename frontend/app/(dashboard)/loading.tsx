"use client";

import { OpeningHeader } from "@/components/opening";

export default function Loading() {
  return <>
    <OpeningHeader />
    <main className="shell">
      <p className="testnet-loading" role="status"><span className="spinner" aria-hidden="true" /> Reading Stellar Testnet…</p>
    </main>
  </>;
}

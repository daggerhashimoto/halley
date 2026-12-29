"use client";

import { OpeningHeader, ReadingTestnet } from "@/components/opening";

export default function Loading() {
  return <>
    <OpeningHeader />
    <main className="shell"><ReadingTestnet /></main>
  </>;
}

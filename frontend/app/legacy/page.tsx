"use client";

import { useEffect, useState } from "react";
import { Dashboard } from "@/components/dashboard";
import Loading from "../loading";

export default function LegacyVault() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted ? <Dashboard initial={null} /> : <Loading />;
}

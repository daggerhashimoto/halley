import type { Metadata } from "next";
import { NightSky } from "@/velorum/components/ui/sky";
import "../velorum/velorum.css";
import "../velorum/instruments.css";
import "./globals.css";
import "./workspaces.css";
import "./holdings.css";
import "./risk.css";
import "./simulator.css";

export const metadata: Metadata = {
  title: "Velorum · Stellar Testnet",
  description: "Explore the on-chain reserve, mint eUSD, wrap shares and test a rebase on Stellar Testnet.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>
    <div className="canvas"><NightSky />{children}</div>
  </body></html>;
}

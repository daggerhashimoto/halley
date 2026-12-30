import type { Metadata } from "next";
import { NightSky } from "@/velorum/components/ui/sky";
import "../velorum/velorum.css";
import "../velorum/instruments.css";
import "./globals.css";
import "./workspaces.css";
import "./holdings.css";
import "./risk.css";
import "./simulator.css";
import "./vault-positions.css";
import "./portfolio-welcome.css";
import "./portfolio.css";
import "./portfolio-performance.css";
import "./proofs.css";
import "./apy.css";

export const metadata: Metadata = {
  title: "Velorum · Stellar Testnet",
  description: "Explore the four-token All-Weather basket, mint eUSD and try Risk split with simulated prices on Stellar Testnet.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>
    <div className="canvas"><NightSky />{children}</div>
  </body></html>;
}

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

const title = "Halley · Stellar Testnet";
const description = "Explore the four-token All-Weather basket, mint eUSD and try Risk split with simulated prices on Stellar Testnet.";
const home = "https://halley.finance/";
const images = [{ url: "/halley-share.jpg", width: 1200, height: 630, alt: "Halley’s gold and blue comet against the night sky" }];

export const metadata: Metadata = {
  title,
  description,
  applicationName: "Halley",
  metadataBase: new URL(home),
  alternates: { canonical: home },
  openGraph: { title, description, siteName: "Halley", url: home, type: "website", images },
  twitter: { card: "summary_large_image", title, description, images },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>
    <div className="canvas"><NightSky />{children}</div>
  </body></html>;
}

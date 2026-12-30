import type { Metadata } from "next";
import { themeKey } from "@/lib/theme";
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
import "./optical.css";
import "./theme.css";
import "./optical-motion.css";
import "./vault-directory.css";
import "./portfolio-vaults.css";
import "./risk-directory.css";

const title = "Halley · Stellar Testnet";
const description = "Compare All-Weather and Omnichain Yield, explore their baskets and try minting or splitting risk on Stellar Testnet.";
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
  // Restore the explicit preference before the first paint, including the loading screen.
  const restoreTheme = `try{if(localStorage.getItem("${themeKey}")==="light")document.documentElement.dataset.theme="light"}catch{}`;
  return <html lang="en" data-theme="dark" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: restoreTheme }} /></head>
    <body><div className="canvas">{children}</div></body>
  </html>;
}

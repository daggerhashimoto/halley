import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const geist = localFont({
  src: "./assets/geist.woff2",
  weight: "400 750",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Elastic · Stellar Testnet",
  description: "Explore the on-chain reserve, mint eUSD, wrap shares and test a rebase on Stellar Testnet.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={geist.className}><body>{children}</body></html>;
}

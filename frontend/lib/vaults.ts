import allWeather from "./testnet.json" with { type: "json" };
import omnichain from "./omnichain-yield.json" with { type: "json" };
import allWeatherReport from "../verification/all-weather-apy.json" with { type: "json" };

export type VaultId = "all-weather" | "omnichain-yield";
export type TokenRole = "eUSD" | "weUSD" | "sUSD" | "xBASKET";
export type CollateralSymbol =
  | "deJAAA"
  | "deJTRSY"
  | "CETES"
  | "XAUM"
  | "hSUSDAI"
  | "hSUSDE"
  | "hSYRUPUSDC";

export type AssetMeta = {
  name: string;
  shortName: string;
  feed: CollateralSymbol;
  source: string;
  color: string;
  decimals: number;
  oracle: string;
  oracleDecimals: number;
  mutableShock: boolean;
  exposure: string;
  groupLabel: string;
  shockBps: number;
  subject: string;
  plural: boolean;
};

export type VaultScenario = {
  label: string;
  target: CollateralSymbol;
  move: number;
};

export type VaultEstimate = {
  basketMean: number;
  seniorMean: number;
  juniorMed: number;
  initCrBps: number;
  seniorShareBps: number;
  minCrBps: number;
  summary: string;
  methodology: string;
  disclaimer: string;
  sourceUrl?: string;
  sourceLabel?: string;
};

export type ZapperConfig = {
  usdc: string;
  contract: string;
  pools: Record<string, { venue: string; pool: string; feeBps: number }>;
};

export type VaultConfig = {
  id: VaultId;
  name: string;
  networkPassphrase: string;
  rpcUrl: string;
  shortDescription: string;
  feedSummary: string;
  oracleHelp: string;
  tokens: Record<TokenRole, string>;
  symbols: readonly CollateralSymbol[];
  assets: Record<string, AssetMeta>;
  contracts: {
    tokens: Record<string, string>;
    stressOracle: string;
    crossChainRateOracle?: string;
    basketFaucet: string | null;
    elasticVault: string;
    weUsd: string;
  };
  riskSplit: {
    trancheVault: string;
    xBasket: string;
  };
  zapper: ZapperConfig | null;
  coverage: number;
  settlementCoverage: number;
  seniorShare: number;
  reference: {
    capturedAtUtc: string;
    assets: readonly {
      symbol: string;
      targetBps: number;
      price8: string;
      observedAtUtc: string;
    }[];
  };
  scenarios: readonly VaultScenario[];
  estimate: VaultEstimate | null;
};

const awTokens = allWeather.contracts.tokens as Record<string, string>;
const ocTokens = omnichain.contracts.tokens as Record<string, string>;

const awAssets: Record<string, AssetMeta> = {
  deJAAA: {
    name: "AAA-rated CLOs",
    shortName: "AAA CLOs",
    feed: "deJAAA",
    source: "Centrifuge",
    color: "#80adf2",
    decimals: 18,
    oracle: allWeather.contracts.stressOracle,
    oracleDecimals: 14,
    mutableShock: true,
    exposure: "This token models AAA-rated slices of pooled corporate loans. It accounts for over half the starting basket, so a move in credit prices has the largest effect.",
    groupLabel: "Credit",
    shockBps: 100,
    subject: "CLOs",
    plural: true,
  },
  deJTRSY: {
    name: "US Treasury bills",
    shortName: "US T‑bills",
    feed: "deJTRSY",
    source: "Centrifuge",
    color: "#9a8cda",
    decimals: 18,
    oracle: allWeather.contracts.stressOracle,
    oracleDecimals: 14,
    mutableShock: true,
    exposure: "This token models short-term US government debt. Its price can change as interest accrues or market yields move.",
    groupLabel: "T-bills",
    shockBps: 50,
    subject: "T-bills",
    plural: true,
  },
  CETES: {
    name: "Mexican treasury bills",
    shortName: "Mexican T‑bills",
    feed: "CETES",
    source: "Etherfuse",
    color: "#64c4ab",
    decimals: 7,
    oracle: allWeather.contracts.stressOracle,
    oracleDecimals: 14,
    mutableShock: true,
    exposure: "This token models Mexican government bills. Its dollar price reflects both the bills and the peso. A weaker peso can offset interest earned.",
    groupLabel: "Peso",
    shockBps: 200,
    subject: "the peso",
    plural: false,
  },
  XAUM: {
    name: "Gold",
    shortName: "Gold",
    feed: "XAUM",
    source: "Matrixdock",
    color: "#edbb64",
    decimals: 9,
    oracle: allWeather.contracts.stressOracle,
    oracleDecimals: 14,
    mutableShock: true,
    exposure: "This token models the dollar price of gold. It can rise or fall independently of the three credit and government debt positions.",
    groupLabel: "Gold",
    shockBps: 500,
    subject: "gold",
    plural: false,
  },
};

const ocAssets: Record<string, AssetMeta> = {
  hSUSDAI: {
    name: "AI / GPU infra credit (USD.AI)",
    shortName: "GPU credit",
    feed: "hSUSDAI",
    source: "USD.AI · LayerZero",
    color: "#74b9ff",
    decimals: 8,
    oracle: omnichain.contracts.crossChainRateOracle,
    oracleDecimals: 8,
    mutableShock: false,
    exposure: "Bridged ERC-4626 sUSDai from Arbitrum over LayerZero V2. Earns organic yield from GPU infrastructure credit and US T-bill reserves with zero reward token subsidies.",
    groupLabel: "GPU credit",
    shockBps: 100,
    subject: "sUSDai",
    plural: false,
  },
  hSUSDE: {
    name: "Perp funding carry (Ethena)",
    shortName: "Perp funding",
    feed: "hSUSDE",
    source: "Ethena · LayerZero",
    color: "#a29bfe",
    decimals: 8,
    oracle: omnichain.contracts.crossChainRateOracle,
    oracleDecimals: 8,
    mutableShock: false,
    exposure: "Bridged ERC-4626 sUSDe over LayerZero V2. Earns delta-neutral perpetual funding carry that tends to rise when crypto markets rally or US rates fall.",
    groupLabel: "Funding",
    shockBps: 100,
    subject: "sUSDe",
    plural: false,
  },
  hSYRUPUSDC: {
    name: "Institutional crypto loans (Maple)",
    shortName: "Maple credit",
    feed: "hSYRUPUSDC",
    source: "Maple · LayerZero",
    color: "#f5b971",
    decimals: 6,
    oracle: omnichain.contracts.crossChainRateOracle,
    oracleDecimals: 8,
    mutableShock: false,
    exposure: "6-decimal lossless bridged Maple syrupUSDC over LayerZero V2. Earns organic yield from overcollateralized institutional crypto loans.",
    groupLabel: "Maple",
    shockBps: 100,
    subject: "syrupUSDC",
    plural: false,
  },
  deJAAA: {
    name: "AAA-rated CLOs",
    shortName: "AAA CLOs",
    feed: "deJAAA",
    source: "Centrifuge · Stellar",
    color: "#64c4ab",
    decimals: 18,
    oracle: omnichain.contracts.stressOracle,
    oracleDecimals: 14,
    mutableShock: true,
    exposure: "Native Stellar Janus Henderson AAA CLO token. Provides an investment-grade floating credit anchor with zero bridge dependency.",
    groupLabel: "CLOs",
    shockBps: 100,
    subject: "CLOs",
    plural: true,
  },
};

export const allWeatherVault: VaultConfig = {
  id: "all-weather",
  name: "All-Weather",
  networkPassphrase: allWeather.networkPassphrase,
  rpcUrl: allWeather.rpcUrl,
  shortDescription: "The basket tracks corporate loans, US Treasury bills, Mexican government bills and gold.",
  feedSummary: "Prices based on a RedStone snapshot",
  oracleHelp: "These are simulated Testnet prices. The starting values come from a RedStone snapshot taken on " +
    allWeather.reference.capturedAtUtc.slice(0, 10) + ". Shared simulations can change them. Times below show when the vault read them.",
  tokens: { eUSD: "eUSD", weUSD: "weUSD", sUSD: "sUSD", xBASKET: "xBASKET" },
  symbols: ["deJAAA", "deJTRSY", "CETES", "XAUM"] as const,
  assets: awAssets,
  contracts: {
    tokens: awTokens,
    stressOracle: allWeather.contracts.stressOracle,
    basketFaucet: allWeather.contracts.basketFaucet,
    elasticVault: allWeather.contracts.elasticVault,
    weUsd: allWeather.contracts.weUsd,
  },
  riskSplit: allWeather.riskSplit,
  zapper: "zapper" in allWeather ? allWeather.zapper : null,
  coverage: 115,
  settlementCoverage: 115,
  seniorShare: 65,
  reference: allWeather.reference,
  scenarios: [
    { label: "Credit dips", target: "deJAAA", move: -3 },
    { label: "T-bills gain", target: "deJTRSY", move: 1 },
    { label: "Peso falls", target: "CETES", move: -5 },
    { label: "Gold rises", target: "XAUM", move: 8 },
  ],
  estimate: {
    basketMean: allWeatherReport.mc.basket_mean,
    seniorMean: allWeatherReport.mc.susd_mean,
    juniorMed: allWeatherReport.mc.j_med,
    initCrBps: allWeatherReport.init_cr,
    seniorShareBps: allWeatherReport.senior_share,
    minCrBps: allWeatherReport.min_cr,
    summary: `Halley’s All-Weather study ran ${allWeatherReport.mc_paths.toLocaleString("en-US")} one-year simulations starting at ${allWeatherReport.init_cr / 100}% coverage. It used the original basket weights and the pool’s ${allWeatherReport.senior_share / 100}% sUSD gain share and ${allWeatherReport.min_cr / 100}% coverage floor.`,
    methodology: `The study reports the average return for the basket and sUSD. For xBASKET it reports the median. The middle 90% of xBASKET outcomes ranged from ${allWeatherReport.mc.j_p05.toFixed(2)}% to ${allWeatherReport.mc.j_p95.toFixed(2)}%.`,
    disclaimer: "These estimates come from simulations. Gold prices, exchange rates and pool coverage can change the result, including a loss. Testnet tokens pay no real yield.",
    sourceUrl: allWeatherReport.source,
    sourceLabel: `Simulation report · ${allWeatherReport.generated_utc}`,
  },
};

export const omnichainYieldVault: VaultConfig = {
  id: "omnichain-yield",
  name: "Omnichain Yield",
  networkPassphrase: omnichain.networkPassphrase,
  rpcUrl: omnichain.rpcUrl,
  shortDescription: "100% organic cross-chain yield across Arbitrum GPU credit, Ethereum perp funding, Maple institutional loans and Stellar AAA CLOs.",
  feedSummary: "Prices relayed via LayerZero V2 & RedStone",
  oracleHelp: "Cross-chain legs (hSUSDAI, hSUSDE, hSYRUPUSDC) receive live share exchange rates from EVM ERC-4626 vaults over LayerZero V2 into CrossChainRateOracle. Native Stellar deJAAA reads the Testnet RedStone snapshot oracle.",
  tokens: { eUSD: "hyUSD", weUSD: "hYIELD", sUSD: "syUSD", xBASKET: "xYIELD" },
  symbols: ["hSUSDAI", "hSUSDE", "hSYRUPUSDC", "deJAAA"] as const,
  assets: ocAssets,
  contracts: {
    tokens: ocTokens,
    stressOracle: omnichain.contracts.stressOracle,
    crossChainRateOracle: omnichain.contracts.crossChainRateOracle,
    basketFaucet: null,
    elasticVault: omnichain.contracts.elasticVault,
    weUsd: omnichain.contracts.weUsd,
  },
  riskSplit: {
    trancheVault: omnichain.riskSplit.trancheVault,
    xBasket: omnichain.riskSplit.xBasket,
  },
  zapper: omnichain.zapper,
  coverage: 115,
  settlementCoverage: 115,
  seniorShare: omnichain.riskSplit.seniorYieldShareBps / 100,
  reference: omnichain.reference,
  scenarios: [
    { label: "GPU credit dips", target: "hSUSDAI", move: -5 },
    { label: "Funding surges", target: "hSUSDE", move: 6 },
    { label: "Maple credit dips", target: "hSYRUPUSDC", move: -4 },
    { label: "CLOs dip", target: "deJAAA", move: -3 },
  ],
  estimate: {
    // Live DefiLlama 30-day organic apyBase (0% Merkl rewards), Dec 30, 2026:
    // 0.30*7.35% + 0.25*5.19% + 0.25*5.03% + 0.20*4.77% = 5.71% base.
    // With 75% senior yield share at 125% CR (4:1 S:J):
    //   Senior (syUSD): 0.75 * 5.71% = 4.28%
    //   Junior (xYIELD): 5.71% * (1 + 0.25 * 4) = 11.42%
    basketMean: 5.71,
    seniorMean: 4.28,
    juniorMed: 11.42,
    initCrBps: 12500,
    seniorShareBps: omnichain.riskSplit.seniorYieldShareBps,
    minCrBps: omnichain.riskSplit.minCrBps,
    summary: "Based on 30-day average 100% organic base yields (zero Merkl or token incentives): 30% sUSDai (7.35%), 25% sUSDe (5.19%), 25% syrupUSDC (5.03%), and 20% deJAAA (4.77%) = 5.71% blended basket APY.",
    methodology: "With this vault’s 75% senior yield share at 125% coverage (4:1 senior-to-junior), syUSD captures 4.28% with a 20% first-loss buffer and xYIELD captures 11.42% (up to 15.2% near the 115% floor).",
    disclaimer: "Underlying DeFi, perp funding, and credit rates fluctuate with market conditions and carry bridge and smart-contract risk. Testnet tokens pay no real yield.",
  },
};

export const vaults: readonly VaultConfig[] = [allWeatherVault, omnichainYieldVault];
export const defaultVault: VaultConfig = allWeatherVault;
export const activeVault = defaultVault;
export const activeVaultKey = "elastic.testnet.vault";

export const allAssets: Record<string, AssetMeta> = {
  ...ocAssets,
  ...awAssets,
};

export const allCollateralSymbols: readonly CollateralSymbol[] = [
  "deJAAA",
  "deJTRSY",
  "CETES",
  "XAUM",
  "hSUSDAI",
  "hSUSDE",
  "hSYRUPUSDC",
];

export function getVault(id?: string | null): VaultConfig {
  return vaults.find(v => v.id === id) ?? defaultVault;
}

/** Maps a canonical protocol token role (`eUSD`, `weUSD`, `sUSD`, `xBASKET`, `sUSD shares`) to the active vault's branded ticker. */
export function tokenLabel(cfg: VaultConfig, token: string): string {
  if (token === "sUSD shares") return cfg.tokens.sUSD + " shares";
  if (token in cfg.tokens) return cfg.tokens[token as TokenRole];
  return token;
}

/** Returns the display palette colors for a vault's basket assets. */
export function vaultPalette(cfg: VaultConfig): string[] {
  return cfg.symbols.map(sym => cfg.assets[sym]?.color ?? "#80adf2");
}

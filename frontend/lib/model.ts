import deployment from "./testnet.json" with { type: "json" };

export const { riskSplit, networkPassphrase, rpcUrl } = deployment;
export const zapper = "zapper" in deployment ? deployment.zapper : null;
export const zapTargets = ["eUSD", "weUSD", "sUSD", "xBASKET"] as const;
export type ZapTarget = (typeof zapTargets)[number];
export const explorer = "https://stellar.expert/explorer/testnet";
export const activeWalletKey = "elastic.testnet.connected";
export const reference = deployment.reference;
export const coverage = 115;
export const settlementCoverage = 115;
export const seniorShare = 65;
export const symbols = ["deJAAA", "deJTRSY", "CETES", "XAUM"] as const;
export type SymbolName = (typeof symbols)[number];
export const feeds = symbols;
export type Feed = SymbolName;
export const contracts = { ...deployment.contracts, tokens: deployment.contracts.tokens as Record<string, string> };
export const assets = {
  deJAAA: { name: "AAA-rated CLOs", feed: "deJAAA", source: "Centrifuge", color: "#80adf2", decimals: 18 },
  deJTRSY: { name: "US Treasury bills", feed: "deJTRSY", source: "Centrifuge", color: "#9a8cda", decimals: 18 },
  CETES: { name: "Mexican treasury bills", feed: "CETES", source: "Etherfuse", color: "#64c4ab", decimals: 7 },
  XAUM: { name: "Gold", feed: "XAUM", source: "Matrixdock", color: "#edbb64", decimals: 9 },
} as const;

export type Snapshot = { obs_ts: bigint[]; prices: bigint[] };
export type Pending = Snapshot & { new_nav: bigint; tripped_at: bigint; partial: boolean };
export const valuations = ["Live", "Partial", "CircuitBreakerTripped"] as const;
export const outcomes = ["Applied", "Partial", "Tripped"] as const;
export type Outcome = (typeof outcomes)[number];
export type Rebase = { before: bigint; after: bigint; shares: bigint };

export type BasketRow = {
  token: string;
  token_decimals: number;
  pool_balance: bigint;
  reserved_claims: bigint;
  price_usd: bigint;
  price_obs_ts: bigint;
  value_usd: bigint;
};

export type Protocol = {
  ledger: number;
  supply: bigint;
  totalShares: bigint;
  lockedSeed: bigint;
  status: (typeof valuations)[number];
  mintPaused: boolean;
  accepted: Snapshot;
  minObs: bigint;
  pending: Pending | null;
  basket: BasketRow[];
  live: Record<Feed, boolean | null>;
  pack: bigint[];
  rate: bigint;
};

export type Balances = {
  address: string;
  eusd: bigint;
  shares: bigint;
  wrapped: bigint;
  underlying: bigint;
  usdc?: bigint;
  collateral: bigint[];
  claims: bigint[];
};

export type Wallet = { kind: "demo" | "freighter"; address: string };
export const priceActions = ["move_asset", "demo_reset"];
export type PriceBreach = { symbol: SymbolName; bps: bigint; limit: bigint; outside: boolean };
export type TrancheMethod = "mint_senior" | "mint_junior" | "redeem_senior" | "redeem_junior";
export const epochs = ["Positive rebase", "Buffered", "Shortfall"] as const;
export type Action =
  | { method: TrancheMethod; amount: bigint; minimum: bigint; estimatedValue?: bigint }
  | { method: "sync_epoch"; preview: (typeof epochs)[number]; claim: bigint }
  | { method: "mint_basket_pack"; multiplier: number }
  | { method: "faucet_usdc"; amount: bigint }
  | {
      method: "zap_in";
      target: ZapTarget;
      sharesOut: bigint;
      maxUsdcIn: bigint;
      maxUsdcPerLeg: bigint[];
      minTargetOut: bigint;
      deadline: bigint;
      quotedUsdcIn: bigint;
      quotedUsdcPerLeg: bigint[];
      quotedTargetOut: bigint;
      slippageBps: number;
    }
  | {
      method: "zap_out";
      source: ZapTarget;
      amountIn: bigint;
      minUsdcOut: bigint;
      minUsdcPerLeg: bigint[];
      deadline: bigint;
      quotedUsdcOut: bigint;
      quotedUsdcPerLeg: bigint[];
      slippageBps: number;
    }
  | { method: "mint_shares" | "redeem_amount" | "redeem_shares"; amount: bigint; limits: bigint[] }
  | { method: "redeem_all"; limits: bigint[] }
  | { method: "claim"; asset: SymbolName; to: string }
  | { method: "wrap_amount" | "wrap_shares" | "unwrap"; amount: bigint }
  | { method: "transfer"; token: "eUSD" | "weUSD"; amount: bigint; to: string }
  | { method: "move_asset"; asset: SymbolName; bps: number; estimatedBreaches?: PriceBreach[] }
  | { method: "demo_reset" }
  | { method: "sync_rebase"; preview: Outcome; rebase?: Rebase };

// Canceled requests have no transaction hash and never enter Activity.
export class WalletCanceled extends Error {}
export type Phase = "Canceled" | "Preparing" | "Signing" | "Submitting" | "Pending" | "Confirmed" | "Failed" | "Unresolved";

export type Receipt = {
  label: string;
  method: Action["method"];
  phase: Phase;
  time: number;
  hash?: string;
  error?: string;
  outcome?: Outcome | (typeof epochs)[number];
  ledger?: number;
  returned?: string[];
  // Signed input in the method's own units. The USDC route debits shares
  // for eUSD and sUSD. A nominal amount comes only from the transfer event.
  input?: string;
  nominal?: string;
  positionBefore?: string;
  positionAfter?: string;
  // These are amounts recorded at execution. Today's balances may have rebased.
  minted?: string;
  mintedShares?: string;
  unwrapped?: string;
  claimsCreated?: SymbolName[];
  token?: SymbolName | "eUSD" | "weUSD" | "sUSD" | "xBASKET" | "USDC";
  recipient?: string;
  zap?: {
    kind: "in" | "out";
    usdc: string;
    refunded?: string;
    targetOut?: string;
    perLeg: string[];
  };
};

export type FollowUp = { label: string; go: () => void };

export type TradeContext = {
  vault: Protocol;
  wallet: Wallet | null;
  balances: Balances | null;
  busy: boolean;
  refreshing: boolean;
  loadError: string;
  refresh: () => void;
  connect: () => void;
  review: (action: Action, label: string, after?: () => void, next?: FollowUp) => void;
};

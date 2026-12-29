import deployment from "./testnet.json" with { type: "json" };

export const { contracts, v2, networkPassphrase, rpcUrl } = deployment;
export const explorer = "https://stellar.expert/explorer/testnet";
export const activeWalletKey = "elastic.testnet.connected";
export const symbols = ["tUSDC", "tEURC", "tCETES", "tAAPL", "tNVDA"] as const;
export type SymbolName = (typeof symbols)[number];
export const feeds = ["USDC", "EUR", "CETES", "AAPL", "NVDA", "MXN"] as const;
export type Feed = (typeof feeds)[number];
export const assets = {
  tUSDC: { name: "USD Coin", feed: "USDC", source: "Reflector CEX", color: "#347fdd" },
  tEURC: { name: "Euro Coin", feed: "EUR", source: "Reflector FX", color: "#7462cb" },
  tCETES: { name: "Mexican treasury bills", feed: "CETES", source: "Reflector FX · MXN", color: "#dda144" },
  tAAPL: { name: "Apple", feed: "AAPL", source: "Pyth · Equity Index 3191", color: "#3e4247" },
  tNVDA: { name: "NVIDIA", feed: "NVDA", source: "Pyth · Equity Index 3188", color: "#76af24" },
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
  collateral: bigint[];
  claims: bigint[];
};

export type Wallet = { kind: "demo" | "freighter"; address: string };
export type Shock = "fx_carry_tick" | "equity_rally" | "equity_crash";
export type PriceBreach = { symbol: SymbolName; bps: bigint; limit: bigint; outside: boolean };
export type TrancheMethod = "mint_senior" | "mint_junior" | "redeem_senior" | "redeem_junior";
export const epochs = ["Positive rebase", "Buffered", "Shortfall"] as const;
export type Action =
  | { method: TrancheMethod; amount: bigint; minimum: bigint; estimatedValue?: bigint }
  | { method: "sync_epoch"; preview: (typeof epochs)[number]; claim: bigint }
  | { method: "mint_basket_pack"; multiplier: number }
  | { method: "mint_shares" | "redeem_amount" | "redeem_shares"; amount: bigint; limits: bigint[] }
  | { method: "redeem_all"; limits: bigint[] }
  | { method: "claim"; asset: SymbolName; to: string }
  | { method: "wrap_amount" | "wrap_shares" | "unwrap"; amount: bigint }
  | { method: "transfer"; token: "eUSD" | "weUSD"; amount: bigint; to: string }
  | { method: Shock; bps: number; estimatedBreaches?: PriceBreach[] }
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
  // These are amounts recorded at execution. Today's balances may have rebased.
  minted?: string;
  mintedShares?: string;
  unwrapped?: string;
  claimsCreated?: SymbolName[];
  token?: SymbolName | "eUSD" | "weUSD";
  recipient?: string;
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

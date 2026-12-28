import deployment from "./testnet.json" with { type: "json" };

export const { contracts, networkPassphrase, rpcUrl } = deployment;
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
  live: Record<Feed, boolean>;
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
export type Action =
  | { method: "mint_basket_pack"; multiplier: number }
  | { method: "mint_shares" | "redeem_amount" | "redeem_shares"; amount: bigint; limits: bigint[] }
  | { method: "redeem_all"; limits: bigint[] }
  | { method: "claim"; asset: SymbolName; to: string }
  | { method: "wrap_amount" | "wrap_shares" | "unwrap"; amount: bigint }
  | { method: "transfer"; token: "eUSD" | "weUSD"; amount: bigint; to: string }
  | { method: Shock; bps: number }
  | { method: "demo_reset" | "sync_rebase" };

export type Phase = "Preparing" | "Signing" | "Submitting" | "Pending" | "Confirmed" | "Failed" | "Unresolved";

export type Receipt = {
  label: string;
  method: Action["method"];
  phase: Phase;
  time: number;
  hash?: string;
  error?: string;
  outcome?: Outcome;
  ledger?: number;
};

export type TradeContext = {
  vault: Protocol;
  wallet: Wallet | null;
  balances: Balances | null;
  busy: boolean;
  loadError: string;
  connect: () => void;
  submit: (action: Action, label: string) => Promise<boolean>;
};

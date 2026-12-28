# Elastic (`eUSD` / `weUSD`)

**Constant-$1.00 rebasing reserve token on Stellar Soroban backed 100% on-chain by tokenized equities, sovereign FX yield bonds, and liquid USD/FX collateral—paired with a 1:1 share-locked non-rebasing DeFi wrapper (`weUSD`).**

Every `1.0000000 eUSD` represents a proportional `$1.00` claim on the vault's live USD Net Asset Value. Minting and redeeming happen **proportionally in kind** (oracle-independent), while live Stellar oracles (**Reflector FX/CEX** + **Pyth 24/7 Equity Indices**) drive $O(1)$ wallet rebasing.

---

## How to Run (1 Command)

### Run the Web App Against Live Stellar Testnet
```bash
cd frontend && pnpm install && pnpm build && pnpm start
```
Open [http://localhost:3000](http://localhost:3000), click **Connect wallet → Testnet demo wallet** (auto-funded via Friendbot—no browser extension needed), click **Get starter basket**, and mint/wrap/transfer/redeem or run the Market Shock & Rebase Simulator live on Stellar Testnet.

### Run All Smart-Contract Tests, Lint & Compiled-WASM Builds
```bash
make check          # fmt-check + clippy (-D warnings) + 6 optimized WASMs + 105 Rust/proptest tests
make bench-budget   # prints worst-case 8-asset compiled-WASM resource usage vs Protocol 30 limits
```

### Run Frontend Unit & Live Testnet Integration Tests
```bash
cd frontend && pnpm test && pnpm test:live
```

---

## Live Stellar Testnet Deployment

Full verified manifest (including WASM SHA-256 hashes, initial snapshot, and feed provenance): [`deployments/testnet.json`](./deployments/testnet.json)

| Component | Stellar Testnet Contract / Address |
| :--- | :--- |
| **`ElasticVault` (`eUSD`, 7 dec)** | `CD62UNLNYQGZC6L24QS7CMYPFO7HX3DA25DACEYYRLTQZ3DAQJ34SHOJ` |
| **`WeUsd` (`weUSD`, 13 dec)** | `CBPVPQAZ3GV5K3UVBA363EMODLZSRN5DXHLA2VKC3SBIMLKKADLSCPJC` |
| **`StressOracle` (SEP-40 proxy + demo shocks)** | `CDSB4354VAQDUPVXARMRMMCDTQNPN6MUE6ZHYL2U4ARE5Q3NPJOPAMSS` |
| **`BasketFaucet` (1-click 5-token starter pack)** | `CCVSFHW4XMQLNYSOWHLX25XEZBU2Z2EUAGWSFSOUGLYG2NI6ED6BBRYU` |
| **`PythPriceAdapter` (SDK 26.1, Pyth 24/7 IDs `3191`/`3188`)** | `CBTYZ2GKB5ELBE7Y4SFIZNVEIXZ7MEX3XSPQ2VXIWO2EQPK3TIOTBCXX` |
| **Reflector Fiat FX Pulse (Live Upstream)** | `CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W` |
| **Reflector CEX/DEX Pulse (Live Upstream)** | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` |
| **Pyth Lazer Verifier (Live Testnet)** | `CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52` |
| **Collateral Tokens (`tUSDC`, `tEURC`, `tCETES`, `tAAPL`, `tNVDA`)** | See [`deployments/testnet.json`](./deployments/testnet.json) |

### Verified On-Chain Testnet Receipts
- **Vault Initialization & Permanent Locked Seed (`$199.97` live NAV):** [`d61e34f7...b0089`](https://stellar.expert/explorer/testnet/tx/d61e34f7e42074450257b7c264c5bb3ceae1ce2a7fa38f0efefbafee8e1b0089)
- **End-to-End Frontend Receipts (12 confirmed transactions across 2 wallets: faucet, mint, wrap_amount, wrap_shares, unwrap, redeem_amount, redeem_shares, zero-dust transfer, redeem_all, sync_rebase):** See [`frontend/VERIFICATION.md`](./frontend/VERIFICATION.md)

---

## Architecture & Core Invariants

```text
elastic/
├── Makefile                       # Builds & verifies both Cargo workspaces
├── contracts/
│   ├── elastic-vault/             # eUSD SEP-41 rebasing token + proportional in-kind vault (soroban-sdk 28)
│   ├── weusd-wrapper/             # 1:1 share-locked non-rebasing wrapper via OpenZeppelin v0.8 (soroban-sdk 28)
│   └── mock-rwa-faucet/           # Testnet collateral tokens, 1-click BasketFaucet, StressOracle
├── adapters/
│   └── pyth-price-adapter/        # Isolated soroban-sdk 26.1 workspace wrapping pyth-lazer-stellar-sdk 0.5
├── scripts/deploy-testnet.sh      # Reproducible Testnet deployment & manifest generator
├── deployments/testnet.json       # Verified contract IDs, WASM hashes, & oracle provenance
└── frontend/                      # Next.js 16 + TypeScript app wired to live Stellar Testnet
```

### Key Design Properties
1. **Oracle-Independent Issuance & Exit:** Minting `k` shares pulls $\lceil q_i k / S \rceil$ of each basket asset; redeeming `k` shares returns $\lfloor q_i k / S \rfloor$. Per-asset round-trip conservation ($o_i \le a_i$) holds regardless of oracle lag, weekend FX closures, or price spikes.
2. **Single Authoritative Share Ledger & Permanent Seed:** One `Persistent` `Shares(Address)` map (`Instance` holds only bounded $\le 8$-asset global state), locked non-withdrawable seed (`LockedSeedShares`), live balances (`token.balance - reserved_claims`), and `U256` math—eliminating first-depositor inflation attacks, stock-split bookkeeping drift, and `Instance`-storage growth bombs.
3. **Fault-Tolerant Multi-Asset Redemptions:** `redeem_shares` uses `try_transfer` per asset. If one token lacks a trustline or is frozen by an issuer, the other assets still deliver immediately and the blocked leg moves to an isolated `Persistent` `Claim(user, asset)` withdrawable via `claim()`.
4. **Non-Reverting Circuit Breaker & Hardened Oracles:** `sync_rebase()` returns `Ok(SyncOutcome::Tripped)` (never reverting, so pause & pending snapshot state persist on-chain) on per-asset or aggregate deviation breaches, supports 15-minute independent auto-confirmation, filters Reflector spikes by median, and validates Pyth Lazer `feed_update_timestamp` (microseconds → seconds), exponent, channel, and confidence.
5. **Single-Signature `weUSD` Composability:** `weUSD` wraps `eUSD` shares 1:1 via Soroban nested authorization (one signature, zero standing allowances) using OpenZeppelin `stellar-tokens 0.8.0` exact-transfer balance storage, keeping stray share donations isolated from `total_assets()`.

---

## Worst-Case 8-Asset Compiled-WASM Resource Budget

Measured via `make bench-budget` using 8 separate WASM mock tokens and 8 separate WASM oracles (real Stellar Asset Contracts are native and significantly cheaper):

| Operation (8-Asset Basket) | CPU Insns | Memory | Distinct Footprint | Writes | Write Bytes | Event Bytes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `initialize` | 26.87M | 8.00 MB | 38 | 18 | 7,920 | 1,552 |
| `mint_shares` | 16.03M | 5.37 MB | 30 | 19 | 8,064 | 1,820 |
| `redeem_shares` (8 delivered) | 12.04M | 4.60 MB | 30 | 19 | 8,064 | 1,864 |
| `redeem_shares` (8 claim fallbacks) | 11.27M | 4.53 MB | 30 | 11 | 6,272 | 2,152 |
| `sync_rebase` (8 oracles) | 11.50M | 4.33 MB | 28 | 1 | 4,584 | 224 |
| `eUSD transfer` | 1.32M | 1.39 MB | 6 | 3 | 360 | 408 |
| `weUSD wrap_shares` / `unwrap` | 1.94M | 2.65 MB | 10 | 5 | 612 | 716 |
| **Protocol 30 Tx Limit** | **400.00M** | **41.94 MB** | **400** | **200** | **132,096** | **16,384** |

---

## Trust Model, Known Limits & V2 Roadmap

- **V1 is a pure elastic reserve, not a risk-free fiat stablecoin:** Positive basket performance rebases balances up; drawdowns rebase balances down proportionally.
- **Testnet asset provenance:** `tUSDC`, `tEURC`, and the `MXN` FX leg of `tCETES` read live from Stellar Testnet Reflector oracles. Local `tCETES` bond accrual (`1.08 MXN`) and `tAAPL`/`tNVDA` fallback prices (`$200`/`$160`, until a signed Pyth Pro payload is relayed into `PythPriceAdapter`) are clearly flagged in the UI.
- **Public `burn` / `burn_from` disabled:** Disabled on both `eUSD` (`UseRedeem`) and `weUSD` (`UseUnwrap`) so callers cannot destroy shares without reclaiming underlying collateral.
- **V2 Roadmap:** Build standalone composable **Dual-Tranche Volatility Buffer** (`weUSD` collateral → Senior positive-only rebasing `sUSD` + Junior leveraged buffer `xBASKET`), single-asset Soroswap Zapper router, and Mainnet integration with Etherfuse Stablebonds, Circle `EURC`/`USDC`, EquitX synthetics, and DTCC tokenized equities (H1 2027).

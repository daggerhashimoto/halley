# Elastic (`eUSD` / `weUSD`)

**Elastic is a basket-backed reserve on Stellar Soroban.** Velorum lets you try the four-token All-Weather basket on Stellar Testnet. Mint eUSD by depositing all four tokens in proportion to the reserve. Redeem eUSD for the underlying tokens.

An accepted price change adjusts the amount of eUSD you hold. Wrapping your shares into weUSD keeps the token count fixed and changes the value of each token. Both positions follow the same reserve.

---

## [Open Velorum on Stellar Testnet](https://velorum.0ai.run)

The hosted app uses test tokens. You can inspect the reserve and try the Simulator without connecting a wallet.

### Run the web app locally
```bash
cd frontend && pnpm install && pnpm build && pnpm start
```
Open [Velorum](http://localhost:3000), choose **Connect wallet → Testnet demo wallet**, then **Get starter basket**. Friendbot funds this browser-only test account. Use the four tokens to mint eUSD. Wrap shares into weUSD and open **Risk split** to mint sUSD or xBASKET. **Portfolio** shows your balances, collateral and claims.

**Simulator** opens in local preview mode. **Shared Testnet** lets you review and sign oracle changes and rebases that affect everyone using this deployment. See the [frontend guide](frontend/README.md) for the wallet, receipt and test workflows.

### Run All Smart-Contract Tests, Lint & Compiled-WASM Builds
```bash
make check          # fmt-check + clippy (-D warnings) + 8 WASMs + Rust and property tests
make bench-budget   # prints worst-case 8-asset compiled-WASM resource usage vs Protocol 30 limits
```

### Run Frontend Unit & Live Testnet Integration Tests
```bash
cd frontend && pnpm test && pnpm test:live
```

---

## Live Stellar Testnet Deployment

The [All-Weather manifest](deployments/all-weather-testnet.json) records Testnet contract IDs, WASM hashes, reference observations and initial balances. These weights are targets at launch. The mix changes as prices move. Each mint and redemption uses the current pool quantities.

| Test token | Initial weight | Exposure | Decimals |
| --- | ---: | --- | ---: |
| deJAAA | 55% | AAA-rated collateralized loan obligations | 18 |
| deJTRSY | 25% | US Treasury bills | 18 |
| CETES | 12% | Mexican Treasury bills, including peso exposure | 7 |
| XAUM | 8% | Gold | 9 |

The four Testnet tokens are mocks. The shared oracle starts from USD observations captured from RedStone on Stellar on December 29, 2026. It simulates changes independently for each token. The app reads current Testnet contract state. The snapshot does not update automatically with Mainnet markets.

| Component | Stellar Testnet contract |
| --- | --- |
| Elastic vault · eUSD | [`CB2TLUBBJ3YTWWW72YZLFH7RZJOZCVHEEXSWAP6QU5D3O65VKNWZSM7B`](https://stellar.expert/explorer/testnet/contract/CB2TLUBBJ3YTWWW72YZLFH7RZJOZCVHEEXSWAP6QU5D3O65VKNWZSM7B) |
| Wrapper · weUSD | [`CAO4ZTI5T2UOLZKWJ6YBG2GVRHARG3WQD376B5OEFIDTXEO73R5PVDMU`](https://stellar.expert/explorer/testnet/contract/CAO4ZTI5T2UOLZKWJ6YBG2GVRHARG3WQD376B5OEFIDTXEO73R5PVDMU) |
| Tranche vault · sUSD | [`CAQHAL63OCLSPBVMTJY4YBOTCX6OXZPN7UYK5KYKZGYPNXSZJP6G2UGQ`](https://stellar.expert/explorer/testnet/contract/CAQHAL63OCLSPBVMTJY4YBOTCX6OXZPN7UYK5KYKZGYPNXSZJP6G2UGQ) |
| Junior token · xBASKET | [`CBPSUJDFMH2MQDPRL3HYKKTC3PSMGGV3D3CPG2X47FKEUFADD6CJ3IWP`](https://stellar.expert/explorer/testnet/contract/CBPSUJDFMH2MQDPRL3HYKKTC3PSMGGV3D3CPG2X47FKEUFADD6CJ3IWP) |
| Testnet oracle | [`CANFIAPMKG3KRJLBA6NN36ZOQUD2FYQMZNZOEMNMSQYILFRXFCTVQRQP`](https://stellar.expert/explorer/testnet/contract/CANFIAPMKG3KRJLBA6NN36ZOQUD2FYQMZNZOEMNMSQYILFRXFCTVQRQP) |
| Starter basket faucet | [`CDSKXV26CA6EENX3FW2SWSLIXARY5TOYGRU3LGVMZ5454MWI5SVSINTO`](https://stellar.expert/explorer/testnet/contract/CDSKXV26CA6EENX3FW2SWSLIXARY5TOYGRU3LGVMZ5454MWI5SVSINTO) |

[The vault initialization](https://stellar.expert/explorer/testnet/tx/aab0c27f94bf7eec3d03fa826b906aad34c8622fc37e681c85a01def7b0bb82f) locked two starter packs worth about $200 in test tokens. [Risk split initialization](https://stellar.expert/explorer/testnet/tx/431d7330af59ce596819dc6c02262d32a0f78fdfcb449f8f6392f85fb5684b74) seeded $100 on the sUSD side and $25 on the xBASKET side, for 125% initial coverage. The pool requires 115% coverage. Eligible sUSD gains are calculated on the senior claim at 65% of the weUSD return above its previous high, subject to that coverage requirement.

See the [signed browser checks](frontend/VERIFICATION.md). Wallets with positions in the [original deployment](deployments/testnet.json) can still access those balances, claims and local receipts in the [legacy portfolio](https://velorum.0ai.run/legacy#portfolio). Switching vaults never moves funds.

---

## Architecture & Core Invariants

```text
elastic/
├── Makefile                       # Builds & verifies both Cargo workspaces
├── contracts/
│   ├── elastic-vault/             # eUSD SEP-41 rebasing token + proportional in-kind vault (soroban-sdk 28)
│   ├── weusd-wrapper/             # 1:1 share-locked non-rebasing wrapper via OpenZeppelin v0.8 (soroban-sdk 28)
│   ├── tranche-vault/             # sUSD senior shares, collateral checks and epoch settlement
│   ├── xbasket-token/             # Junior xBASKET token
│   └── mock-rwa-faucet/           # Testnet collateral tokens, 1-click BasketFaucet, StressOracle
├── adapters/
│   └── pyth-price-adapter/        # Isolated soroban-sdk 26.1 workspace wrapping pyth-lazer-stellar-sdk 0.5
├── frontend/scripts/             # All-Weather reference reader and Testnet deployment
├── scripts/deploy-testnet.sh      # Original five-token Testnet deployment
├── scripts/deploy-v2-testnet.sh   # Adds the two V2 contracts to the existing V1 deployment
├── deployments/                  # All-Weather and legacy Testnet manifests
└── frontend/                      # Next.js 16 + TypeScript app wired to live Stellar Testnet
```

### Key Design Properties
1. **Oracle-Independent Issuance & Exit:** Minting `k` shares pulls $\lceil q_i k / S \rceil$ of each basket asset; redeeming `k` shares returns $\lfloor q_i k / S \rfloor$. Per-asset round-trip conservation ($o_i \le a_i$) holds regardless of oracle lag, weekend FX closures, or price spikes.
2. **Single Authoritative Share Ledger & Permanent Seed:** One `Persistent` `Shares(Address)` map (`Instance` holds only bounded $\le 8$-asset global state), locked non-withdrawable seed (`LockedSeedShares`), live balances (`token.balance - reserved_claims`), and `U256` math—eliminating first-depositor inflation attacks, stock-split bookkeeping drift, and `Instance`-storage growth bombs.
3. **Fault-Tolerant Multi-Asset Redemptions:** `redeem_shares` uses `try_transfer` per asset. If one token lacks a trustline or is frozen by an issuer, the other assets still deliver immediately and the blocked leg moves to an isolated `Persistent` `Claim(user, asset)` withdrawable via `claim()`.
4. **Circuit breaker and oracle checks.** A large price move can make `sync_rebase()` return `Ok(SyncOutcome::Tripped)`. The transaction succeeds and the vault records a pending snapshot. Confirming a persistent move requires another signed sync after at least 15 minutes with independent, agreeing readings within the allowed bounds. Nothing runs on a timer. See [how to check price recovery](frontend/README.md#recovering-from-a-price-hold). The legacy deployment also uses Reflector and a Pyth price adapter.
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
- The public Testnet oracle supports signed price changes and resets. Anyone can affect its simulated prices. Test tokens do not convey claims on Mainnet assets.
- **Public `burn` / `burn_from` disabled:** Disabled on both `eUSD` (`UseRedeem`) and `weUSD` (`UseUnwrap`) so callers cannot destroy shares without reclaiming underlying collateral.
- **V2 on Testnet:** Velorum’s Risk split deposits weUSD into the senior sUSD and junior xBASKET tranches. See [deployment and browser receipts](frontend/VERIFICATION.md).
- **Roadmap:** Mainnet launch on yield-bearing Stellar RWA collateral, a single-asset Soroban Zapper router, and additional multi-asset vaults.

# Oracles, Circuit Breakers & Threat Model

Halley isolates collateral accounting from price feeds: `ElasticVault` mints and redemptions are strictly proportional in kind and never query an oracle. Oracles drive only displayed USD NAV (`eUSD`/`hyUSD` rebasing, `weUSD`/`hYIELD` exchange rate) and `TrancheVault` risk-split valuation.

All oracle logic lives in `contracts/elastic-vault/src/oracle.rs`.

---

## 1. SEP-40 Consumption & Median Filtering

Each basket asset carries an immutable token address and an admin-updatable `AssetConfig`:

```rust
pub struct AssetConfig {
    pub token: Address,
    pub token_decimals: u32,      // 6..=18, verified against TokenClient::decimals()
    pub oracle: Address,          // SEP-40 PriceFeed contract
    pub oracle_asset: Sep40Asset, // Sep40Asset::Stellar(Address) or Sep40Asset::Other(Symbol)
    pub oracle_decimals: u32,     // 0..=18, verified against PriceFeedClient::decimals()
    pub use_median: bool,         // true: median of up to 3 fresh prices; false: lastprice
    pub max_staleness_secs: u64,
    pub max_deviation_bps: u32,
    pub min_price_usd: i128,      // 7-decimal hard lower bound
    pub max_price_usd: i128,      // 7-decimal hard upper bound
}
```

### Reading Validation (`usable_reading` & `median_reading`)

For each asset during `sync_rebase()`:
1. **Staleness & positivity:** A sample is usable only if `sample.price > 0`, `sample.timestamp <= ledger_ts`, and `ledger_ts - sample.timestamp <= max_staleness_secs`.
2. **Decimal scaling:** `to_usd_decimals` converts raw oracle precision (`oracle_decimals`) to `7` decimals (rounding down when scaling from `> 7`, multiplying when `< 7`) and requires the scaled price to stay strictly positive.
3. **Monotonic timestamps:** Any reading with `obs_ts < accepted.obs_ts[i]` (a feed jumping backwards in time) is rejected and treated as stale.
4. **Optional 3-sample median (`use_median == true`):** Requests `prices(asset, 3)`, deduplicates by timestamp, keeps the 3 newest usable samples, sorts ascending, and selects `prices[(count - 1) / 2]` (no averaging; with 2 samples picks the lower one), stamped with the newest sample's timestamp.
5. **Graceful per-feed fallback:** If a feed reverts, is unreachable, or has no fresh reading, `sync_rebase` carries forward `(accepted.prices[i], accepted.obs_ts[i])` and marks the candidate as `partial = true`.

---

## 2. Circuit Breaker State Machine

`sync_rebase()` is **permissionless** and **non-reverting on anomalies**: if an oracle trips a limit, returning `Ok(SyncOutcome::Tripped)` persists the `PendingSnapshot` and sets `ValuationStatus::CircuitBreakerTripped`. (Reverting would discard the pending snapshot and leave the vault stuck in `Live`.)

### Constants

| Constant | Value | Role |
| --- | --- | --- |
| `MAX_AGG_DELTA_BPS` | `1_500` (`15%`) | Maximum basket-wide NAV move accepted in a single sync |
| `CONFIRM_DELAY_SECS` | `900` (`15 min`) | Wait time before a permissionless second sync can confirm a tripped move |
| `CONFIRM_TOLERANCE_BPS` | `200` (`2%`) | Maximum drift allowed between pending prices and confirming prices |
| `PENDING_EXPIRY_SECS` | `3_600` (`60 min`) | Window during which the admin may commit a pending snapshot via `confirm_pending_snapshot` |

### Exact Deviation Checks

Every deviation check uses exact cross-multiplication (`math::deviates_beyond`) so fractional breaches are never rounded away:

```text
deviates_beyond(old, new, bps)  <=>  |new - old| * 10_000 > old * bps
```

A candidate snapshot triggers the breaker (`trip`) if **any** of the following holds:
1. **Hard bounds breach:** Any fresh asset price falls outside `[min_price_usd, max_price_usd]`.
2. **Per-asset deviation breach:** Any fresh asset price satisfies `deviates_beyond(accepted_price, reading_price, asset.max_deviation_bps)`.
3. **Aggregate NAV breach:** Comparing live quantities at `accepted.prices` vs `candidate.prices` satisfies `deviates_beyond(old_nav, new_nav, 1_500)` or overflows `i128`. Using live quantities on both sides ensures direct donations, splits, or clawbacks are never misclassified as price moves.

### Testnet deployment settings

The [All-Weather script](../frontend/scripts/deploy-all-weather.mjs) uses 36 hours and calculates each bound from the launch price rounded down to seven decimals. The lower bound rounds down again after division by ten. The [Omnichain Yield script](../scripts/deploy-omnichain-tranched-testnet.mjs) uses 24 hours and fixed bounds. The administrator can update oracle settings after launch.

| Vault | Asset | `max_deviation_bps` | `max_staleness_secs` | Hard Bounds (USD) | Oracle Source |
| --- | --- | --- | --- | --- | --- |
| All-Weather | `deJAAA` | `300` (3%) | `129600` | 0.1× – 10× launch price | `StressOracle` (14 decimals) |
| All-Weather | `deJTRSY` | `200` (2%) | `129600` | 0.1× – 10× launch price | `StressOracle` (14 decimals) |
| All-Weather | `CETES` | `500` (5%) | `129600` | 0.1× – 10× launch price | `StressOracle` (14 decimals) |
| All-Weather | `XAUM` | `1000` (10%) | `129600` | 0.1× – 10× launch price | `StressOracle` (14 decimals) |
| Omnichain Yield | `hSUSDAI` | `300` (3%) | `86400` | `$0.50` – `$3.00` | `CrossChainRateOracle` (8d, LZ V2) |
| Omnichain Yield | `hSUSDE` | `300` (3%) | `86400` | `$0.50` – `$3.00` | `CrossChainRateOracle` (8d, LZ V2) |
| Omnichain Yield | `hSYRUPUSDC` | `300` (3%) | `86400` | `$0.50` – `$3.00` | `CrossChainRateOracle` (8d, LZ V2) |
| Omnichain Yield | `deJAAA` | `300` (3%) | `86400` | `$0.50` – `$3.00` | `StressOracle` (14d) / RedStone Mainnet |

### State Transitions

```text
                      all feeds fresh & within limits
          +-----------------------------------------------------+
          |                                                     v
     [  Live (0)  ] <---- fresh sync within limits ---- [  Partial (1)  ]
          |   ^           (or confirmed after 15m)              |
          |   |                                                 |
   breach |   | permissionless confirm:                         | breach
   or OOB |   |   - in bounds & representable NAV               | or OOB
          |   |   - every asset within 2% of pending            |
          |   |   - waited >= 15 min since tripped_at           |
          |   |   - every moved asset has obs_ts > pending_ts   |
          |   | OR admin confirm_pending_snapshot(expected_nav) |
          v   |                                                 v
    [  CircuitBreakerTripped (2)  ] <---------------------------+
```

**Anti-self-confirmation rule (`independently_observed`):** For every asset whose candidate price differs from `accepted` by more than `min(max_deviation_bps, 200 bps)`, the confirming sync requires `candidate.obs_ts[i] > pending.obs_ts[i]`. A single stale anomalous print still inside `max_staleness_secs` cannot confirm itself 15 minutes later; the feed must publish a genuinely newer observation that agrees within 2%.

**Admin confirmation guardrails:** `confirm_pending_snapshot(expected_nav)` requires:
- A stored `PendingSnapshot` (`Error::NoPendingSnapshot (60)`).
- `pending.new_nav == expected_nav` (`Error::PendingNavMismatch (61)`), binding admin approval to the exact reviewed snapshot and rejecting `i128::MAX` overflow placeholders.
- `ledger_ts - pending.tripped_at <= 3600` (`Error::PendingExpired (62)`).
- Every pending price inside `[min_price_usd, max_price_usd]`.

---

## 3. Cross-Contract Impact When Not `Live`

| Action | `Live (0)` | `Partial (1)` | `CircuitBreakerTripped (2)` |
| --- | --- | --- | --- |
| `ElasticVault` mint / redeem / claim / transfer | Open | Open | Open |
| `WeUsd` wrap / unwrap / transfer | Open | Open | Open |
| `TrancheVault::redeem_senior*` | Open (settles first) | **Open** (at last accepted rate, no settlement) | **Open** (at last accepted rate, no settlement) |
| `TrancheVault::mint_senior` | Open (CR >= 115%) | Reverts (`#20`) | Reverts (`#20`) |
| `TrancheVault::mint_junior` | Open (`junior_nav > 0`) | Reverts (`#20`) | Reverts (`#20`) |
| `TrancheVault::redeem_junior` | Open (CR >= 115%) | Reverts (`#20`) | Reverts (`#20`) |
| `TrancheVault::sync_epoch` | Open | Reverts (`#20`) | Reverts (`#20`) |

Why junior redemptions wait while senior redemptions stay open: junior (`xBASKET`/`xYIELD`) is first-loss equity. Allowing junior to exit while a large downward move is sitting in `PendingSnapshot` would let junior holders escape before absorbing the loss. Allowing senior to exit at the last accepted price guarantees senior liquidity while leaving junior with the other side of any pending move (and any unpaid positive yield stays behind if senior exits during a hold).

---

## 4. Threat Model & Verification Boundary

| Risk Vector | Mitigation in Protocol | Residual Risk / Operational Control |
| --- | --- | --- |
| **Oracle manipulation / bad print** | Proportional mint/redeem in `ElasticVault` cannot be drained by bad prices (`no_coalition_profits` proved in Lean). Per-asset deviation, 15% aggregate cap, hard bounds, and 15-min independent re-observation guard `TrancheVault` prices. | Multiple sequential syncs can move prices beyond a single-sync deviation cap. Knowledge of an un-synced price move allows trading in `TrancheVault` ahead of `sync_rebase` (captured in `proofs/Tranche/Limits.lean`). |
| **Collateral issuer freeze / missing SAC trustline** | `ElasticVault::redeem` uses `try_transfer` and converts any failed leg into an isolated per-user `Claim` while still delivering every healthy leg. | `BasketZapper::zap_out` intentionally reverts (`Error::PartialRedemption (16)`) if any leg creates a claim so claims are never stranded under the zapper address; users fall back to direct `redeem_shares` + `claim`. |
| **Issuer clawback of collateral** | `Pool::load` clamps `pool_i = max(balance - reserved_claims, 0)` so accounting never goes negative. | If an issuer claws back tokens reserved for claims, claims pay first-come, first-served (documented in `proofs/README.md`). |
| **Inflation / dust attacks** | Locked non-redeemable launch seeds (`$100+` vault, `$50+` senior + `>=115%` CR junior) prevent empty-pool manipulation. Rounding always favors the vault (`ceil` on deposit/debit, `floor` on payout/mint). | Repeated near-total junior wipeouts can shrink junior price until very large junior mints hit `i128` overflow (`only_deposits_can_overflow`); all redemptions keep working. |
| **Fee-on-transfer / rebasing collateral** | `pull_exact` checks `balance_after - balance_before == amount`, rejecting non-exact tokens. Bridged `CrossChainOft` tokens are non-rebasing and exact-transfer. | Collateral tokens must be non-rebasing; rebasing yield tokens must be wrapped before inclusion. |
| **Cross-chain bridge / DVN compromise (Omnichain Yield)** | `CrossChainRateOracle` enforces `[min_rate_1e18, max_rate_1e18]` bounds and strictly non-decreasing timestamps, plus `ElasticVault`'s 3% deviation breaker and 15-min confirmation. `deJAAA` (20%) has zero bridge dependency. | Mainnet requires multi-DVN LayerZero ULN quorum (e.g., LayerZero Labs + Nethermind/Horizen/Google Cloud), multisig admin/delegate, and emergency `CrossChainOft::set_paused`. |

### What Lean 4 Proves vs. Does Not Prove

387 theorems in Lean 4.37.1 (standard axioms only, zero `sorry`) verify the handwritten accounting models of `ElasticVault`, `WeUsd`, `TrancheVault`, and their composition, cross-checked against 1,640 replayed Rust contract calls (`480` vault, `600` price sync, `560` tranche pool) and 9 Rust contract tests.

**Outside the Lean boundary:** compiled WASM equivalence, off-chain oracle accuracy, Stellar transaction auth/allowances, `BasketZapper` DEX swaps, LayerZero DVN verification, Soroban rent expiry, and Soroban CPU/memory limits (covered separately by Rust integration tests, Foundry tests, and budget benchmarks in [docs/zapper-and-budgets.md](zapper-and-budgets.md)).

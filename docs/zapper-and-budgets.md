# Single-Transaction USDC Zapper & Soroban Resource Budgets

`BasketZapper` (`contracts/basket-zapper/src/lib.rs`) turns multi-asset basket minting, wrapping, and tranching into a single atomic Stellar transaction starting or ending in USDC. Users never hold intermediate basket tokens or need Classic SAC trustlines for underlying reserve assets (such as `CETES`).

---

## 1. Atomic `zap_in`: `USDC -> eUSD / weUSD / sUSD / xBASKET` (or `hyUSD / hYIELD / syUSD / xYIELD`)

```text
User (USDC)
  |  1. pull max_usdc_in (single user auth; no approval tx)
  v
BasketZapper
  |  2. quote exact-out & swap USDC -> exact stroops needed for each basket leg (i = 0..N)
  |     enforcing per-leg cap (max_usdc_per_leg[i]) & global budget (max_usdc_in)
  v
ElasticVault::mint_shares(zapper, shares_out, needed)
  |  3. consumes 100% of every swapped leg -> zero collateral dust left behind
  |  4. Target routing:
  |       - Target::Eusd    -> eusd.transfer_shares(zapper, user, shares_out)
  |       - Target::WeUsd   -> weusd.wrap_shares -> weusd.transfer(zapper, user)
  |       - Target::SUsd    -> weusd.wrap_shares -> tranche.mint_senior -> tranche.transfer_shares
  |       - Target::XBasket -> weusd.wrap_shares -> tranche.mint_junior -> xbasket.transfer
  v
User receives target tokens + any unused USDC refund (max_usdc_in - total_usdc_spent)
```

### Exact-Output Precision & Sub-Invocation Auth (`contracts/basket-zapper/src/dex.rs`)

Because `ElasticVault::mint_shares` pulls `ceil(pool_i * shares_out / total_shares)` per leg, `BasketZapper` executes **exact-out** swaps so every acquired stroop goes straight into the vault:

- **`PoolRoute::SushiV3 { pool, usdc_is_token0 }`:** Calls `quote_exact_output` on-chain right before `swap` (using `MIN_SQRT_RATIO + 1` or `MAX_SQRT_RATIO - 1` price limits and `get_oracle_hints()`), verifies `quoted_usdc <= min(max_usdc_per_leg[i], remaining)`, authorizes the exact `usdc.transfer(zapper, pool, quoted_usdc)` sub-invocation via `env.authorize_as_current_contract`, executes `swap` with `-exact_out`, and checks live balance deltas (`asset_got == exact_out` and `0 < usdc_spent <= max_usdc`).
- **`PoolRoute::Aquarius { pool, usdc_idx, asset_idx }`:** Quotes via `estimate_swap_strict_receive` so cap breaches surface typed zapper errors (`#10` / `#11`) rather than opaque pool traps, authorizes `eff_max_i` (since live Aquarius pools pull `in_max` upfront and refund change), calls `swap_strict_receive`, and verifies exact token delivery and net USDC spend via balance deltas.
- **`PoolRoute::DirectInput`:** Supported for baskets containing USDC directly (zero swap overhead).

### Client-Side Budget Solving (`frontend/lib/zapper.ts`)

Users enter a **USDC budget** (e.g., `$50 USDC`) rather than a raw 13-decimal share count. `quoteZapInForUsdc` solves for the largest `shares_out` whose live cost + slippage headroom fits inside `usdcBudget` using two on-chain `preview_zap_in` simulations (plus a safety trim pass if AMM price impact pushes above budget), duplicating zero AMM math in TypeScript.

---

## 2. Atomic `zap_out`: `eUSD / weUSD / sUSD / xBASKET -> USDC`

1. Pulls `amount_in` of `source` from `user` and unwinds down to `eUSD` shares held by `zapper`:
   - `Target::Eusd`: `eusd.transfer_shares(user, zapper, amount_in)`
   - `Target::WeUsd`: `weusd.transfer` -> `weusd.unwrap`
   - `Target::SUsd`: `tranche.transfer_shares` -> `tranche.redeem_senior` -> `weusd.unwrap`
   - `Target::XBasket`: `xbasket.transfer` -> `tranche.redeem_junior` -> `weusd.unwrap`
2. Snapshots `zapper`'s balance and `eusd.claim_of(zapper, asset_i)` for every basket leg, then calls `eusd.redeem_shares(zapper, eusd_shares, zapper, [0; N])`.
3. **Zero-stranded-claims invariant:** For every leg `i`, verifies `claim_after == claim_before` and `balance_delta == owed_i`. If any collateral token failed to transfer and created an unpaid `ElasticVault` claim, `zap_out` reverts with `Error::PartialRedemption (16)` so claims are never stranded under the zapper address; the user exits via direct `redeem_shares` + `claim`.
4. Executes exact-in swaps (`SushiV3::swap` with `+exact_in` or `Aquarius::swap`) enforcing `usdc_i >= min_usdc_per_leg[i]` (`#13`) and `total_usdc_out >= min_usdc_out` (`#14`), and transfers `total_usdc_out` to `user`.

### `BasketZapper` Error Reference (`contracts/basket-zapper/src/errors.rs`)

| Code | Variant | Meaning |
| --- | --- | --- |
| `1`–`7` | `InvalidAmount`, `InvalidRouteLength`, `InvalidRouteConfig`, `InvalidParamLength`, `InvalidUser`, `InvalidVaultConfig`, `TrancheNotConfigured` | Input, route, or constructor validation |
| `8`, `9` | `Paused`, `DeadlineExpired` | Emergency pause or stale quote deadline |
| `10`, `11` | `LegMaxUsdcExceeded`, `MaxUsdcExceeded` | `zap_in` exceeded per-leg or total USDC cap |
| `12` | `InsufficientSwapOutput` | Pool returned fewer tokens than required |
| `13`, `14`, `15` | `LegMinUsdcNotMet`, `MinUsdcNotMet`, `MinTargetOutNotMet` | Output slippage guard triggered |
| `16` | `PartialRedemption` | A reserve token could not transfer during `zap_out`; use direct redeem |
| `17` | `MathOverflow` | Checked arithmetic overflow |

---

## 3. Compiled WASM Sizes

All seven production Soroban contracts compile via `stellar contract build --locked` (Rust `wasm32v1-none`, `release` profile with `wasm-opt`), staying well below Soroban's contract binary limits:

| Contract | Optimized WASM (`target/contracts/`) | Exported Functions |
| --- | --- | --- |
| `elastic_vault.wasm` | `47,387 bytes` (`46.3 KB`) | Vault, SEP-41, oracle sync, claims, admin |
| `tranche_vault.wasm` | `39,163 bytes` (`38.2 KB`) | Senior SEP-41, mint/redeem, epochs, views |
| `basket_zapper.wasm` | `26,983 bytes` (`26.4 KB`) | `zap_in`, `zap_out`, quotes, route admin |
| `cross_chain_oft.wasm` | `25,944 bytes` (`25.3 KB`) | SEP-41, LZ V2 OFT `send`, `lz_receive`, OApp config |
| `weusd_wrapper.wasm` | `16,185 bytes` (`15.8 KB`) | SEP-41, wrap/unwrap, SEP-56-style views |
| `cross_chain_oracle.wasm` | `15,338 bytes` (`15.0 KB`) | LZ V2 `lz_receive`, SEP-40 `lastprice`/`prices` |
| `xbasket_token.wasm` | `11,610 bytes` (`11.3 KB`) | Vault-gated junior SEP-41 token |

---

## 4. Measured Soroban Resource Budgets (Live Stellar Testnet)

Stellar Soroban per-transaction network limits (`stellar network settings`):
- **CPU instructions:** `400,000,000`
- **Memory:** `40 MiB` (`41,943,040` bytes)
- **Ledger footprint:** `400` total entries (`200` write entries)
- **Write bytes:** `132,096` bytes
- **Contract events:** `16,384` bytes

Live `simulateTransaction` measurements against the deployed 4-asset Testnet vaults (**All-Weather** and **Omnichain Yield**, including full 4-leg DEX swaps + vault mint + wrapper + tranche mint in one transaction):

| Operation | CPU Instructions | % of 400M Limit | Write Bytes | Footprint (`RO / RW`) | Min Resource Fee |
| --- | --- | --- | --- | --- | --- |
| All-Weather `sync_rebase` | `7,472,589` | `1.9%` | `2,700 B` | `12 / 1` (`13`) | `0.00131 XLM` |
| All-Weather `sync_epoch` | `4,917,959` | `1.2%` | `616 B` | `6 / 1` (`7`) | `0.00105 XLM` |
| All-Weather `zap_in` (`USDC -> eUSD`) | `46,592,096` | `11.6%` | `6,524 B` | `15 / 21` (`36`) | `0.03552 XLM` |
| All-Weather `zap_in` (`USDC -> weUSD`) | `48,204,104` | `12.1%` | `6,920 B` | `17 / 24` (`41`) | `0.00836 XLM` |
| All-Weather `zap_in` (`USDC -> sUSD`) | `58,977,479` | `14.7%` | `7,684 B` | `18 / 27` (`45`) | `0.03798 XLM` |
| All-Weather `zap_in` (`USDC -> xBASKET`) | `57,886,909` | `14.5%` | `7,316 B` | `21 / 27` (`48`) | `0.01192 XLM` |
| All-Weather `preview_zap_out` (`xBASKET`) | `18,832,317` | `4.7%` | `0 B` | `36 / 0` (`36`) | `0.00180 XLM` |
| Omnichain `sync_rebase` | `9,910,043` | `2.5%` | `2,820 B` | `16 / 1` (`17`) | `0.00143 XLM` |
| Omnichain `sync_epoch` | `5,101,297` | `1.3%` | `784 B` | `6 / 1` (`7`) | `0.00106 XLM` |
| Omnichain `zap_in` (`USDC -> hyUSD`) | `49,005,756` | `12.3%` | `6,104 B` | `15 / 21` (`36`) | `0.03553 XLM` |
| Omnichain `zap_in` (`USDC -> hYIELD`) | `50,624,452` | `12.7%` | `6,500 B` | `17 / 24` (`41`) | `0.00750 XLM` |
| Omnichain `zap_in` (`USDC -> syUSD`) | `61,827,384` | `15.5%` | `7,432 B` | `18 / 27` (`45`) | `0.03801 XLM` |
| Omnichain `zap_in` (`USDC -> xYIELD`) | `60,708,661` | `15.2%` | `6,896 B` | `21 / 27` (`48`) | `0.00846 XLM` |
| Omnichain `preview_zap_out` (`xYIELD`) | `19,855,728` | `5.0%` | `0 B` | `36 / 0` (`36`) | `0.00183 XLM` |

Even the heaviest atomic operation — `zap_in(USDC -> syUSD)` spanning 4 cross-contract pool swaps, `ElasticVault::mint_shares`, `WeUsd::wrap_shares`, and `TrancheVault::mint_senior` — uses **15.5% of Soroban's CPU limit**, **11.3% of the footprint entry limit**, and **5.6% of the write-byte limit**.

### Worst-Case 8-Asset Compiled Budget Tests

Automated budget suites enforce Soroban limits against worst-case compiled WASM setups (every token and oracle instantiated as its own WASM contract, up to `MAX_BASKET_ASSETS = 8`):
- `contracts/elastic-vault/src/test/budget.rs` — 8-asset `initialize`, `mint_shares`, `redeem_shares` (all 8 delivered + all 8 claim fallbacks), `claim`, `sync_rebase` (applied + tripped), `confirm_pending_snapshot`, and `WeUsd` wrap/unwrap.
- `contracts/tranche-vault/src/test/budget.rs` — all `TrancheVault` and `XBasketToken` operations over an 8-asset compiled `ElasticVault`, including rebase-on-trade and insolvent shortfall exits.
- `contracts/basket-zapper/src/test/budget.rs` — `zap_in` and `zap_out` for all 4 targets over mixed SushiV3 and Aquarius compiled pools.

Run locally with:

```sh
make bench-budget
```

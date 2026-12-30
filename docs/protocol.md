# Protocol & Accounting Specification

Halley is a multi-vault tranched reserve protocol on Stellar Soroban. Every vault deploys the same four core contracts (`ElasticVault`, `WeUsd`, `TrancheVault`, and `XBasketToken`) with per-vault SEP-41 token metadata and configurable senior yield sharing.

- **All-Weather:** `eUSD` / `weUSD` / `sUSD` / `xBASKET` (`senior_yield_share_bps = 6500` = 65%)
- **Omnichain Yield:** `hyUSD` / `hYIELD` / `syUSD` / `xYIELD` (`senior_yield_share_bps = 7500` = 75%)

All fixed-point arithmetic runs over non-negative `i128` values with intermediate products widened to Soroban `U256` (`contracts/elastic-vault/src/math.rs`, `contracts/tranche-vault/src/math.rs`). Two `i128` magnitudes multiply to less than $2^{254}$, so intermediate multiplication never overflows; narrowing the quotient back to `i128` is always checked.

---

## 1. Contract Stack & Precision

| Contract | Default Symbol | Omnichain Symbol | Decimals | Authoritative Ledger |
| --- | --- | --- | --- | --- |
| `ElasticVault` | `eUSD` | `hyUSD` | `7` (displayed USD), `13` (internal shares) | `DataKey::Shares(Address)` (`Persistent`) |
| `WeUsd` | `weUSD` | `hYIELD` | `13` | OpenZeppelin `TotalSupply` (1:1 with locked vault shares) |
| `TrancheVault` | `sUSD` | `syUSD` | `7` (displayed USD), `13` (internal senior shares) | `DataKey::SeniorShares(Address)` (`Persistent`) |
| `XBasketToken` | `xBASKET` | `xYIELD` | `13` | OpenZeppelin `TotalSupply` (mint/burn gated to pinned `TrancheVault`) |

Constants shared across deployments:
- `MAX_BASKET_ASSETS = 8`
- `USD_DECIMALS = 7` (1 stroop = `$0.0000001`)
- `SHARES_PER_SEED_STROOP = 1_000_000` (giving `7 + 6 = 13` share decimals)
- `WEUSD_UNIT = 10^13`
- `MIN_SEED_USD = 1_000_000_000` (`$100.00` minimum vault seed)
- `MIN_SEED_SENIOR_USD = 500_000_000` (`$50.00` minimum tranche senior seed)
- `MIN_CR_BPS = 11_500` (`115%` coverage floor)
- `BPS_DENOMINATOR = 10_000`

---

## 2. `ElasticVault`: Rebasing Multi-Asset Reserve

### 2.1 One Authoritative Ledger (`shares`)

`ElasticVault` stores per-user share counts rather than dollar balances. For a holder with `shares` out of `total_shares` and cached vault valuation `nav` (7-decimal USD):

```text
balance(user)            = floor(shares * nav / total_shares)
assets_from_shares(s)    = floor(s * nav / total_shares)
shares_from_assets(a)    = floor(a * total_shares / nav)
```

For nominal transfers and redemptions (`transfer`, `transfer_from`, `redeem_amount`), `shares_to_debit(owner, amount)` prevents dust stranding:

- If `amount == balance(owner)`, debit **all** `owned` shares.
- If `amount < balance(owner)`, debit `ceil(amount * total_shares / nav)` (rounding against the sender/redeemer).
- If `amount > balance(owner)`, revert with `Error::InsufficientBalance (14)`.

Public SEP-41 `burn` and `burn_from` always panic with `Error::UseRedeem (28)` so shares cannot be destroyed without paying out collateral.

### 2.2 Locked Seed & Inflation-Attack Immunity

During `initialize(assets, seed_amounts)`:
1. Admin deposits `seed_amounts[i] > 0` for each asset (`1..=8` distinct collateral tokens with `token_decimals in 6..=18` and verified `TokenClient::decimals() == token_decimals`).
2. `oracle::initial_snapshot` requires every feed to be fresh and within `[min_price_usd, max_price_usd]`.
3. `nav = sum_i floor(quantity_i * price_i / 10^token_decimals_i)` must satisfy `nav >= $100`.
4. `locked_seed_shares = nav * 1_000_000` is recorded in `TotalShares` and `LockedSeedShares`, credited to no user address.

Because `locked_seed_shares` can never be redeemed, `total_shares > 0` and every asset pool starts strictly positive. First-depositor share-inflation attacks and divide-by-zero empty-vault edge cases are structurally eliminated.

### 2.3 Price-Independent Mint & Redeem

Every live asset pool quantity is derived directly from on-chain token balances minus reserved claims:

```text
pool_i = max(Token_i.balance(vault) - reserved_claims_i, 0)
```

**Minting (`mint_shares(user, shares_out, max_in)`):**
- Requires `!mint_paused` and `pool_i > 0` for every asset (`Error::EmptyPool (21)` otherwise).
- Computes exact proportional deposits rounded **up** in favor of existing holders:
  ```text
  amount_in_i = ceil(pool_i * shares_out / total_shares)
  ```
- Verifies `amount_in_i <= max_in[i]` (`Error::MaxInExceeded (22)`).
- Executes `pull_exact`, checking `balance_after - balance_before == amount_in_i` (`Error::TransferMismatch (25)` rejects fee-on-transfer or rebasing collateral).
- Updates `total_shares`, `user_shares`, and recomputes `nav` at the existing `accepted.prices`. **No oracle is read.**

**Redeeming (`redeem_shares`, `redeem_amount`, `redeem_all`):**
- Always open: ignores `mint_paused`, ignores `ValuationStatus`, and never queries any oracle.
- Computes proportional payouts rounded **down** in favor of remaining holders:
  ```text
  amount_out_i = floor(pool_i * shares_in / total_shares)
  ```
- Verifies `amount_out_i >= min_out[i]` (`Error::MinOutNotMet (23)`) and that at least one leg is non-zero (`Error::NothingToRedeem (24)`).
- Commits share burns and `total_shares` reduction **before** external transfers.
- If `pool.nav()` overflows `i128` (for instance, if an issuer minted extreme supply into the vault), redemption still succeeds: `nav` decreases by `nominal = assets_from_shares(shares_in)` and `oracle::freeze` sets `ValuationStatus::CircuitBreakerTripped` with no pending snapshot.

### 2.4 Unstoppable Redemptions & Claim Fallback

For each asset leg `i` with `amount_out_i > 0`, `redeem` calls `TokenClient::try_transfer(&vault, &to, &amount_out_i)`:
- If the transfer succeeds, `to` receives the collateral immediately.
- If the transfer fails (e.g., an issuer paused or froze `to`, or `to` lacks a Classic SAC trustline), the transaction does **not** revert. Instead:
  - `Claim(to, asset_i) += amount_out_i`
  - `reserved_claims[i] += amount_out_i`
  - Emits `ClaimCreated { user: to, asset, amount }`.

Later, once the restriction clears or the user supplies another destination address `to' != vault`, `claim(user, asset, to')` decrements `reserved_claims[i]`, zeroes `Claim(user, asset)`, and transfers the owed tokens. Reserved claims are excluded from `pool_i` so subsequent mints and redemptions never double-count them.

### 2.5 Pre-Launch Metadata Customization

Before `initialize`, the pinned admin may call `set_metadata(name, symbol)` to customize the SEP-41 token name and ticker (e.g., `"Halley Omnichain Yield Reserve"` / `"hyUSD"`). Once `initialize` runs, `set_metadata` permanently returns `Error::AlreadyInitialized (1)`.

---

## 3. `WeUsd`: Non-Rebasing Wrapper (`weUSD` / `hYIELD`)

`WeUsd` converts rebasing `ElasticVault` balances into an exact-transfer SEP-41 token compatible with AMMs, lending markets, and `TrancheVault`.

- **1:1 share parity:** `DECIMALS = 13`. Locking `s` vault shares via `wrap_shares(user, s)` mints exactly `s` raw units of `weUSD`. `wrap_amount(user, eusd_amt)` converts full displayed balance to all shares and partial amounts via `shares_from_assets` (floor).
- **Direct donation isolation:** `total_assets()` returns `eusd.assets_from_shares(TotalSupply::total_supply())` rather than querying `eusd.shares_of(weusd_contract)`. Vault shares sent directly to the wrapper contract do not alter `convert_to_assets` or inflate exchange rates.
- **Unconditional unwrap:** `unwrap(user, amount)` burns `amount` of `weUSD` and calls `eusd.transfer_shares(wrapper, user, amount)`. Public `burn` / `burn_from` panic with `Error::UseUnwrap (2)`.
- **Pre-wrap metadata:** `set_metadata(name, symbol)` is authorized by `eusd.admin()` and permanently locks once called or once the first share is wrapped (`DataKey::MetadataLocked`).

---

## 4. `TrancheVault` & `XBasketToken`: Risk Split (`sUSD` / `xBASKET`, `syUSD` / `xYIELD`)

`TrancheVault` holds a single collateral token: `weUSD` (or `hYIELD`). It splits the collateral's dollar NAV into two claims:

```text
total_nav      = weUSD.convert_to_assets(weUSD.balance(tranche_vault))
eff_senior_nav = min(senior.nav, total_nav)
junior_nav     = max(total_nav - senior.nav, 0)
```

`senior.nav` is the **contractual claim** owed to senior holders. It only increases on positive epochs and decreases proportionally on senior redemptions; drawdowns never reduce `senior.nav`. When `total_nav < senior.nav` (a shortfall), junior equity is `0` and every senior holder's displayed balance and redemption payout scales uniformly by `eff_senior_nav / senior.nav`.

### 4.1 Configurable Senior Yield Share & High-Water-Mark Epochs

Before `initialize`, the admin may call:
- `set_metadata(name, symbol)` (senior token)
- `set_junior_metadata(name, symbol)` (forwarded to pinned `XBasketToken`)
- `set_senior_yield_share_bps(bps)` for `bps in 1..=10_000` (defaults to `6_500`; set to `7_500` on Omnichain Yield)

Let `rate = weUSD.convert_to_assets(10^13)` be the current USD value of one whole `weUSD`, and let `hwm = senior.hwm_rate` be the highest `rate` already settled with senior holders.

**Eligible senior yield (`senior_yield`):**
```text
if rate <= hwm:
    owed = 0
else:
    owed = floor(senior.nav * (rate - hwm) * senior_yield_share_bps / (hwm * 10_000))
```

Computed via `math::mul_bps_div_floor`, which separates quotient and remainder so three-factor products never overflow `U256`.

**Coverage-gated payable yield (`payable_senior_yield(rate, backing)`):**
```text
ceiling = floor(backing * 10_000 / 11_500)
room    = ceiling - senior.nav
```
- If `owed == 0` or `room <= 0`: pay `0`, `hwm` unchanged (`EpochOutcome::Buffered`, or `Shortfall` if `total_nav < senior.nav`).
- If `owed <= room`: pay full `owed`, advance `hwm = rate` (`EpochOutcome::PositiveRebase`).
- If `owed > room > 0` (partial payment): advance the high-water mark proportionally only for the portion actually paid:
  ```text
  paid_up_to = hwm + floor((rate - hwm) * room / owed)
  paid       = senior_yield(paid_up_to)
  ```
  If `paid > 0`, `senior.nav += paid` and `hwm = paid_up_to`; any unpaid portion stays owed until backing rises above `115%`.

**Just-in-time settlement (`Pool::settled`):** While underlying `ElasticVault` is `Live`, every trade (`mint_senior`, `mint_junior`, `redeem_junior`, and `redeem_senior`) settles payable senior yield **before** pricing the trade, preventing traders from front-running pending epochs. For `mint_junior(weusd_in)`, settlement evaluates `backing = total_nav + usd_value(weusd_in)` so if a new junior deposit restores coverage above 115%, existing senior holders receive owed yield before the new junior shares are priced (the incoming junior depositor pays zero of the old yield because they mint at the post-settlement `junior_nav`).

### 4.2 Tranche Trade Pricing & Gating Matrix

| Operation | Underlying Status | Coverage & Solvency Gates | Pricing Formula |
| --- | --- | --- | --- |
| `mint_senior(weusd_in)` | Must be `Live` | `total_nav >= senior.nav`, `owed == 0` (`SeniorYieldOwed`), post-mint `CR >= 115%` | `shares = floor(usd * total_senior_shares / senior.nav)` |
| `redeem_senior(shares_in)` | **Any status** (settles only if `Live`) | `eff_senior_nav > 0` (never blocked by CR) | `usd = floor(shares_in * eff_senior_nav / total_senior_shares)`; `weusd_out = floor(weusd_balance * usd / total_nav)`; `senior.nav -= ceil(senior.nav * shares_in / total_senior_shares)` |
| `mint_junior(weusd_in)` | Must be `Live` | `junior_nav > 0` (`JuniorInsolvent` if wiped out); never blocked by CR | `xbasket = floor(usd * total_junior_shares / junior_nav)` |
| `redeem_junior(xbasket_in)` | Must be `Live` | `senior_claim = senior.nav + owed`; `junior_nav = total_nav - senior_claim > 0`; post-redeem `CR >= 115%` | `usd = floor(junior_nav * xbasket_in / total_junior_shares)`; `weusd_out = floor(weusd_balance * usd / total_nav)` |
| `sync_epoch()` | Must be `Live` | Permissionless | Applies `payable_senior_yield`, emits `SeniorRebase`, `EpochBuffered`, or `SeniorShortfall` |

Key safety details:
- **Exact CR checks:** `require_min_cr` uses cross-multiplication (`total_nav * 10_000 >= senior_nav * 11_500`), so fractional shortfalls are never rounded away.
- **Unconditional senior exit:** `redeem_senior` reduces `senior.nav` by `ceil(...)` so remaining senior shares are never over-claimed, and pays `weusd` at `eff_senior_nav` so early redeemers in a shortfall cannot drain par at the expense of later redeemers.
- **Non-blocking senior exits during price holds:** When `ElasticVault` is `Partial` or `CircuitBreakerTripped`, `mint_senior`, `mint_junior`, `redeem_junior`, and `sync_epoch` revert with `Error::UnderlyingValuationNotLive (20)`, while `redeem_senior` remains open at the last accepted `weUSD` rate.

---

## 5. Storage Layout, TTL Policy & Error Codes

### Storage Tiers & Rent Extension

Both `ElasticVault` and `TrancheVault` enforce identical Soroban archival protection (`DAY_IN_LEDGERS = 17_280`):

| Storage Tier | Keys | Extend Threshold | Extend To |
| --- | --- | --- | --- |
| `Instance` | Global config, `Assets`, `AcceptedSnapshot`, `PendingSnapshot`, `ReservedClaims`, `Senior`, totals, metadata | 29 days (`501,120` ledgers) | 30 days (`518,400` ledgers) |
| `Persistent` | `Shares(user)`, `Claim(user, asset)`, `SeniorShares(user)` | 53 days (`915,840` ledgers) | 60 days (`1,036,800` ledgers) |
| `Temporary` | SEP-41 allowances (via OpenZeppelin `Base`) | Managed by `live_until_ledger` | Managed by `live_until_ledger` |

Zero-balance persistent entries are removed immediately to avoid ledger bloat.

### Contract Error Reference

**`ElasticVault` (`contracts/elastic-vault/src/errors.rs`):**

| Code | Variant | Trigger |
| --- | --- | --- |
| `1`, `2` | `AlreadyInitialized`, `NotInitialized` | Lifecycle guards |
| `10`–`15` | `InvalidAmount`, `LengthMismatch`, `InvalidRecipient`, `MathOverflow`, `InsufficientBalance`, `InsufficientShares` | Input, arithmetic, and balance checks |
| `20`–`28` | `MintPaused`, `EmptyPool`, `MaxInExceeded`, `MinOutNotMet`, `NothingToRedeem`, `TransferMismatch`, `NoClaim`, `ZeroNav`, `UseRedeem` | Mint/redeem invariants |
| `40`–`47` | `InvalidBasketSize`, `InvalidAssetConfig`, `DuplicateAsset`, `UnknownAsset`, `SeedTooSmall`, `OracleUnavailable`, `PriceOutOfBounds`, `InvalidMetadata` | Setup and admin validation |
| `60`–`62` | `NoPendingSnapshot`, `PendingNavMismatch`, `PendingExpired` | Admin pending snapshot confirmation |

**`TrancheVault` (`contracts/tranche-vault/src/errors.rs`):**

| Code | Variant | Trigger |
| --- | --- | --- |
| `1`, `2` | `AlreadyInitialized`, `NotInitialized` | Lifecycle guards |
| `10`–`14` | `InvalidAmount`, `InvalidRecipient`, `MathOverflow`, `InsufficientBalance`, `InsufficientShares` | Input and balance checks |
| `20` | `UnderlyingValuationNotLive` | `ElasticVault` status is `Partial` or `CircuitBreakerTripped` |
| `21` | `CollateralRatioTooLow` | Post-trade coverage would drop below `115%` |
| `22`, `23` | `SeniorInsolvent`, `JuniorInsolvent` | Senior shortfall blocks `mint_senior`; zero junior NAV blocks junior mint/redeem |
| `24`–`29` | `ZeroOutput`, `MinOutNotMet`, `TransferMismatch`, `ZeroNav`, `UseRedeem`, `SeniorYieldOwed` | Trade pricing, settlement, and burn protection |
| `40`–`42` | `SeedTooSmall`, `InvalidMetadata`, `InvalidYieldShare` | Pre-launch configuration |

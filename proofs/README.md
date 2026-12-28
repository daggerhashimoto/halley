# Proofs of Elastic's economics

Lean 4 proofs about how the vault and wrapper create, price and redeem eUSD and weUSD.
No Mathlib: the only dependency is Lean itself.

```bash
./check.sh             # checks everything from source, about 20 seconds
recorder/record.sh     # optional: re-records the Rust contracts (needs cargo)
```

Both need Lean on the `PATH`. [elan](https://lean-lang.org/install/) reads `lean-toolchain` and
fetches the right version, 4.37.1 (a 660 MB download, larger unpacked). The recorder builds
into `target/recorder`, or `CARGO_TARGET_DIR` if set.

## What is proved

"Any run" means any sequence of mints, redemptions, transfers, wraps, claims, donations and
oracle updates, by any accounts, at any size, with any prices. Rows marked † exclude one thing:
an issuer clawing back that asset, which no contract can prevent.

| Claim | Theorem |
| --- | --- |
| **Nobody can trade value out of the vault.** † Take any group of accounts and any run that only they sign. If they end with at least the shares they started with, they hold no more of any asset than before, even if they control the oracle. | `no_coalition_profits` |
| † Collateral behind each share never falls, so a holder's exit never gets worse. | `backing_never_falls`, `entitlement_never_falls` |
| † Splitting or reordering trades never beats one direct mint or redemption. | `best_entry_is_direct`, `best_exit_is_direct` |
| Mint then redeem returns at most what was paid, and at most one raw unit less, even after someone has inflated the pool. | `round_trip`, `donation_recovery` |
| Prices never decide who owns what. Two vaults with the same calls (in shares) and different oracle histories end with identical ownership. | `oracle_cannot_move_assets` |
| **Redemption is always open.** No price, pause, failed transfer or flood of tokens from an issuer can block it, and nothing it computes overflows. If NAV itself no longer fits in an `i128`, displayed balances freeze to within a stroop. | `redemption_is_always_open`, `overflow_freezes_display` |
| An account that signs nothing loses no tokens, claims, shares or weUSD. | `step_bystander` |
| The locked seed always remains, so the share supply never reaches zero. | `Inv.seed_le`, `Inv.total_pos` |
| **$1 displayed redeems for $1 of collateral** at accepted prices, within one raw unit and one stroop per asset ($0.0000369 for the deployed basket). | `redemption_pays_par`, `mint_costs_par` |
| Balances never add up to more than NAV, and fall short by less than one stroop per account. | `balances_sum_to_nav` |
| Rebases are pro rata, to within a stroop. | `rebase_is_pro_rata` |
| A payment never overdraws or underpays, and is exact while a raw share is worth at most one stroop (a millionfold rise from launch). Sending the full balance leaves no dust. | `payment_is_exact`, `full_payment_takes_every_share` |
| Every weUSD can always be unwrapped, and every claim can be paid †. | `unwrap_never_blocked`, `claim_is_payable` |
| An oracle move reaches balances only within the limits, or after 15 minutes, 2% agreement and a new observation. A trip changes no balance, and a NAV that does not fit in an `i128` always trips. | `applied_sync_was_checked`, `tripped_sync_freezes`, `overflowing_sync_trips` |
| The middle of three samples ignores one bad print. (Which samples are used is not modelled.) | `median_filters_one_outlier` |

## What is not true

Each of these is a proved counterexample in [`Elastic/Limits.lean`](Elastic/Limits.lean).
The first four also run against the Rust contracts in
[`recorder/limits.rs`](recorder/limits.rs).

1. **One issuer can freeze valuation.** If the issuer of one basket asset mints close to
   `i128::MAX` of it to the vault, every `sync_rebase` trips the breaker and `mint_shares`
   fails, for the whole basket, until the excess is clawed back or redeemed. Redemption stays
   open.
2. **The breaker watches prices, not quantities.** A 10-for-1 split with a lagging feed is
   accepted as calm and overstates that asset tenfold until the feed catches up.
3. **The breaker's limits are per sync.** `n` syncs can move NAV by `1.15 ^ n`, with no minimum
   time between them (`unconfirmed_syncs_compound`).
4. **A clawback that reaches reserved claims makes them first come, first served.**
5. Other people's trades can cost a displayed balance up to one stroop per asset, in total
   (`display_holds_steady`).
6. With two usable samples the "median" is the lower one, so a low spike gets through to the
   breaker.

## How far to trust this

The proofs are about [`Elastic/Model.lean`](Elastic/Model.lean), a transcription of the Rust,
not about the compiled contracts. That one file is what to review. Evidence that it matches:

- 480 random calls to the real contracts, replayed step by step: pools, shares, balances,
  claims, wallets and NAV all agree. Four of the twelve runs flood one asset to near
  `i128::MAX`.
- 600 random `sync_rebase` calls, including trips, stale feeds, confirmations and NAVs on both
  sides of `i128::MAX`, replayed the same way.
- The unit tests of `math.rs` and the published numbers of the Testnet deployment.

Assumed rather than proved:

- Basket tokens move exactly the amount asked. (`mint_shares` rejects any that do not.)
- The weUSD contract signs for its shares only inside `unwrap`.
- "At accepted prices" is only as good as the oracle. Between a donation, split or clawback and
  the next mint, redemption or sync, displayed balances are out of date. That includes
  `valuation_status`: a vault whose NAV has stopped fitting in an `i128` reports it from the next
  redemption or sync on.

Not covered: which samples a median feed uses (recorded feeds use `lastprice`), the stored
`valuation_status` (the contract's own tests check it), the admin's
`confirm_pending_snapshot` and `update_asset_oracle`, authorization,
storage expiry, resource limits, a token contract that misbehaves when called, and the Pyth adapter.

Proofs for the V2 tranches (sUSD and xBASKET) are in progress in [`Elastic/Tranche`](Elastic/Tranche).
So far they show that the books balance and that what an sUSD share is owed never falls, except by
less than a stroop per redemption, shared by all remaining shares.

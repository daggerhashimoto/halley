# Proofs of Elastic's economics

Lean 4 proofs about how the vault and wrapper create, price and redeem eUSD and weUSD (V1), and
how V2 splits weUSD between sUSD, which loses last, and xBASKET, which loses first.
No Mathlib: the only dependency is Lean itself.

```bash
./check.sh             # checks everything from source, about 40 seconds
recorder/record.sh     # optional: re-records the Rust contracts (needs cargo)
```

Both need Lean on the `PATH`. [elan](https://lean-lang.org/install/) reads `lean-toolchain` and
fetches the right version, 4.37.1 (a 660 MB download, larger unpacked). The recorder builds
into `target/recorder`, or `CARGO_TARGET_DIR` if set.

## What is proved about V1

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

## What is proved about V2

Read this together with [what is not true of V2](#what-is-not-true-of-v2), which lists the ways
holders can lose.

These theorems are in the namespace `Elastic.Tranche`. sUSD's *claim* is its deposits plus the gains
it has been paid. Its *unpaid gain* is 60% of the claim, times the percentage by which weUSD's price
has risen above the price sUSD was last paid at. Every trade first pays sUSD what it can of that
gain, except that sUSD can leave without it while eUSD is not `Live`. "Accepted price" is the last
one eUSD accepted. One stroop is $0.0000001.

| Claim | Theorem |
| --- | --- |
| **xBASKET loses first.** While the collateral covers sUSD's claim, a fall in price changes no sUSD balance. Past that point every sUSD share is worth the same part of what is left, and the vault takes no deposits. | `losses_hit_xbasket_first`, `shortfall_is_shared_equally`, `no_deposits_in_a_shortfall` |
| **sUSD can always be redeemed for what is left**, in any shortfall and while eUSD's breaker is tripped. It pays the displayed balance in weUSD at the accepted price, to within a stroop and one raw weUSD. It is refused only if that comes to nothing: a displayed stroop is enough while one weUSD is worth less than $1,000,000. No realistic price makes it overflow. | `exit_is_always_open`, `a_stroop_is_enough`, `exit_pays_what_is_shown`, `exit_never_overflows` |
| **What each sUSD share is owed never falls**, through any run and any prices, except that each redemption can cost all other holders together at most a stroop. It can be *worth* less than it is owed: that is a shortfall. | `step_claim`, `claim_never_falls`, `holder_claim_never_falls` |
| **Nobody can trade value out of V2 while the price stays the same.** Take any group of accounts and any run in which only they trade. They end with no more than they started with, unpaid gains included, plus at most a stroop and one more per sUSD redemption. xBASKET is counted before deducting sUSD's unpaid gain. Counted at what it can be redeemed for, its holders can gain a little by splitting a payout (6 below). Proved while one weUSD costs less than about $30, or no more than sUSD was last paid at. | `no_coalition_profits`, `late_money_earns_nothing`, `ordinary_price_from_launch` |
| At the accepted price, and once due gains are paid: an sUSD exit costs the sUSD that stays less than a stroop and does not lower the collateral ratio, and no trade lowers what an xBASKET is worth. | `exits_do_not_hurt_those_who_stay`, `senior_exit_never_lowers_the_ratio`, `trades_never_lower_xbasket` |
| While the price stays the same, trades can delay sUSD's gains and shave a little off them, but not cancel them for the sUSD that stays. While eUSD is `Live`, anyone can collect them once the collateral covers claim and unpaid gain at 135%. For a 10% rise sUSD gets at least 5.77% instead of 6%, before rounding, however the payout is split. | `no_order_of_trades_cancels_a_payout`, `anyone_can_collect`, `mark_never_outruns_payment` |
| A payout leaves sUSD at least 135% covered. New sUSD and xBASKET exits leave at least 130%. xBASKET deposits only add collateral, apart from any gain they release. | `payout_leaves_135_percent`, `senior_mint_leaves_130_percent`, `junior_exit_leaves_130_percent`, `junior_deposit_only_adds_collateral` |
| Deposits and xBASKET exits are not underpaid by more than rounding, with xBASKET deposits priced *before* deducting sUSD's unpaid gain and exits *after* (5 below). | `senior_deposit_is_fair`, `junior_deposit_is_fair`, `junior_deposit_shares_unpaid_gains`, `junior_exit_is_fair` |
| An account that signs nothing and has approved nobody loses no tokens. weUSD is only ever moved. Displayed sUSD never adds up to more than it is worth. | `bystander_loses_nothing`, `weusd_is_conserved`, `balances_sum_to_worth` |

## What is not true of V2

Proved counterexamples in [`Elastic/Tranche/Limits.lean`](Elastic/Tranche/Limits.lean), most
important first. Those marked ‡ also run against the Rust contracts, in
[`recorder/tranche_limits.rs`](recorder/tranche_limits.rs) or the contract's own
`known_risks.rs`.

1. **sUSD can lose money.** Trades may leave as little as 130% collateral. From there a fall of
   more than about 23% uses up xBASKET, and sUSD bears the rest (`susd_can_lose_money`).
2. **sUSD's gains can be held back and lost.** xBASKET leaving and new sUSD may both thin the
   collateral to 130%, but gains are only paid if 135% remains. If the price then falls, the gain
   is gone (`thin_collateral_withholds_a_payout` ‡, `a_fall_cancels_an_unpaid_gain`). sUSD that
   leaves while a gain is unpaid loses its part (`susd_leaving_forfeits_an_unpaid_gain`).
3. **xBASKET can be unable to leave**: `redeem_junior` refuses every amount, for everyone, while
   the collateral is below 130% (`xbasket_can_be_locked_in`) and while eUSD is not `Live`
   (`xbasket_cannot_leave_while_eusd_is_not_live`).
4. **Trading ahead of a price eUSD has yet to accept pays**, at the cost of the other xBASKET. A
   known rise can be bought through xBASKET (`a_known_rise_can_be_bought` ‡). A known fall can be
   escaped through sUSD (`susd_can_be_bought_before_a_known_fall` ‡). sUSD that leaves while the
   breaker is tripped is paid at the old price: it gains if the pending price is higher and loses if
   it is lower (`susd_leaving_a_tripped_breaker_takes_the_move` ‡).
5. **Buying xBASKET while sUSD has an unpaid gain costs the buyer part of it**, unless the deposit
   is large enough to release it. In the example $1.03 comes straight back as $0.977, 5.2% less, at
   an unchanged price (`an_xbasket_buyer_pays_for_an_older_gain` ‡).
6. Splitting a payout costs sUSD a little, and anyone can split one by calling `sync_epoch` early
   (`splitting_a_payout_costs_susd`, `an_early_epoch_splits_a_payout`).
7. An sUSD exit can cost the others a stroop (`an_exit_can_cost_the_others_a_stroop`). With one
   weUSD at $100, a gain too small to show can be taken by a large deposit: $0.00006 in the example
   (`a_gain_too_small_to_show_can_be_taken`). With one weUSD at $0.0000002 a large xBASKET deposit
   can be refused where a smaller one is taken (`an_xbasket_deposit_can_be_too_large`).

## What is not true of V1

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

The proofs are about transcriptions of the Rust, not about the compiled contracts. For V1 that is
[`Elastic/Model.lean`](Elastic/Model.lean). For V2 it is
[`Elastic/Tranche/Model.lean`](Elastic/Tranche/Model.lean), and for overflow the functions from
`fit` to `tryRedeem` in [`Elastic/Tranche/Exit.lean`](Elastic/Tranche/Exit.lean). Those are the
files to review. Evidence that they match:

- V1: 480 random calls to the real contracts, replayed step by step: pools, shares, balances,
  claims, wallets and NAV all agree. Four of the twelve runs flood one asset to near
  `i128::MAX`.
- V1: 600 random `sync_rebase` calls, including trips, stale feeds, confirmations and NAVs on both
  sides of `i128::MAX`, replayed the same way.
- V2: 560 recorded steps, 126 of them price changes and 153 refused calls, replayed the same way.
  Most runs open with calls chosen to reach a crash, a shortfall or thin collateral, and go on with
  random ones. The model must refuse the same calls for the same reason, except the 3 that overflow
  an `i128`, which it does not model. Nine of the fourteen runs use the real eUSD, weUSD and xBASKET
  contracts. The other five use a stand-in for eUSD and weUSD, to reach extreme values and worthless
  collateral.
- The unit tests of `math.rs` and the published numbers of the Testnet deployment.

V2's overflow functions in `Exit.lean` have only been compared by reading. No recording covers them.

Assumed rather than proved:

- For V2's overflow theorem: every weUSD is backed by an eUSD share, and at least one whole weUSD's
  worth of eUSD shares exists. Both come from V1.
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

Not covered for V2:

- Any promise across a change of price, beyond sUSD's claim and who loses first: see 1, 2 and 4 above.
- That a gain is ever paid, or a limit on how long it can be held back.
- What sUSD fetches in a market. It redeems for weUSD at the last price eUSD accepted.
- Overflow in anything but an sUSD redemption by shares. Such a call fails and changes nothing.
- V1 and V2 together as one system. V2's proofs let eUSD's price and status change in any way.
- Allowances, signatures, minimum-output limits, storage expiry and resource limits.

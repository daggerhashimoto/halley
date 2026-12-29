# Proofs of Elastic's economics

Lean 4 proofs about how the vault and wrapper create, price and redeem eUSD and weUSD (V1), and
how V2 splits weUSD between sUSD, which loses last, and xBASKET, which loses first.
No Mathlib: the only dependency is Lean itself.

```bash
./check.sh             # checks everything from source, about a minute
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
| **Nobody can make up a price, the admin included.** Every accepted price, and every price waiting for confirmation, is the one from launch or one that the asset's feed showed to some `sync_rebase`. Prices never go back in time, and stay within the bounds as long as the admin leaves the oracle settings alone. | `every_price_was_read`, `prices_never_go_back_in_time`, `prices_stay_within_bounds` |
| **`Live` means that one single sync read every price from a feed that was not stale at that moment**, or that they are the prices from launch, and that no other reading is waiting. It does not mean that they are recent now (see 7 below). | `live_prices_were_all_fresh`, `live_does_not_expire` |
| Accepted prices change in only two ways: a sync that passes the breaker, or the admin confirming the reading that waits. A tripped valuation is freed only by those two, and only by a sync if no reading waits. | `prices_change_two_ways`, `only_a_check_frees_a_tripped_valuation` |
| **The admin's oracle calls move nobody's assets.** `confirm_pending_snapshot` accepts exactly the waiting reading with the NAV the admin named, within an hour and within bounds. `update_asset_oracle` changes no price, balance or status and drops the waiting reading. | `admin_moves_no_assets`, `confirm_accepts_the_waiting_reading`, `update_oracle_changes_no_value` |
| All of V1's theorems about books and balances hold with the status and the admin in the picture. | `Vault.play_is_run` |
| The middle of three samples ignores one bad print. (Which samples are used is not modelled.) | `median_filters_one_outlier` |

## What is proved about V2

Read this together with [what is not true of V2](#what-is-not-true-of-v2), which lists the ways
holders can lose.

These theorems are in the namespace `Elastic.Tranche`. sUSD's *claim* is its deposits plus the gains
it has been paid. Its *unpaid gain* is 65% of the claim, times the percentage by which weUSD's price
has risen above the price sUSD was last paid at. Every trade first pays sUSD what it can of that
gain, except that sUSD can leave without it while eUSD is not `Live`. "Accepted price" is the last
one eUSD accepted. One stroop is $0.0000001.

| Claim | Theorem |
| --- | --- |
| **xBASKET loses first.** While the collateral covers sUSD's claim, a fall in price changes no sUSD balance. Past that point every sUSD share is worth the same part of what is left, and the vault takes no deposits. | `losses_hit_xbasket_first`, `shortfall_is_shared_equally`, `no_deposits_in_a_shortfall` |
| **sUSD can always be redeemed for what is left**, in any shortfall and while eUSD's breaker is tripped. It pays the displayed balance in weUSD at the accepted price, to within a stroop and one raw weUSD. It is refused only if that comes to nothing: a displayed stroop is enough while one weUSD is worth less than $1,000,000. It does not overflow at any price of weUSD, under the size limits given below. | `exit_is_always_open`, `a_stroop_is_enough`, `exit_pays_what_is_shown`, `exit_never_overflows` |
| **What each sUSD share is owed never falls**, through any run and any prices, except that each redemption can cost all other holders together at most a stroop. It can be *worth* less than it is owed: that is a shortfall. | `step_claim`, `claim_never_falls`, `holder_claim_never_falls` |
| **Nobody can trade value out of V2 while the price stays the same.** Take any group of accounts and any run in which only they trade. They end with no more than they started with, unpaid gains included, plus at most a stroop and one more per sUSD redemption. xBASKET is counted before deducting sUSD's unpaid gain. Counted at what it can be redeemed for, its holders can gain a little by splitting a payout (5 below). Proved while one weUSD costs less than about $31, or no more than sUSD was last paid at. | `no_coalition_profits`, `late_money_earns_nothing`, `ordinary_price_from_launch` |
| At the accepted price, and once due gains are paid: an sUSD exit costs the sUSD that stays less than a stroop and does not lower the collateral ratio, and no trade lowers what an xBASKET is worth. | `exits_do_not_hurt_those_who_stay`, `senior_exit_never_lowers_the_ratio`, `trades_never_lower_xbasket` |
| **No trade can hold back sUSD's gains.** After any trade or `sync_epoch` while eUSD is `Live`, sUSD has been paid up to the current price, except perhaps for its last stroop. With weUSD at $1 that is about $0.000000065 per $1 of sUSD, and more at lower prices: 0.65 divided by weUSD's price in stroops. A rise that is gone before anyone trades is not paid (3 below). Proved if one weUSD cost at least two stroops at launch and costs less than about a quarter of the sUSD seed: $25 for a $100 seed. | `no_gain_is_held_back`, `no_order_of_trades_holds_back_a_payout`, `one_step_is_small` |
| Splitting a payout shaves a little off it. For a 10% rise sUSD gets at least 6.28% instead of 6.5%, before rounding, however the payout is split. At any price of weUSD, trades cannot cancel an unpaid gain for the sUSD that stays while the price stays the same, and anyone can collect it while eUSD is `Live` and the collateral covers claim and unpaid gain at 115%. | `mark_never_outruns_payment`, `no_order_of_trades_cancels_a_payout`, `anyone_can_collect` |
| Payouts, new sUSD and xBASKET exits all leave sUSD at least 115% covered. xBASKET deposits only add collateral, apart from any gain they release. | `payout_leaves_115_percent`, `senior_mint_leaves_115_percent`, `junior_exit_leaves_115_percent`, `junior_deposit_only_adds_collateral` |
| **Buying xBASKET and selling it straight back costs only rounding, if the sale is allowed**: two stroops, the value of one raw xBASKET and of one raw weUSD, and a share of any gain still unpaid, which is at most the last stroop's under the conditions of `no_gain_is_held_back`. Below 115% xBASKET cannot be sold, though it can be bought while it is worth anything (2 below). | `an_xbasket_round_trip_costs_only_rounding` |
| Deposits and xBASKET exits are not underpaid by more than rounding, with xBASKET deposits priced *before* deducting sUSD's unpaid gain and exits *after*. | `senior_deposit_is_fair`, `junior_deposit_is_fair`, `junior_deposit_shares_unpaid_gains`, `junior_exit_is_fair` |
| An account that signs nothing and has approved nobody loses no tokens. weUSD is only ever moved. Displayed sUSD never adds up to more than it is worth. | `bystander_loses_nothing`, `weusd_is_conserved`, `balances_sum_to_worth` |
| **An overflow can only refuse a call, never change what it does.** Whatever the numbers, a V2 call that gets through the contracts' checked arithmetic does exactly what the model says. So every theorem here holds for it. | `an_overflow_only_refuses` |
| **Only a deposit can overflow, and only if the new total of sUSD shares or xBASKET is too large to store.** Redemptions, transfers and `sync_epoch` never do, by shares or by amount, however far the price has moved since launch. This holds while the stored numbers fit in an `i128`, all eUSD is worth less than $3 × 10^30, and every weUSD has an eUSD share behind it (proved in the next section). | `only_deposits_can_overflow`, `only_a_large_deposit_overflows`, `amounts_never_overflow`, `bounded_from_launch` |
| sUSD deposits do not overflow either while all eUSD is worth less than $8 × 10^24, for the first 250 million sUSD redemptions. xBASKET deposits can (8 below). | `susd_deposits_never_overflow` |

## What is proved about V1 and V2 together

One model holds eUSD, weUSD, the tranche vault and xBASKET, and V2 reads its prices and keeps its
collateral in V1. These theorems are in the namespace `Elastic.System`, in
[`Elastic/System.lean`](Elastic/System.lean).
[`Elastic/System/Example.lean`](Elastic/System/Example.lean) runs a history through it.

| Claim | Theorem |
| --- | --- |
| **Every history of the whole is a history of V1 and a history of V2**, so the theorems about any run of V1, and those about any run of V2, hold with the two together. To V1, V2 is an account that sends weUSD. To V2, everything that happens in eUSD is a change of its price or status. | `run_is_a_vault_run`, `run_is_a_pool_run` |
| Every weUSD, V2's included, has an eUSD share behind it, and there are always at least 100 whole weUSD's worth of shares. | `weusd_is_backed` |
| **On top of the V1 model, no V2 call overflows but a deposit too large to store**, under the same size limits: the stored numbers fit in an `i128`, and all eUSD is worth less than $3 × 10^30. That weUSD is backed is no longer assumed. | `v2_calls_do_not_overflow`, `pool_is_ready` |
| **V2 takes deposits, pays gains and lets xBASKET leave only at prices that were checked**: one single sync read them all from feeds that were not stale at that moment, or they are eUSD's launch prices, and no other reading waits. They can still be old (7 under V1's limits). | `v2_trades_at_checked_prices` |
| weUSD from V2 can always be unwrapped into eUSD, whatever V2, the oracle or the admin do. | `weusd_can_always_be_unwrapped` |

## What is not true of V2

Proved counterexamples in [`Elastic/Tranche/Limits.lean`](Elastic/Tranche/Limits.lean), most
important first. Those marked ‡ also run against the Rust contracts, in
[`recorder/tranche_limits.rs`](recorder/tranche_limits.rs) or the contract's own
`known_risks.rs`.

1. **sUSD can lose money.** Trades may leave as little as 115% collateral. From there a fall of
   more than about 13% uses up xBASKET, and sUSD bears the rest (`susd_can_lose_money`).
2. **xBASKET can be unable to leave.** `redeem_junior` refuses every amount, for everyone, while
   the collateral is at or below 115% (`xbasket_can_be_locked_in` ‡) and while eUSD is not `Live`
   (`xbasket_cannot_leave_while_eusd_is_not_live`). At exactly 115% rounding can let a stroop out.
   It can still be bought there, as long as it is worth anything.
   - Anyone can cause this by minting enough sUSD, and again after a rise
     (`xbasket_can_be_locked_in_again_after_a_rise`). From 125% it takes new sUSD worth 67% of the
     sUSD there is. Minting and redeeming it costs little more than rounding and fees.
   - A fall causes it too: 8% from 125%. Paid gains use up cover, so a rise that later reverses
     can as well.
   - Whoever leaves first uses up the room. At 125% only 40% of the xBASKET can leave.
3. **sUSD can miss a gain.** If the price rises and falls back before anyone trades or calls
   `sync_epoch`, that gain is lost (`a_gain_nobody_collects_is_lost_in_a_fall`). Anyone can call
   `sync_epoch`, but only while eUSD is `Live`. sUSD that leaves while it is not goes without its
   unpaid gain (`susd_leaving_while_eusd_is_not_live_forfeits_an_unpaid_gain`).
4. **Trading ahead of a price eUSD has yet to accept pays**, at the cost of the other xBASKET. A
   known rise can be bought through xBASKET (`a_known_rise_can_be_bought` ‡). A known fall can be
   escaped through sUSD (`susd_can_be_bought_before_a_known_fall` ‡). sUSD that leaves while the
   breaker is tripped is paid at the old price: it gains if the pending price is higher and loses if
   it is lower (`susd_leaving_a_tripped_breaker_takes_the_move` ‡).
5. Splitting a payout costs sUSD a little, and anyone can split one by calling `sync_epoch` early
   (`splitting_a_payout_costs_susd`).
6. The last stroop of weUSD's price can stay unpaid (`one_price_step_can_stay_unpaid`). Until it is
   paid, `mint_senior` and `redeem_junior` can be refused. More can stay unpaid if one weUSD was
   worth a single stroop at launch, or is worth just over a quarter of the sUSD seed
   (`more_than_a_step_can_stay_unpaid_at_a_stroop`,
   `two_steps_can_stay_unpaid_above_a_quarter_of_the_seed`).
7. An sUSD exit can cost the others a stroop (`an_exit_can_cost_the_others_a_stroop`). With one
   weUSD at $100, a gain too small to show can be taken by a large deposit: $0.00006 in the example
   (`a_gain_too_small_to_show_can_be_taken`). With one weUSD at $0.0000002 a large xBASKET deposit
   can be refused where a smaller one is taken (`an_xbasket_deposit_can_be_too_large`).
8. **xBASKET deposits can overflow after repeated wipeouts**
   (`xbasket_deposits_can_overflow`). Whoever deposits when all xBASKET is worth a few stroops
   multiplies its supply enormously. In the example the third $100 deposit, each made with xBASKET
   worth one stroop, is refused. Deposits then stay limited until xBASKET is worth more or some of
   it is redeemed. Nothing else is affected.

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
7. **`Live` does not expire.** If nobody calls `sync_rebase`, the status stays `Live` and trades use
   the last accepted prices, however old (`live_does_not_expire` in
   [`Elastic/Status.lean`](Elastic/Status.lean)). `snapshot_min_obs_ts` tells their age.
8. **The admin can set any price at once** by pointing an asset at a feed of their own, letting a
   sync trip and confirming it, all in the same second (`admin_can_set_any_price_at_once`). That
   changes displayed balances and everything V2 pays, but moves no basket asset.
9. New bounds do not apply to the price already accepted (`live_price_can_be_out_of_bounds`), and
   the NAV after a confirmation is worked out anew, so it can differ from the one the admin named
   (`confirmed_nav_can_differ`).

## How far to trust this

The proofs are about transcriptions of the Rust, not about the compiled contracts. For V1 that is
[`Elastic/Model.lean`](Elastic/Model.lean) and the first half of
[`Elastic/Status.lean`](Elastic/Status.lean). For V2 it is
[`Elastic/Tranche/Model.lean`](Elastic/Tranche/Model.lean), and for overflow
[`Elastic/Tranche/Checked.lean`](Elastic/Tranche/Checked.lean), which writes the same calls out with
every checked step. How the two meet is in the first section of
[`Elastic/System.lean`](Elastic/System.lean). Those are the files to review. Evidence that they
match:

- V1: 480 random calls to the real contracts, replayed step by step: pools, shares, balances,
  claims, wallets and NAV all agree. Four of the twelve runs flood one asset to near
  `i128::MAX`.
- V1: 600 random `sync_rebase` calls, including trips, stale feeds, confirmations and NAVs on both
  sides of `i128::MAX`, replayed the same way.
- V2: 560 recorded steps, 131 of them changes of eUSD's price or status and 162 refused calls,
  replayed the same way. Most runs open with calls chosen to reach a crash, a shortfall or thin
  collateral, and go on with random ones. The model must refuse the same calls for the same reason,
  except the 3 deposits that overflow. The checked version must refuse those too, and agree with
  every other step. Nine of the fourteen runs use the
  real eUSD, weUSD and xBASKET contracts. The other five use a stand-in for eUSD and weUSD, to reach
  extreme values, worthless collateral and gains that are paid only in part.
- The unit tests of `math.rs` and the published numbers of the Testnet deployment.

V1's status and admin calls have been compared by reading, and by running nine of the contract's own
tests on the model ([`Elastic/Status/Conformance.lean`](Elastic/Status/Conformance.lean)). No
recording covers them.

How V1 and V2 are joined in `System.lean` has only been compared by reading. So has the place of
each overflow check in `Checked.lean`, beyond the 3 recorded overflows.

Assumed rather than proved:

- For V2's overflow theorems: eUSD's total of shares fits in an `i128`, and so does five times its
  NAV. The contract stores the total and the NAV as `i128`s, but only the NAV itself is proved to
  fit.
- Only the tranche vault's own code acts for its account, and only it mints and burns xBASKET.
- Basket tokens move exactly the amount asked. (`mint_shares` rejects any that do not.)
- The weUSD contract signs for its shares only inside `unwrap`.
- "At accepted prices" is only as good as the oracle. Between a donation, split or clawback and
  the next mint, redemption or sync, displayed balances are out of date. That includes
  `valuation_status`: a vault whose NAV has stopped fitting in an `i128` reports it from the next
  redemption or sync on.

Not covered: which samples a median feed uses (recorded feeds use `lastprice`), authorization,
storage expiry, resource limits, a token contract that misbehaves when called, and the Pyth adapter.

Not covered for V2:

- Any promise across a change of price, beyond sUSD's claim, who loses first and the paying of
  gains: see 1, 3 and 4 above.
- That anyone trades or calls `sync_epoch` before a gain is lost.
- How long xBASKET can be locked in.
- What sUSD fetches in a market. It redeems for weUSD at the last price eUSD accepted.
- Overflow in `initialize`, the views and the `quote_*` previews.
- The views `cr_bps`, `junior_leverage_bps`, `mint_senior_allowed` and `redeem_junior_allowed`. The
  contract's own tests check them.
- Allowances, signatures, minimum-output limits, storage expiry and resource limits.

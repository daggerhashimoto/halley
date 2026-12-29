# Proofs

Lean 4 proofs about the contracts' accounting: eUSD and weUSD (V1), and the pool that splits weUSD
into sUSD and xBASKET (V2).

```sh
./check.sh             # checks everything, about a minute
recorder/record.sh     # optional: records the Rust contracts again (needs cargo)
```

Needs Lean on the `PATH`; [elan](https://lean-lang.org/install/) fetches the right version.

The proofs are about models written by hand from the Rust, not about the compiled contracts. See
[how the models are checked](#how-the-models-are-checked). A stroop is $0.0000001.

## What is proved

**eUSD and weUSD.** These hold for any sequence of calls, at any prices. The first two, and the
paying of claims, leave out an issuer clawing back its own token.

| Claim | Theorem |
| --- | --- |
| Nobody can trade value out of the vault, whoever controls the oracle. | `no_coalition_profits` |
| The assets behind each share never shrink. | `backing_never_falls` |
| Redemption is always open. It does not depend on prices, pauses, or every transfer succeeding. | `redemption_is_always_open` |
| $1 displayed redeems for $1 of assets at accepted prices, up to rounding. | `redemption_pays_par` |
| Balances never add up to more than the vault is worth. | `balances_sum_to_nav` |
| weUSD can always be unwrapped, and claims can always be paid. | `unwrap_never_blocked`, `claim_is_payable` |
| Prices only change through a sync that passes the limits, or a held price that is confirmed. | `prices_change_two_ways` |
| Every accepted price came from launch or from the asset's feed. | `every_price_was_read` |
| The admin's oracle calls move nobody's assets. | `admin_moves_no_assets` |

**sUSD and xBASKET.**

| Claim | Theorem |
| --- | --- |
| xBASKET takes losses first. A shortfall beyond that is shared equally by all sUSD. | `losses_hit_xbasket_first`, `shortfall_is_shared_equally` |
| sUSD can always be redeemed for what is left, unless that rounds to nothing. | `exit_is_always_open` |
| What an sUSD share is owed never falls, apart from a stroop per redemption shared by all holders. | `claim_never_falls` |
| Nobody can trade value out of the pool while the price stays the same, up to rounding.¹ | `no_coalition_profits` |
| After any trade while eUSD is `Live`, sUSD has been paid its gains, except perhaps for the last stroop of weUSD's price.¹ | `no_gain_is_held_back` |
| Payouts, new sUSD and xBASKET redemptions leave at least 115% coverage. | `payout_leaves_115_percent`, `senior_mint_leaves_115_percent`, `junior_exit_leaves_115_percent` |
| An overflow can only refuse a call, never change what it does. Only a deposit can overflow.² | `an_overflow_only_refuses`, `only_deposits_can_overflow` |

**Both together.** Everything above still holds when the pool runs on top of eUSD
(`run_is_a_vault_run`, `run_is_a_pool_run`), and every weUSD is backed by an eUSD share
(`weusd_is_backed`).

¹ For ordinary weUSD prices: at least two stroops at launch and below about $25 with a $100 sUSD seed.
² While the stored numbers fit in an `i128` and all eUSD is worth less than $3 × 10^30.

## Known limits

Each has a worked example in [`Limits.lean`](Elastic/Limits.lean) for eUSD or
[`Tranche/Limits.lean`](Elastic/Tranche/Limits.lean) for the pool.

**eUSD**

- Prices update when somebody syncs. `Live` describes the last sync, not the age of the prices.
- The admin chooses the price feeds and can confirm a held price right away.
- The price limits apply to each sync, so several syncs in a row can move prices further.
- The limits look at prices, not amounts. After a token split, that asset is valued too high until its feed catches up.
- An issuer that sends the vault an extreme amount of its token pauses price updates and minting. Redemption stays open.
- If an issuer takes back tokens set aside for claims, claims are paid first come, first served.

**sUSD and xBASKET**

- From 115% coverage, xBASKET absorbs a fall of about 13%. A larger one reaches sUSD.
- xBASKET redemptions wait while coverage is at or below 115%, or while eUSD is not `Live`. New sUSD deposits can bring coverage down to that level.
- sUSD earns a gain once somebody trades or syncs. A gain that reverses before then is not paid, and sUSD redeemed while eUSD is not `Live` leaves its unpaid gain behind.
- Someone who knows the next price before eUSD accepts it can trade on it, at the expense of xBASKET holders.
- After repeated near-total losses of xBASKET, a large xBASKET deposit can be refused because its supply no longer fits. Everything else keeps working.
- Rounding, split payouts and extreme weUSD prices can each cost a little.

## How the models are checked

These are the files to compare with the Rust: [`Model.lean`](Elastic/Model.lean), the first half of
[`Status.lean`](Elastic/Status.lean), [`Tranche/Model.lean`](Elastic/Tranche/Model.lean),
[`Tranche/Checked.lean`](Elastic/Tranche/Checked.lean) and the first section of
[`System.lean`](Elastic/System.lean).

- **Checked by replaying the real contracts:** 480 eUSD calls, 600 price syncs and 560 pool steps, all matching.
- **Checked with nine of the contract's own tests:** eUSD's status and admin calls.
- **Checked only by reading:** how the two systems are joined, and where overflow is checked, apart from the 3 overflows in the recordings.

Assumed:

- Basket tokens move exactly the amount asked.
- The weUSD contract and the pool act only through their own code.
- For the overflow proofs, the size limits in note ².

Not covered: signatures and allowances, minimum outputs, storage expiry, resource limits, the choice
of oracle samples, the Pyth adapter, and overflow in the pool's `initialize`, views and previews.

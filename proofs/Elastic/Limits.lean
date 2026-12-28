import Elastic.Model
/-!
# What is *not* true

Machine-checked counterexamples. Each marks the edge of a theorem elsewhere, or a
property one might assume from the README that the contract does not provide.
-/
namespace Elastic.Limits

/-- One asset, three accounts, wrapper at account 2. -/
def cfg (scale seed : Nat) : Config :=
  { assets := 1, users := 3, wrapper := 2, scale := fun _ => scale, seed := seed }

def start (custody price seed nav : Nat) : State :=
  { custody := fun _ => custody, reserved := fun _ => 0, price := fun _ => price,
    total := seed, nav := nav, shares := fun _ => 0, claims := fun _ _ => 0,
    weusd := fun _ => 0, supply := 0, wallet := fun _ _ => 1000000 }

/-- A stranger's mint can lower a displayed balance by a stroop, because NAV is a sum of
rounded-down values: 4 units at $0.5 show as 2; a fifth unit still shows as 2, now over 5
shares. `display_holds_steady` bounds the total effect. -/
theorem others_mint_can_cost_a_stroop :
    (start 4 1 4 2).shown 2 = 1 ∧
    (step (cfg 2 4) (start 4 1 4 2) (.mint 0 1)).map (·.shown 2) = some 0 := by decide

/-- **An oversized pool freezes valuation.** AAPL trades at $200 with 7 decimals. If its issuer
sends the vault close to the largest `i128` amount, the pool's value does not fit in an `i128`.
Until it is clawed back or redeemed, every `sync_rebase` trips (`overflowing_sync_trips`) and
`mint_shares` fails. Redemption stays open (`redemption_is_always_open`) and balances hold
(`overflow_freezes_display`). -/
theorem oversized_pool_freezes_valuation :
    checkedFloor (i128Limit - 1) 2000000000 (10 ^ 7) = none := by decide

/-- **The breaker watches prices, not quantities.** After a 10-for-1 split whose feed still
shows the old price, the sync is calm and the asset's displayed value is ten times too high. -/
theorem split_with_lagging_feed_is_calm :
    let c := cfg (10 ^ 7) 1
    let snap : Snapshot := ⟨fun _ => 2000000000, fun _ => 0⟩
    let l : Elastic.Limits := ⟨fun _ => 1000, fun _ => 1, fun _ => 10 ^ 12⟩
    Calm c l (fun _ => 10 * 1000000) snap snap ∧
    navOf c (fun _ => 1000000) snap.price = 200000000 ∧
    navOf c (fun _ => 10 * 1000000) snap.price = 2000000000 := by
  refine ⟨⟨fun _ _ => ?_, by decide, by decide⟩, by decide, by decide⟩
  show ¬ Deviates 2000000000 2000000000 1000
  decide

/-- **Per-sync limits do not cap the total.** Eight syncs of +10% each pass a 10% limit and
more than double the price. Nothing in `sync` requires time to pass between them. -/
theorem eight_calm_syncs_double_a_price :
    let price := fun j => 200000000 * 11 ^ j / 10 ^ j
    (∀ j, j < 8 → ¬ Deviates (price j) (price (j + 1)) 1000) ∧ 2 * price 0 < price 8 := by
  decide

/-- **A clawback can outrun the reserve.** Two users are owed 50 each, the issuer claws back
50 of the 100 reserved, and whoever claims first is paid in full while the other cannot be. -/
theorem clawback_makes_claims_a_race :
    let s : State := { start 100 1 1 0 with
      reserved := fun _ => 100, claims := fun u _ => if u < 2 then 50 else 0 }
    let c := cfg 1 1
    ((run c s [.clawback 0 50, .claim 0 0 0]).isSome = true) ∧
    ((run c s [.clawback 0 50, .claim 0 0 0, .claim 1 0 1]).isSome = false) := by decide

/-- **Two samples are not a median.** A single low print among two usable samples is
returned as is; only the breaker stands behind it. -/
theorem two_samples_pass_a_low_spike : median2 1000 1 = 1 := by decide

end Elastic.Limits

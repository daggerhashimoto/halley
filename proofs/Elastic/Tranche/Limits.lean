import Elastic.Tranche.Coalition
import Elastic.Tranche.Coverage
import Elastic.Tranche.Exit
/-!
# What is *not* true of V2

Machine-checked counterexamples. Each is a run from a state `initialize` can leave behind, and
marks the edge of a theorem elsewhere or a property one might assume that V2 does not have. The
last section checks that the theorems' conditions can be met.
-/
namespace Elastic.Tranche.Limits

/-! ## Setting -/

/-- One whole token: $1 of weUSD, sUSD or xBASKET at launch. -/
abbrev one : Nat := weusdUnit
/-- $1 in stroops. -/
abbrev usd : Nat := 10000000

abbrev alice : Nat := 0
abbrev bob : Nat := 1
abbrev eve : Nat := 2

/-- What `initialize` leaves behind when eUSD's NAV and share count are `n` and `t`. -/
def opened (n t senior junior : Nat) : State :=
  let total := mulDivFloor (senior + junior) n t
  let nav := mulDivFloor total senior (senior + junior)
  { weusd := senior + junior, eusdNav := n, eusdShares := t, live := true
    nav := nav, shares := nav * sharesPerStroop, mark := mulDivFloor weusdUnit n t
    susd := fun _ => 0, supply := (total - nav) * sharesPerStroop, xbasket := fun _ => 0
    wallet := fun _ => 0 }

/-- Three users, and the seeds of `s` locked. -/
def seeds (s : State) : Config := { users := 3, lockedSenior := s.shares, lockedJunior := s.supply }

theorem opened_initial {n t senior junior : Nat} (hs : 0 < senior) (hj : 0 < junior) (ht : 0 < t)
    (hseed : minSeedUsd ≤ (opened n t senior junior).nav)
    (hcovered : (opened n t senior junior).nav * minCrBps
      ≤ (opened n t senior junior).total * bpsDenominator)
    (hmark : (opened n t senior junior).rate ≠ 0) :
    Initial (seeds (opened n t senior junior)) (opened n t senior junior) where
  seeded := ⟨0, senior, junior, hs, hj, (Nat.zero_add _).symm, rfl⟩
  priced := ht
  live := rfl
  seed_size := hseed
  covered := hcovered
  mark := rfl
  mark_pos := hmark
  shares := rfl
  supply := rfl
  lockedSenior := rfl
  lockedJunior := rfl
  susd := rfl
  xbasket := rfl

/-- $100 of sUSD and $50 of xBASKET, with one weUSD at $1. -/
def launch : State := opened (10 ^ 11) (10 ^ 17) (100 * one) (50 * one)
def cfg : Config := seeds launch

theorem launch_initial : Initial cfg launch :=
  opened_initial (by decide) (by decide) (by decide) (by decide) (by decide) (by decide)

/-- eUSD accepts a price at which one weUSD is worth `rate` stroops. -/
def priceIs (rate : Nat) : Op := .reprice (rate * 10 ^ 4) (10 ^ 17) true
/-- eUSD's breaker trips: one weUSD is still worth `rate`, but the valuation is not `Live`. -/
def breakerTripsAt (rate : Nat) : Op := .reprice (rate * 10 ^ 4) (10 ^ 17) false
/-- eUSD accepts new prices while one of its feeds is stale: one weUSD is worth `rate`, but the
valuation is `Partial`, not `Live`. -/
def partlyPricedAt (rate : Nat) : Op := .reprice (rate * 10 ^ 4) (10 ^ 17) false

/-- A newcomer puts `weusd` into sUSD, or into xBASKET. -/
def buysSusd (user weusd : Nat) : List Op := [.wrap user weusd, .mintSenior user weusd]
def buysXbasket (user weusd : Nat) : List Op := [.wrap user weusd, .mintJunior user weusd]

/-- Bob buys $20 of xBASKET, and Alice as much sUSD as the vault then accepts, $100. That leaves
$200 of sUSD and $70 of xBASKET: collateral of exactly 135%. -/
def downToTheLimit : List Op := buysXbasket bob (20 * one) ++ buysSusd alice (100 * one)

theorem run_succeeds {c : Config} {s : State} {ops : List Op} (h : (run c s ops).isSome = true) :
    run c s ops = some ((run c s ops).get h) := (Option.some_get h).symm

theorem step_succeeds {c : Config} {s : State} {op : Op} (h : (step c s op).isSome = true) :
    step c s op = some ((step c s op).get h) := (Option.some_get h).symm

/-- What a user's weUSD and xBASKET are worth, in stroops. sUSD is `State.shown`. -/
def weusdOf (u : Nat) (s : State) : Nat := s.usd (s.wallet u)
def xbasketOf (u : Nat) (s : State) : Nat := mulDivFloor s.juniorNav (s.xbasket u) s.supply
def susdOf (u : Nat) (s : State) : Nat := s.shown (s.susd u)

/-! ## Counterexamples -/

/-- **sUSD can lose money.** At half the price $200 of sUSD has $135 behind it, and Alice's $100,
half of the sUSD, is paid $67.50. -/
theorem susd_can_lose_money :
    let crash := downToTheLimit ++ [priceIs 5000000]
    (run cfg launch crash).map (fun s => (s.nav, s.total)) = some (200 * usd, 135 * usd) ∧
    (run cfg launch (crash ++ [.redeemSenior alice (100 * one) alice])).map (weusdOf alice)
      = some 675000000 := by
  decide +kernel

/-- **sUSD that leaves while eUSD is not `Live` forfeits its part of an unpaid gain.** Alice holds
half of $200 of sUSD when a 3% rise earns it $3.60, but the valuation is `Partial`, so nothing can
be paid. She redeems for $100 and the unpaid gain falls to $1.80, which the others get once eUSD is
`Live`. Had it been `Live` when she left, she would have had $101.80. (Both are a stroop short.) -/
theorem susd_leaving_while_eusd_is_not_live_forfeits_an_unpaid_gain :
    let leaves : Op := .redeemSenior alice (100 * one) alice
    let outcome := fun ops => (run cfg launch (downToTheLimit ++ ops)).map
      fun s => (weusdOf alice s, s.nav, s.owed)
    outcome [partlyPricedAt 10300000] = some (0, 200 * usd, 36000000) ∧
    outcome [partlyPricedAt 10300000, leaves] = some (100 * usd - 1, 100 * usd, 18000000) ∧
    outcome [partlyPricedAt 10300000, leaves, priceIs 10300000, .syncEpoch]
      = some (100 * usd - 1, 100 * usd + 18000000, 0) ∧
    outcome [priceIs 10300000, leaves]
      = some (100 * usd + 18000000 - 1, 100 * usd + 18000000, 0) := by
  decide +kernel

/-- **A known rise can be bought.** While eUSD still shows $1, Eve puts $100 into xBASKET. eUSD
then accepts a 4% rise and she leaves with $104.80 (less a stroop), where keeping her weUSD would
have made it $104. Bob's $50 of xBASKET becomes $52.40; without Eve it would be $52.80. -/
theorem a_known_rise_can_be_bought :
    (run cfg launch (buysXbasket bob (50 * one) ++ buysXbasket eve (100 * one) ++
        [priceIs 10400000, .redeemJunior eve (100 * one) eve])).map
      (fun s => (weusdOf eve s, xbasketOf bob s)) = some (1047999999, 524000000) ∧
    (run cfg launch (buysXbasket bob (50 * one) ++ [.wrap eve (100 * one)] ++
        [priceIs 10400000, .syncEpoch])).map
      (fun s => (weusdOf eve s, xbasketOf bob s)) = some (1040000000, 528000000) := by
  decide +kernel

/-- **A known fall can be avoided in sUSD.** While eUSD still shows $1, Eve puts $50 into sUSD. eUSD
then accepts a 4% fall and she leaves with 52.083 weUSD, worth $50 (less a stroop), where keeping
her 50 weUSD would have left $48. Bob's $50 of xBASKET becomes $45; without Eve it would be $46. -/
theorem susd_can_be_bought_before_a_known_fall :
    let outcome := fun ops => (run cfg launch (buysXbasket bob (50 * one) ++ ops)).map
      fun s => (s.wallet eve, weusdOf eve s, xbasketOf bob s)
    outcome (buysSusd eve (50 * one) ++ [priceIs 9600000, .redeemSenior eve (50 * one) eve])
      = some (520833333333333, 50 * usd - 1, 45 * usd) ∧
    outcome [.wrap eve (50 * one), priceIs 9600000, .syncEpoch]
      = some (50 * one, 48 * usd, 46 * usd) := by
  decide +kernel

/-- Alice has $50 of sUSD and Bob $50 of xBASKET when the breaker trips at $1. Alice leaves before
or after eUSD accepts the new price. -/
def leavesBefore (rate : Nat) : List Op :=
  buysXbasket bob (50 * one) ++ buysSusd alice (50 * one) ++
    [breakerTripsAt 10000000, .redeemSenior alice (50 * one) alice, priceIs rate, .syncEpoch]
def leavesAfter (rate : Nat) : List Op :=
  buysXbasket bob (50 * one) ++ buysSusd alice (50 * one) ++
    [breakerTripsAt 10000000, priceIs rate, .redeemSenior alice (50 * one) alice, .syncEpoch]

/-- **sUSD can leave with a price move that is still pending.** If the price then rises 10%, Alice
has $55 instead of $53, and Bob, who owns half of the xBASKET, $57 instead of $58. If it falls 10%
she has $45 instead of $50, and he $40 instead of $37.50. (Leaving after is a stroop short.) -/
theorem susd_leaving_a_tripped_breaker_takes_the_move :
    let outcome := fun ops => (run cfg launch ops).map fun s => (weusdOf alice s, xbasketOf bob s)
    outcome (leavesBefore 11000000) = some (55 * usd, 57 * usd) ∧
    outcome (leavesAfter 11000000) = some (53 * usd - 1, 58 * usd) ∧
    outcome (leavesBefore 9000000) = some (45 * usd, 40 * usd) ∧
    outcome (leavesAfter 9000000) = some (50 * usd - 1, 375000000) := by
  decide +kernel

/-- **A gain nobody collects is lost if the price falls back.** On $200 of sUSD a 3% rise earns
$3.60. If nobody trades or calls `sync_epoch` before the price is back at $1, sUSD's claim is still
$200. One `sync_epoch` in between, which anyone can call, and it stays at $203.60. -/
theorem a_gain_nobody_collects_is_lost_in_a_fall :
    let books := fun ops => (run cfg launch (downToTheLimit ++ ops)).map fun s => (s.nav, s.owed)
    books [priceIs 10300000] = some (200 * usd, 36000000) ∧
    books [priceIs 10300000, priceIs 10000000, .syncEpoch] = some (200 * usd, 0) ∧
    books [priceIs 10300000, .syncEpoch, priceIs 10000000, .syncEpoch]
      = some (200 * usd + 36000000, 0) := by
  decide +kernel

/-- **The last step of the price can stay unpaid.** The vault reads the price of one weUSD in whole
stroops. At $1.00000009, which it reads as $1, sUSD is minted down to the limit. A rise of a tenth
of a stroop, to $1.0000001, is then a whole step: it earns $200 of sUSD $0.000012. The collateral
has room for only $0.000011, so an epoch pays nothing. The next step pays for both. -/
theorem one_price_step_can_stay_unpaid :
    let books := fun ops =>
      (run cfg launch (.reprice (10 ^ 11 + 9000) (10 ^ 17) true :: downToTheLimit ++ ops)).map
        fun s => (s.nav, s.mark, s.rate, s.owed)
    books [] = some (200 * usd + 90, usd, usd, 0) ∧
    books [priceIs (usd + 1), .syncEpoch] = some (200 * usd + 90, usd, usd + 1, 120) ∧
    books [priceIs (usd + 1), .syncEpoch, priceIs (usd + 2), .syncEpoch]
      = some (200 * usd + 90 + 240, usd + 2, usd + 2, 0) := by
  decide +kernel

/-- **Splitting a payout costs sUSD a little.** On $100 of sUSD a rise from $1 to $1.10 earns $6.
If anyone calls `sync_epoch` when the price passes $1.05, sUSD gets $3 and then $2.9428571:
5.7 cents less. `mark_never_outruns_payment` bounds the loss for any number of parts. -/
theorem splitting_a_payout_costs_susd :
    (run cfg launch [priceIs 11000000, .syncEpoch]).map (·.nav) = some (106 * usd) ∧
    (run cfg launch [priceIs 10500000, .syncEpoch, priceIs 11000000, .syncEpoch]).map (·.nav)
      = some 1059428571 := by
  decide +kernel

/-- Below 135%, `redeem_junior` refuses every amount. -/
theorem redeemJunior_refused {c : Config} {s : State} (hm : 0 < s.mark)
    (hlow : s.total * bpsDenominator < s.nav * minCrBps) (u k to : Nat) :
    step c s (.redeemJunior u k to) = none := by
  have hset : s.settle 0 = s := by
    rcases settle_spec hm 0 with h | ⟨hnav, _, _, _, hroom⟩
    · exact h
    · rw [usd_zero, Nat.add_zero] at hroom
      simp only [minCrBps, bpsDenominator] at *; omega
  simp only [step, State.redeemJunior, hset]
  refine ite_eq_right fun h => ?_
  obtain ⟨_, _, _, _, _, _, _, _, hcr⟩ := h
  have hle : s.usd (s.weusd - s.weusdFor (mulDivFloor (s.total - (s.nav + s.owed)) k s.supply))
      ≤ s.total := floor_mono _ (Nat.sub_le _ _) (Nat.le_refl _)
  have := Nat.mul_le_mul_right bpsDenominator hle
  have := Nat.mul_le_mul_right minCrBps (Nat.le_add_right s.nav s.owed)
  omega

/-- At exactly 135% too, if the collateral is worth a whole number of stroops. (A fraction of one
can be just enough for a payment of a stroop.) -/
theorem redeemJunior_refused_at_the_limit {c : Config} {s : State} (hm : 0 < s.mark)
    (hcr : s.total * bpsDenominator = s.nav * minCrBps)
    (hwhole : s.total * s.eusdShares = s.weusd * s.eusdNav) (htotal : 0 < s.total)
    (u k to : Nat) : step c s (.redeemJunior u k to) = none := by
  have hset : s.settle 0 = s := by
    rcases settle_spec hm 0 with h | ⟨hnav, _, _, _, hroom⟩
    · exact h
    · rw [usd_zero, Nat.add_zero] at hroom
      simp only [minCrBps, bpsDenominator] at *; omega
  simp only [step, State.redeemJunior, hset]
  refine ite_eq_right fun h => ?_
  obtain ⟨_, _, _, _, _, _, _, hout, hratio⟩ := h
  generalize s.weusdFor _ = out at hout hratio
  have hle := Nat.mul_le_mul_right minCrBps (Nat.le_add_right s.nav s.owed)
  have hge : s.total ≤ s.usd (s.weusd - out) := by
    simp only [minCrBps, bpsDenominator] at *; omega
  have hback : s.usd (s.weusd - out) * s.eusdShares ≤ (s.weusd - out) * s.eusdNav :=
    floor_mul_le _ _ _
  have hS : 0 < s.eusdShares := Nat.pos_of_ne_zero fun h0 => by
    simp [State.total, State.usd, mulDivFloor, h0] at htotal
  have hWN : 0 < s.weusd * s.eusdNav := hwhole ▸ Nat.mul_pos htotal hS
  have hlt : (s.weusd - out) * s.eusdNav < s.weusd * s.eusdNav :=
    Nat.mul_lt_mul_of_pos_right (Nat.sub_lt (Nat.pos_of_mul_pos_right hWN) (by omega))
      (Nat.pos_of_mul_pos_left hWN)
  have := Nat.mul_le_mul_right s.eusdShares hge
  omega

/-- **xBASKET cannot leave while eUSD is not `Live`**, at any collateral ratio. -/
theorem xbasket_cannot_leave_while_eusd_is_not_live {c : Config} {s : State} (h : s.live = false)
    (u k to : Nat) : step c s (.redeemJunior u k to) = none := by
  simp [step, State.redeemJunior, h]

/-- **xBASKET can be unable to leave.** Alice mints sUSD down to the limit, and `redeem_junior` then
refuses every amount, for everyone, though the price has not moved. After a fall of 1%, which leaves
collateral of 133.65%, Bob's $20 of xBASKET is still worth $19.2285714 and still cannot leave. sUSD
can. -/
theorem xbasket_can_be_locked_in :
    ∃ s₀ s, run cfg launch downToTheLimit = some s₀ ∧
      (∀ u k to, step cfg s₀ (.redeemJunior u k to) = none) ∧
      step cfg s₀ (priceIs 9900000) = some s ∧
      s.nav = 200 * usd ∧ s.total = 2673000000 ∧ xbasketOf bob s = 192285714 ∧
      (∀ u k to, step cfg s (.redeemJunior u k to) = none) ∧
      (step cfg s (.redeemSenior alice (100 * one) alice)).isSome = true :=
  ⟨_, _, rfl, redeemJunior_refused_at_the_limit (by decide +kernel) (by decide +kernel)
      (by decide +kernel) (by decide +kernel), rfl, by decide +kernel, by decide +kernel,
    by decide +kernel, redeemJunior_refused (by decide +kernel) (by decide +kernel),
    by decide +kernel⟩

/-- **New sUSD can lock xBASKET in again after a rise.** From the limit the price rises by 28%, sUSD is
paid, and Bob could redeem $1 of xBASKET. Then Eve mints $86.40 of sUSD, which takes the collateral
back to 135%, and nobody can redeem any. -/
theorem xbasket_can_be_locked_in_again_after_a_rise :
    ∃ s s', run cfg launch (downToTheLimit ++ [priceIs 12800000, .syncEpoch]) = some s ∧
      (step cfg s (.redeemJunior bob one bob)).isSome = true ∧
      run cfg s (buysSusd eve (67 * one + one / 2)) = some s' ∧
      s'.nav = 320 * usd ∧ s'.total = 432 * usd ∧
      ∀ u k to, step cfg s' (.redeemJunior u k to) = none :=
  ⟨_, _, rfl, by decide +kernel, rfl, by decide +kernel, by decide +kernel,
    redeemJunior_refused_at_the_limit (by decide +kernel) (by decide +kernel) (by decide +kernel)
      (by decide +kernel)⟩

/-- **An sUSD exit can cost the others a stroop.** Alice redeems 1,999,999 raw shares, worth just
under two stroops. She is paid one, but sUSD's claim falls by two, so the claim of each remaining
share falls a little, and Bob's displayed $20 becomes $19.9999999. -/
theorem an_exit_can_cost_the_others_a_stroop :
    let before := buysSusd alice (40 * one) ++ [.transferSenior alice bob (20 * one)]
    let after := before ++ [.redeemSenior alice 1999999 alice]
    (run cfg launch before).map (fun s => (s.nav, susdOf bob s)) = some (140 * usd, 20 * usd) ∧
    (run cfg launch after).map (fun s => (s.nav, susdOf bob s, weusdOf alice s))
      = some (140 * usd - 2, 20 * usd - 1, 1) ∧
    (run cfg launch before).bind (fun s => (run cfg launch after).map fun s' =>
      decide (s'.claim < s.claim)) = some true := by
  decide +kernel

/-- $50 of sUSD and $200,000 of xBASKET, with one weUSD at $100. -/
def dear : State := opened (10 ^ 13) (10 ^ 17) (one / 2) (2000 * one)

theorem dear_initial : Initial (seeds dear) dear :=
  opened_initial (by decide) (by decide) (by decide) (by decide) (by decide) (by decide)

/-- **`no_coalition_profits` needs its condition on the price.** One weUSD rises from $100 by one
stroop, which earns $50 of sUSD 0.3 stroops: nothing. After Eve deposits $100,000 it earns 600, and
she leaves with 599 of them ($0.0000599), not the 2 allowed. All other premises hold. -/
theorem a_gain_too_small_to_show_can_be_taken :
    let c := seeds dear
    let A := fun u => u == eve
    let ops : List Op := [.mintSenior eve (1000 * one), .syncEpoch,
      .redeemSenior eve (1000000001 * 10 ^ 9) eve]
    ∃ s s', run c dear [.wrap eve (1000 * one), priceIs (100 * usd + 1)] = some s ∧
      run c s ops = some s' ∧
      c.Valid ∧ Inv c s ∧ (∀ op, op ∈ ops → op.isInternal = true ∧ op.signedBy A) ∧
      ¬ OrdinaryPrice c s (redemptions ops) ∧
      among c A s.susd = 0 ∧ among c A s.xbasket = 0 ∧ s.owed = 0 ∧ s'.susd eve = 0 ∧
      holdings c A s + among c A s.susd * s.owedExact / s.shares + redemptions ops + 1
        < holdings c A s' ∧
      holdings c A s + 599 ≤ holdings c A s' ∧ holdings c A s' < holdings c A s + 600 := by
  refine ⟨_, _, run_succeeds (by decide +kernel), run_succeeds (by decide +kernel),
    dear_initial.inv.1, run_inv dear_initial.inv.2 (run_succeeds (by decide +kernel)), ?_, ?_, ?_⟩
  · simp [Op.isInternal, Op.signedBy, Op.actor]
  · unfold OrdinaryPrice; decide +kernel
  · decide +kernel

/-- $99.95 of sUSD and $34.9825 of xBASKET, with one weUSD worth 1.999 stroops. -/
def worthless : State := opened (1999 * 10 ^ 8) (10 ^ 24) (5 * 10 ^ 21) (175 * 10 ^ 19)

theorem worthless_initial : Initial (seeds worthless) worthless :=
  opened_initial (by decide) (by decide) (by decide) (by decide) (by decide) (by decide)

/-- **An xBASKET deposit can be too large**, if one weUSD is worth only $0.0000002. sUSD's unpaid
gain is $59.97 and all xBASKET is worth $35.05. A $50 deposit releases nothing and is accepted; $100
would first release the gain, which leaves xBASKET worth nothing, so it is refused. -/
theorem an_xbasket_deposit_can_be_too_large :
    let rise : List Op := [.wrap eve (5 * 10 ^ 21), .reprice (2 * 10 ^ 11) (10 ^ 24) true]
    let deposit := fun x => run (seeds worthless) worthless (rise ++ [.mintJunior eve x])
    (run (seeds worthless) worthless rise).map (fun s => (s.owed, s.juniorNav,
        (s.settle (25 * 10 ^ 20)).juniorNav, (s.settle (5 * 10 ^ 21)).juniorNav))
      = some (599700000, 350500000, 350500000, 0) ∧
    (deposit (25 * 10 ^ 20)).isSome = true ∧ (deposit (5 * 10 ^ 21)).isSome = false := by
  decide +kernel

/-- **More than a step can stay unpaid if one weUSD is worth a single stroop.** It rises by half,
from 1.999 stroops to 3. The vault reads that as 1 and 3, so it owes sUSD $119.94 on a claim of
$99.95. The collateral has room for $50.05, which is not enough for one step, and an epoch pays
nothing. Of the two conditions on the price in `no_gain_is_held_back`, only the lower one fails. -/
theorem more_than_a_step_can_stay_unpaid_at_a_stroop :
    let c := seeds worthless
    let before : List Op := [.reprice (3 * 10 ^ 11) (10 ^ 24) true]
    ∃ s s', run c worthless before = some s ∧ step c s .syncEpoch = some s' ∧
      worthless.rate = 1 ∧ 3 * s.mark + redemptions before + 1000 ≤ worthless.nav ∧
      s'.rate = s'.mark + 2 ∧ s'.nav = 999500000 ∧ s'.owed = 1199400000 :=
  ⟨_, _, rfl, rfl, by decide +kernel⟩

/-- $50 of sUSD and $17.85 of xBASKET, with one weUSD a ten-thousandth of a stroop below $18.50. -/
def costly : State := opened (185 * 10 ^ 10 - 1) (10 ^ 17) 27027027027043 9648648648653

theorem costly_initial : Initial (seeds costly) costly :=
  opened_initial (by decide) (by decide) (by decide) (by decide) (by decide) (by decide)

/-- **More than a step can stay unpaid if one weUSD is worth more than a third of the sUSD seed**,
here $18.50 against $50. Alice's $1 of sUSD takes the collateral to 135%. The price falls to
$13.7037037, where the collateral is worth just sUSD's claim, and she redeems all but a stroop.
At $18.5000001 the vault is two steps above the last price it paid for. It owes sUSD three stroops,
has room for one, and an epoch pays nothing. Of the two conditions on the price in
`no_gain_is_held_back`, only the upper one fails. -/
theorem two_steps_can_stay_unpaid_above_a_third_of_the_seed :
    let c := seeds costly
    let before : List Op := buysSusd alice 540540540541 ++
      [.reprice 1370370370370 (10 ^ 17) true, .redeemSenior alice 9999999000000 alice,
        priceIs 185000001]
    ∃ s s', run c costly before = some s ∧ step c s .syncEpoch = some s' ∧
      2 ≤ costly.rate ∧ costly.nav < 3 * s.mark ∧
      s'.rate = s'.mark + 2 ∧ s'.nav = 50 * usd + 1 ∧ s'.owed = 3 :=
  ⟨_, _, rfl, rfl, by decide +kernel⟩

/-! ## The theorems are not vacuous

The premises below are those of the theorems named, on states reached from `launch`. -/

/-- `Initial`: $100 of sUSD and $50 of xBASKET, at $1. -/
example : Initial cfg launch ∧ launch.nav = 100 * usd ∧ launch.juniorNav = 50 * usd ∧
    launch.rate = usd := ⟨launch_initial, by decide +kernel⟩

/-- One run uses every kind of operation, and all of them succeed. -/
example :
    let ops : List Op := [.wrap alice (100 * one), .send alice bob (50 * one),
      .mintSenior alice (40 * one), .mintJunior bob (50 * one),
      .transferSenior alice eve (5 * one), .transferJunior bob eve (5 * one),
      .donate alice one, priceIs 10400000, .syncEpoch, .redeemSenior alice (10 * one) alice,
      .redeemJunior bob (10 * one) bob, .unwrap alice (5 * one)]
    (run cfg launch ops).isSome = true ∧
      (List.range 12).all (fun kind => ops.any (·.ctorIdx == kind)) = true := by
  decide +kernel

/-- At exactly 135%, the least a trade can leave, one `sync_epoch` pays for a 3% rise in full. -/
example :
    ∃ s s' s'', run cfg launch downToTheLimit = some s ∧
      s.nav * minCrBps = s.total * bpsDenominator ∧
      step cfg s (priceIs 10300000) = some s' ∧ s'.owed = 36000000 ∧
      step cfg s' .syncEpoch = some s'' ∧ s''.nav = s.nav + 36000000 ∧ s''.mark = s''.rate :=
  ⟨_, _, _, rfl, by decide +kernel, rfl, by decide +kernel, rfl, by decide +kernel⟩

/-- `no_order_of_trades_cancels_a_payout`: $3.60 is unpaid on $200 of sUSD, with collateral of 139%.
Alice and Bob pass some of their tokens on, which pays nothing, so all of it is still unpaid when
the epoch comes. -/
example :
    ∃ s s' ops, s.mark < s.rate ∧ s.owed = 36000000 ∧ run cfg s ops = some s' ∧ s'.owed ≠ 0 ∧
      ∃ s'', step cfg s' .syncEpoch = some s'' ∧
        s.claim * (10 * s.rate / (6 * s.mark + 4 * s.rate))
          ≤ s''.claim + 2 * (ops.length + 1) * (s.rate / s.mark) / cfg.lockedSenior := by
  have h := run_inv (ops := downToTheLimit ++ [priceIs 10300000]) launch_initial.inv.2 rfl
  refine ⟨_, _, [.transferSenior alice bob (50 * one), .transferJunior bob eve (10 * one)],
    ?_, ?_, rfl, ?_, no_order_of_trades_cancels_a_payout launch_initial.inv.1 h ?_ ?_
      (by simp [Op.isInternal]) rfl ?_⟩ <;> decide +kernel

/-- `no_gain_is_held_back`: from exactly 135%, a 3% rise is paid in full by an sUSD redemption. -/
example :
    ∃ s s', run cfg launch (downToTheLimit ++ [priceIs 10300000]) = some s ∧ s.owed = 36000000 ∧
      step cfg s (.redeemSenior alice one alice) = some s' ∧ s'.mark = s'.rate ∧
      s'.rate ≤ s'.mark + 1 ∧ 10 * s'.mark * s'.owed ≤ 6 * s'.nav := by
  have hr := run_succeeds (c := cfg) (s := launch) (ops := downToTheLimit ++ [priceIs 10300000])
    (by decide +kernel)
  have hs := step_succeeds (c := cfg) (op := .redeemSenior alice one alice)
    (s := (run cfg launch (downToTheLimit ++ [priceIs 10300000])).get (by decide +kernel))
    (by decide +kernel)
  exact ⟨_, _, hr, by decide +kernel, hs, by decide +kernel,
    no_gain_is_held_back launch_initial hr (by decide +kernel) rfl hs (by decide +kernel)
      (by decide +kernel)⟩

/-- `no_order_of_trades_holds_back_a_payout`: before the epoch Bob sells the $1 of xBASKET that the
rise lets him sell, and Eve buys some. -/
example :
    let before := downToTheLimit ++ [.wrap eve (10 * one), priceIs 10300000]
    let ops : List Op := [.redeemJunior bob one bob, .mintJunior eve (10 * one)]
    ∃ s s', run cfg launch before = some s ∧ s.owed ≠ 0 ∧ run cfg s ops = some s' ∧
      ∃ s'', step cfg s' .syncEpoch = some s'' ∧ s.rate ≤ s''.mark + 1 ∧
        s.claim * (10 * s''.mark / (6 * s.mark + 4 * s''.mark))
          ≤ s''.claim + 2 * (ops.length + 1) * (s''.mark / s.mark) / cfg.lockedSenior := by
  intro before ops
  have hr := run_succeeds (c := cfg) (s := launch) (ops := before) (by decide +kernel)
  have hr' := run_succeeds (c := cfg) (s := (run cfg launch before).get (by decide +kernel))
    (ops := ops) (by decide +kernel)
  exact ⟨_, _, hr, by decide +kernel, hr',
    no_order_of_trades_holds_back_a_payout launch_initial hr (by decide +kernel)
      (by simp [ops, Op.isInternal]) hr' (by decide +kernel) (by decide +kernel)⟩

/-- `an_xbasket_round_trip_costs_only_rounding`: after the rise Eve puts $10.30 into xBASKET, takes
it straight out, and is two stroops short. -/
example :
    let before := downToTheLimit ++ [.wrap eve (10 * one), priceIs 10300000]
    ∃ s s₁ s₂, run cfg launch before = some s ∧ weusdOf eve s = 103000000 ∧
      step cfg s (.mintJunior eve (10 * one)) = some s₁ ∧
      step cfg s₁ (.redeemJunior eve (s₁.xbasket eve - s.xbasket eve) eve) = some s₂ ∧
      weusdOf eve s₂ = 103000000 - 2 ∧ s₁.rate ≤ s₁.mark + 1 ∧
      ((10 * one : Nat) : Rat) * s.weusdPrice
        ≤ ((s₂.wallet eve : Rat) - s₁.wallet eve) * s.weusdPrice
          + (s₁.xbasket eve - s.xbasket eve : Rat) * s₁.owed / s₁.supply
          + (s.settle (10 * one)).xbasketPrice + s.weusdPrice + 2 := by
  intro before
  have hr := run_succeeds (c := cfg) (s := launch) (ops := before) (by decide +kernel)
  generalize hs : (run cfg launch before).get _ = s at hr
  have hbuy := step_succeeds (c := cfg) (s := s) (op := .mintJunior eve (10 * one))
    (by rw [← hs]; decide +kernel)
  generalize hs₁ : (step cfg s (.mintJunior eve (10 * one))).get _ = s₁ at hbuy
  have hsell := step_succeeds (c := cfg) (s := s₁)
    (op := .redeemJunior eve (s₁.xbasket eve - s.xbasket eve) eve)
    (by rw [← hs₁]; subst hs; decide +kernel)
  have hout : (step cfg s₁ (.redeemJunior eve (s₁.xbasket eve - s.xbasket eve) eve)).map
      (weusdOf eve) = some (103000000 - 2) := by rw [← hs₁]; subst hs; decide +kernel
  rw [hsell] at hout
  exact ⟨s, s₁, _, hr, by rw [← hs]; decide +kernel, hbuy, hsell,
    Option.some.inj hout,
    an_xbasket_round_trip_costs_only_rounding launch_initial hr hbuy hsell (by decide +kernel)
      (by rw [← hs]; decide +kernel)⟩

/-- `no_coalition_profits`, with a gain unpaid: Alice holds $50 of sUSD when the price rises 4%.
She redeems some of it and buys xBASKET with the weUSD. `ordinary_price_from_launch` applies. -/
example :
    let A := fun u => u == alice
    ∃ s s' ops, run cfg s ops = some s' ∧ ops.length = 2 ∧ s.owed ≠ 0 ∧ among cfg A s.susd ≠ 0 ∧
      holdings cfg A s' + unpaid cfg A s'
        ≤ holdings cfg A s + unpaid cfg A s + redemptions ops + 1 := by
  let before := buysXbasket bob (50 * one) ++ buysSusd alice (50 * one) ++ [priceIs 10400000]
  have h := run_inv (ops := before) launch_initial.inv.2 rfl
  have hprice := ordinary_price_from_launch (before := before) (exits := 1) launch_initial rfl
    (by decide +kernel)
  refine ⟨_, _, [.redeemSenior alice (20 * one) alice, .mintJunior alice (10 * one)],
    rfl, rfl, ?_, ?_, no_coalition_profits launch_initial.inv.1 h hprice
      (by simp [Op.isInternal, Op.signedBy, Op.actor]) rfl⟩ <;> decide +kernel

/-- `exit_never_overflows`, with a gain unpaid. -/
example :
    ∃ (s : State) (k received : Nat),
      s.owed ≠ 0 ∧ 0 < k ∧ (s.tryRedeem k received).isSome = true := by
  have h := run_inv (ops := buysXbasket bob (50 * one) ++ buysSusd alice (50 * one) ++
    [priceIs 10400000]) launch_initial.inv.2 rfl
  have fits := exit_never_overflows (k := 50 * one) (received := 7 * one) launch_initial.inv.1 h
    (by decide +kernel) (by decide +kernel) (by decide +kernel) (by decide +kernel)
    (by decide +kernel) (by decide +kernel) (by decide +kernel) (by decide +kernel)
    (by decide +kernel) (by decide +kernel) (by decide +kernel)
  refine ⟨_, 50 * one, 7 * one, ?_, ?_, by rw [fits]; rfl⟩ <;> decide +kernel

end Elastic.Tranche.Limits

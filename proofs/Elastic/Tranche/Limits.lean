import Elastic.Tranche.Coalition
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

/-- A newcomer puts `weusd` into sUSD, or into xBASKET. -/
def buysSusd (user weusd : Nat) : List Op := [.wrap user weusd, .mintSenior user weusd]
def buysXbasket (user weusd : Nat) : List Op := [.wrap user weusd, .mintJunior user weusd]

theorem run_succeeds {c : Config} {s : State} {ops : List Op} (h : (run c s ops).isSome = true) :
    run c s ops = some ((run c s ops).get h) := (Option.some_get h).symm

/-- What a user's weUSD and xBASKET are worth, in stroops. sUSD is `State.shown`. -/
def weusdOf (u : Nat) (s : State) : Nat := s.usd (s.wallet u)
def xbasketOf (u : Nat) (s : State) : Nat := mulDivFloor s.juniorNav (s.xbasket u) s.supply
def susdOf (u : Nat) (s : State) : Nat := s.shown (s.susd u)

/-! ## Counterexamples -/

/-- **sUSD can lose money.** At half the price $150 of sUSD has $100 behind it, and Alice's $50, a
third of the sUSD, is paid $33.3333333. -/
theorem susd_can_lose_money :
    let crash := buysSusd alice (50 * one) ++ [priceIs 5000000]
    (run cfg launch crash).map (fun s => (s.nav, s.total)) = some (150 * usd, 100 * usd) ∧
    (run cfg launch (crash ++ [.redeemSenior alice (50 * one) alice])).map (weusdOf alice)
      = some 333333333 := by
  decide +kernel

/-- **sUSD that leaves forfeits its part of an unpaid gain.** Alice holds $65 of the $165 of sUSD
when a 3% rise leaves $2.97 unpaid at 134%. She redeems for $65 (less a stroop), and the unpaid
gain falls to $1.80: her $1.17 is gone. -/
theorem susd_leaving_forfeits_an_unpaid_gain :
    let rise := buysSusd alice (65 * one) ++ [priceIs 10300000, .syncEpoch]
    (run cfg launch rise).map (·.owed) = some 29700000 ∧
    (run cfg launch (rise ++ [.redeemSenior alice (65 * one) alice])).map
      (fun s => (weusdOf alice s, s.owed)) = some (65 * usd - 1, 18000000) := by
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

/-- **A fall in price cancels a gain that has not been paid.** On $165 of sUSD a 0.8% rise earns
$0.792, but the collateral is only 131% of sUSD, so an epoch pays nothing. When the price is back
at $1, the unpaid gain is gone, and sUSD's claim is the same $165 as before the rise. -/
theorem a_fall_cancels_an_unpaid_gain :
    let rise := buysSusd alice (65 * one) ++ [priceIs 10080000, .syncEpoch]
    (run cfg launch rise).map (fun s => (s.nav, s.owed)) = some (165 * usd, 7920000) ∧
    (run cfg launch (rise ++ [priceIs 10000000, .syncEpoch])).map (fun s => (s.nav, s.owed))
      = some (165 * usd, 0) := by
  decide +kernel

/-- **An xBASKET holder who leaves can hold up a payout, and a fall then cancels it.** With $165 of
sUSD and $100 of xBASKET, Bob redeems his $50, which leaves collateral of 130.3% and is allowed. A
3% rise then earns sUSD $2.97, but an epoch pays nothing, and back at $1 its claim is still $165.
Had Bob stayed, the epoch would have paid all $2.97, and the claim would still be $167.97. -/
theorem thin_collateral_withholds_a_payout :
    let start := buysXbasket bob (50 * one) ++ buysSusd alice (65 * one)
    let leaves : List Op := [.redeemJunior bob (50 * one) bob]
    let rise := [priceIs 10300000, .syncEpoch]
    let fall := [priceIs 10000000, .syncEpoch]
    let books := fun ops => (run cfg launch (start ++ ops)).map fun s => (s.nav, s.owed)
    (run cfg launch (start ++ leaves)).map (fun s => (s.nav, s.total, weusdOf bob s))
      = some (165 * usd, 215 * usd, 50 * usd) ∧
    books (leaves ++ rise) = some (165 * usd, 29700000) ∧
    books (leaves ++ rise ++ fall) = some (165 * usd, 0) ∧
    books rise = some (165 * usd + 29700000, 0) ∧
    books (rise ++ fall) = some (165 * usd + 29700000, 0) := by
  decide +kernel

/-- **An xBASKET buyer pays for a gain older than her deposit.** After Bob's exit and the 3% rise
above, $2.97 is unpaid. Eve puts one weUSD ($1.03) into xBASKET and redeems all of it at once, at
the same price. She gets $0.9767796, 5.2% less: `mint_junior` values all xBASKET at $56.45, without
deducting the unpaid gain, and `redeem_junior` deducts it. -/
theorem an_xbasket_buyer_pays_for_an_older_gain :
    let rise := buysXbasket bob (50 * one) ++ buysSusd alice (65 * one) ++
      [.redeemJunior bob (50 * one) bob, priceIs 10300000, .syncEpoch]
    let bought := 9123117803365
    let eves := fun ops =>
      (run cfg launch (rise ++ ops)).map fun s => (s.xbasket eve, weusdOf eve s)
    (run cfg launch rise).map (fun s => (s.juniorNav, s.owed)) = some (564500000, 29700000) ∧
    eves [.wrap eve one] = some (0, 10300000) ∧
    eves (buysXbasket eve one) = some (bought, 0) ∧
    eves (buysXbasket eve one ++ [.redeemJunior eve bought eve]) = some (0, 9767796) := by
  decide +kernel

/-- **Splitting a payout costs sUSD a little.** On $100 of sUSD a rise from $1 to $1.10 earns $6.
If anyone calls `sync_epoch` when the price passes $1.05, sUSD gets $3 and then $2.9428571:
5.7 cents less. `mark_never_outruns_payment` bounds the loss for any number of parts. -/
theorem splitting_a_payout_costs_susd :
    (run cfg launch [priceIs 11000000, .syncEpoch]).map (·.nav) = some (106 * usd) ∧
    (run cfg launch [priceIs 10500000, .syncEpoch, priceIs 11000000, .syncEpoch]).map (·.nav)
      = some 1059428571 := by
  decide +kernel

/-- **So can thin collateral, at a single price.** On $162 of sUSD a 4% rise earns $3.888, and
Eve's $100 xBASKET deposit makes room for all of it. If someone calls `sync_epoch` just before,
$1.3185180 is paid at once and $2.5557265 with the deposit: 1.4 cents less in all. -/
theorem an_early_epoch_splits_a_payout :
    let rise := buysSusd alice (62 * one) ++ [priceIs 10400000]
    (run cfg launch (rise ++ buysXbasket eve (100 * one))).map (·.nav)
      = some (162 * usd + 38880000) ∧
    (run cfg launch (rise ++ [.syncEpoch])).map (·.nav) = some (162 * usd + 13185180) ∧
    (run cfg launch (rise ++ [.syncEpoch] ++ buysXbasket eve (100 * one))).map (·.nav)
      = some (162 * usd + 13185180 + 25557265) := by
  decide +kernel

/-- Below 130%, `redeem_junior` refuses every amount. -/
theorem redeemJunior_refused {c : Config} {s : State} (hm : 0 < s.mark)
    (hlow : s.total * bpsDenominator < s.nav * minCrBps) (u k to : Nat) :
    step c s (.redeemJunior u k to) = none := by
  have hset : s.settle 0 = s := by
    rcases settle_spec hm 0 with h | ⟨hnav, _, _, _, hroom⟩
    · exact h
    · rw [usd_zero, Nat.add_zero] at hroom
      simp only [minCrBps, rebaseCrBps, bpsDenominator] at *; omega
  simp only [step, State.redeemJunior, hset]
  refine ite_eq_right fun h => ?_
  obtain ⟨_, _, _, _, _, _, _, _, hcr⟩ := h
  have hle : s.usd (s.weusd - s.weusdFor (mulDivFloor (s.total - (s.nav + s.owed)) k s.supply))
      ≤ s.total := floor_mono _ (Nat.sub_le _ _) (Nat.le_refl _)
  have := Nat.mul_le_mul_right bpsDenominator hle
  have := Nat.mul_le_mul_right minCrBps (Nat.le_add_right s.nav s.owed)
  omega

/-- **xBASKET cannot leave while eUSD is not `Live`**, at any collateral ratio. -/
theorem xbasket_cannot_leave_while_eusd_is_not_live {c : Config} {s : State} (h : s.live = false)
    (u k to : Nat) : step c s (.redeemJunior u k to) = none := by
  simp [step, State.redeemJunior, h]

/-- **xBASKET can be unable to leave.** With $150 of sUSD and $100 of xBASKET, half of it Bob's, a
25% fall leaves collateral of 125%. Bob's share is still worth $18.75, but `redeem_junior` refuses
every amount, for everyone, while the collateral is below 130%. sUSD can still leave. -/
theorem xbasket_can_be_locked_in :
    ∃ s, run cfg launch (buysXbasket bob (50 * one) ++ buysSusd alice (50 * one) ++
        [priceIs 7500000]) = some s ∧
      xbasketOf bob s = 187500000 ∧
      (∀ u k to, step cfg s (.redeemJunior u k to) = none) ∧
      (step cfg s (.redeemSenior alice (50 * one) alice)).isSome = true :=
  ⟨_, rfl, by decide +kernel, redeemJunior_refused (by decide +kernel) (by decide +kernel),
    by decide +kernel⟩

/-- **An sUSD exit can cost the others a stroop.** Alice redeems 1,999,999 raw shares, worth just
under two stroops. She is paid one, but sUSD's claim falls by two, so the claim of each remaining
share falls a little, and Bob's displayed $25 becomes $24.9999999. -/
theorem an_exit_can_cost_the_others_a_stroop :
    let before := buysSusd alice (50 * one) ++ [.transferSenior alice bob (25 * one)]
    let after := before ++ [.redeemSenior alice 1999999 alice]
    (run cfg launch before).map (fun s => (s.nav, susdOf bob s)) = some (150 * usd, 25 * usd) ∧
    (run cfg launch after).map (fun s => (s.nav, susdOf bob s, weusdOf alice s))
      = some (150 * usd - 2, 25 * usd - 1, 1) ∧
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

/-- $99.95 of sUSD and $29.985 of xBASKET, with one weUSD worth 1.999 stroops. -/
def worthless : State := opened (1999 * 10 ^ 8) (10 ^ 24) (5 * 10 ^ 21) (15 * 10 ^ 20)

theorem worthless_initial : Initial (seeds worthless) worthless :=
  opened_initial (by decide) (by decide) (by decide) (by decide) (by decide) (by decide)

/-- **An xBASKET deposit can be too large**, if one weUSD is worth only $0.0000002. sUSD's unpaid
gain is $59.97 and all xBASKET is worth $30.05. A $50 deposit releases nothing and is accepted; $100
would first release the gain, which leaves xBASKET worth nothing, so it is refused. -/
theorem an_xbasket_deposit_can_be_too_large :
    let rise : List Op := [.wrap eve (5 * 10 ^ 21), .reprice (2 * 10 ^ 11) (10 ^ 24) true]
    let deposit := fun x => run (seeds worthless) worthless (rise ++ [.mintJunior eve x])
    (run (seeds worthless) worthless rise).map (fun s => (s.owed, s.juniorNav,
        (s.settle (25 * 10 ^ 20)).juniorNav, (s.settle (5 * 10 ^ 21)).juniorNav))
      = some (599700000, 300500000, 300500000, 0) ∧
    (deposit (25 * 10 ^ 20)).isSome = true ∧ (deposit (5 * 10 ^ 21)).isSome = false := by
  decide +kernel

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

/-- `no_order_of_trades_cancels_a_payout`: $0.72 is unpaid on $150 of sUSD and held back at 134%.
Alice's exit makes room, and the rest is still unpaid when the last epoch comes. -/
example :
    ∃ s s' ops, s.mark < s.rate ∧ s.owed = 7200000 ∧ run cfg s ops = some s' ∧ s'.owed ≠ 0 ∧
      ∃ s'', step cfg s' .syncEpoch = some s'' ∧
        s.claim * (10 * s.rate / (6 * s.mark + 4 * s.rate))
          ≤ s''.claim + 2 * (ops.length + 1) * (s.rate / s.mark) / cfg.lockedSenior := by
  have h := run_inv (ops := buysSusd alice (50 * one) ++ [priceIs 10080000]) launch_initial.inv.2 rfl
  refine ⟨_, _, [.syncEpoch, .redeemSenior alice (10 * one) alice], ?_, ?_, rfl, ?_,
    no_order_of_trades_cancels_a_payout launch_initial.inv.1 h ?_ ?_ (by simp [Op.isInternal]) rfl
      ?_⟩ <;> decide +kernel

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
  refine ⟨_, _, [.redeemSenior alice (20 * one) alice, .mintJunior alice (10 * one)], rfl, rfl, ?_, ?_,
    no_coalition_profits launch_initial.inv.1 h hprice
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

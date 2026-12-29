import Elastic.Tranche.Books
/-!
# xBASKET takes losses first

sUSD's claim is `nav`: its deposits and the gains it has been paid. An unpaid gain (`owed`) is not
part of it, and is lost if the price falls back first.
-/
namespace Elastic.Tranche

/-- The two tokens split the collateral between them, to the stroop. -/
theorem worth_add_juniorNav (s : State) : s.worth + s.juniorNav = s.total := by
  simp only [State.worth, State.juniorNav]; omega

/-- **xBASKET loses first.** If prices fall and the collateral still covers sUSD's claim, every sUSD
balance stays exactly the same and xBASKET takes the whole loss. -/
theorem losses_hit_xbasket_first {c : Config} {s s' : State} {n t : Nat} {l : Bool}
    (hs : step c s (.reprice n t l) = some s') (hfall : s'.total ≤ s.total)
    (hcover : s.nav ≤ s'.total) :
    (∀ k, s'.shown k = s.shown k) ∧ s'.juniorNav + (s.total - s'.total) = s.juniorNav := by
  simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
  have hnav : s'.nav = s.nav := by rw [← hs.2]
  have hshares : s'.shares = s.shares := by rw [← hs.2]
  have hworth : s'.worth = s.worth := by simp only [State.worth]; omega
  refine ⟨fun k => by rw [State.shown, State.shown, hworth, hshares], ?_⟩
  simp only [State.juniorNav]; omega

/-- **sUSD is worth its whole claim as long as xBASKET is worth anything**, before a crash and on
the way back from one. -/
theorem susd_is_whole_while_xbasket_has_value {s : State} (h : s.juniorNav ≠ 0) :
    s.worth = s.nav := by
  simp only [State.worth, State.juniorNav] at *; omega

/-- Past that point every sUSD share is worth the same part of what is left. -/
theorem shortfall_is_shared_equally {s : State} (h : s.total ≤ s.nav) (k : Nat) :
    s.shown k = mulDivFloor k s.total s.shares := by
  rw [State.shown, State.worth, Nat.min_eq_right h]

/-- Until the collateral covers sUSD again, the vault takes no deposits. -/
theorem no_deposits_in_a_shortfall {c : Config} {s : State} (hm : 0 < s.mark)
    (h : s.total < s.nav) (u x : Nat) :
    step c s (.mintSenior u x) = none ∧ step c s (.mintJunior u x) = none := by
  constructor
  · refine ite_eq_right fun hg => ?_
    have h1 := hg.2.2.2.2.2.1
    have h2 := settle_nav_le hm 0
    rw [settle_total] at h1; omega
  · refine ite_eq_right fun hg => hg.2.2.2.2.1 ?_
    have h2 := settle_nav_le hm x
    rw [State.juniorNav, settle_total]; omega

/-- Displayed balances never add up to more than sUSD is worth, and fall short by at most a stroop
per account. -/
theorem balances_sum_to_worth {c : Config} {s : State} (hc : c.Valid) (h : Inv c s) :
    let sum := s.shown c.lockedSenior + sumTo c.users fun u => s.shown (s.susd u)
    sum ≤ s.worth ∧ s.worth ≤ sum + c.users := by
  intro sum
  have hS := h.shares_pos hc
  have e : c.lockedSenior * s.worth + sumTo c.users s.susd * s.worth = s.worth * s.shares := by
    rw [← Nat.add_mul, h.shares_sum, Nat.mul_comm]
  constructor
  · refine Nat.le_of_mul_le_mul_right ?_ hS
    have h1 : sumTo c.users (fun u => s.shown (s.susd u)) * s.shares
        ≤ sumTo c.users s.susd * s.worth := by
      rw [← sumTo_mul, ← sumTo_mul]
      exact sumTo_le fun u _ => floor_mul_le _ _ _
    have h2 : s.shown c.lockedSenior * s.shares ≤ c.lockedSenior * s.worth := floor_mul_le _ _ _
    simp only [sum, Nat.add_mul]; omega
  · refine Nat.lt_succ_iff.1 (Nat.lt_of_mul_lt_mul_right (a := s.shares) ?_)
    have h1 : sumTo c.users s.susd * s.worth
        ≤ sumTo c.users (fun u => s.shown (s.susd u)) * s.shares + c.users * s.shares := by
      rw [← sumTo_mul, ← sumTo_mul, ← sumTo_const, ← sumTo_add]
      exact sumTo_le fun u _ => Nat.le_of_lt (lt_floor_mul hS)
    have h2 : c.lockedSenior * s.worth < s.shown c.lockedSenior * s.shares + s.shares :=
      lt_floor_mul hS
    simp only [sum, Nat.succ_mul, Nat.add_mul]; omega

/-! ## The buffer -/

/-- **A payout always leaves sUSD 135% covered**, counting the deposit that made room for it. -/
theorem payout_leaves_135_percent {s : State} (hm : 0 < s.mark) {d : Nat}
    (h : (s.settle d).nav ≠ s.nav) :
    (s.settle d).nav * rebaseCrBps ≤ (s.total + s.usd d) * bpsDenominator := by
  rcases settle_spec hm d with e | ⟨_, _, _, _, hle⟩
  · exact absurd (by rw [e]) h
  · exact hle

/-- Two amounts are worth at least as much together as apart. -/
theorem Losses.usd_add_le {s : State} (hp : 0 < s.eusdShares) (a b : Nat) :
    s.usd a + s.usd b ≤ s.usd (a + b) := by
  simp only [State.usd]
  rw [le_floor_iff hp, Nat.add_mul, Nat.add_mul]
  exact Nat.add_le_add (floor_mul_le _ _ _) (floor_mul_le _ _ _)

/-- **New sUSD always leaves at least 130%.** -/
theorem senior_mint_leaves_130_percent {c : Config} {s s' : State} {u x : Nat} (h : Inv c s)
    (hs : step c s (.mintSenior u x) = some s') :
    s'.nav * minCrBps ≤ s'.total * bpsDenominator := by
  simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
  obtain ⟨⟨_, _, _, _, _, _, _, _, hcr, _⟩, rfl⟩ := hs
  exact Nat.le_trans hcr (Nat.mul_le_mul_right _ (Losses.usd_add_le (h.settle 0).price_pos _ x))

/-- **xBASKET leaving always leaves at least 130%** of sUSD's claim and its unpaid gain together. -/
theorem junior_exit_leaves_130_percent {c : Config} {s s' : State} {u k to : Nat}
    (hs : step c s (.redeemJunior u k to) = some s') :
    (s'.nav + s'.owed) * minCrBps ≤ s'.total * bpsDenominator := by
  simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
  obtain ⟨⟨_, _, _, _, _, _, _, _, hcr⟩, rfl⟩ := hs
  exact hcr

end Elastic.Tranche

import Elastic.Tranche.Books
/-! # sUSD holders can always leave -/
namespace Elastic.Tranche

theorem shown_le_worth {s : State} {k : Nat} (hk : k ≤ s.shares) : s.shown k ≤ s.worth := by
  rw [State.shown, mulDivFloor, Nat.mul_comm]; exact floor_le_self hk

theorem shown_le_total {s : State} {k : Nat} (hk : k ≤ s.shares) : s.shown k ≤ s.total :=
  Nat.le_trans (shown_le_worth hk) (Nat.min_le_right _ _)

theorem exitPays_le_weusd {s : State} {k : Nat} (hk : k ≤ s.shares) : s.exitPays k ≤ s.weusd :=
  floor_le_self (shown_le_total hk)

theorem settleIfLive_ledgers (s : State) : s.settleIfLive.weusd = s.weusd ∧
    s.settleIfLive.susd = s.susd ∧ s.settleIfLive.wallet = s.wallet := by
  rcases settleIfLive_cases s with e | e <;> rw [e] <;> exact ⟨rfl, rfl, rfl⟩

/-- Settling first can only raise what a redemption pays. -/
theorem exitPays_le_settled {c : Config} {s : State} (h : Inv c s) (k : Nat) :
    s.exitPays k ≤ s.settleIfLive.exitPays k := by
  rcases settleIfLive_cases s with e | e <;> rw [e]
  · exact Nat.le_refl _
  have hn := settle_nav_le h.mark_pos 0
  have hw : s.worth ≤ (s.settle 0).worth := by
    simp only [State.worth, settle_total]; omega
  exact floor_mono _ (Nat.le_refl _) (floor_mono _ (Nat.le_refl _) hw)

/-- **sUSD can always be redeemed for what is left.** In any shortfall and whatever eUSD's status, a
holder can redeem any shares they own. Nothing is asked of the collateral ratio. The only condition
is that this pays at least one raw unit of weUSD. While one weUSD is worth less than a million
dollars, a displayed balance of a stroop is enough (`a_stroop_is_enough`). Collateral worth nothing
pays nothing, and the redemption is refused. Gains that are paid first can only raise what the
holder gets. `exit_never_overflows` shows that the contract's own arithmetic does not stop it
either. -/
theorem exit_is_always_open {c : Config} {s : State} (h : Inv c s) {u k to : Nat}
    (hu : u < c.users) (hto : to < c.users) (hk : 0 < k) (hown : k ≤ s.susd u)
    (hsome : s.exitPays k ≠ 0) :
    ∃ s', step c s (.redeemSenior u k to) = some s' ∧
      s'.wallet to = s.wallet to + s.settleIfLive.exitPays k ∧
      s.exitPays k ≤ s.settleIfLive.exitPays k ∧ s.settleIfLive.exitPays k ≤ s.weusd := by
  have hS : k ≤ s.settleIfLive.shares := by
    have := h.holder_le hu
    have : s.settleIfLive.shares = s.shares := by
      rcases settleIfLive_cases s with e | e <;> rw [e]; rfl
    omega
  have hmore := exitPays_le_settled h k
  obtain ⟨e1, e2, e3⟩ := settleIfLive_ledgers s
  have hout : s.settleIfLive.exitPays k ≠ 0 := by omega
  have hworth : s.settleIfLive.worth ≠ 0 := fun h0 => hout (by
    simp [State.exitPays, State.weusdFor, State.shown, mulDivFloor, h0])
  refine ⟨_, ite_eq_left ⟨hu, hto, hk, by rw [e2]; exact hown, hS, hworth, hout⟩, ?_, hmore, ?_⟩
  · simp [upd, e3]
  · rw [← e1]; exact exitPays_le_weusd hS

/-- Both bounds of `exit_pays_what_is_shown`, multiplied out. -/
theorem exit_bounds {s : State} (hp : 0 < s.eusdShares) {k : Nat} (hk : k ≤ s.shares) :
    s.exitPays k * s.eusdNav ≤ (s.shown k + 1) * s.eusdShares ∧
      s.shown k * s.eusdShares ≤ (s.exitPays k + 1) * s.eusdNav := by
  have hv := shown_le_total hk
  have hA1 : s.total * s.eusdShares ≤ s.weusd * s.eusdNav := floor_mul_le _ _ _
  have hA2 : s.weusd * s.eusdNav < s.total * s.eusdShares + s.eusdShares := lt_floor_mul hp
  have ho1 : s.exitPays k * s.total ≤ s.weusd * s.shown k := floor_mul_le _ _ _
  have ho2 : 0 < s.total → s.weusd * s.shown k < s.exitPays k * s.total + s.total :=
    fun h => lt_floor_mul h
  have hzero : s.total = 0 → s.exitPays k = 0 := fun h => by
    simp [State.exitPays, State.weusdFor, mulDivFloor, h]
  generalize s.exitPays k = out at *
  generalize s.shown k = v at *
  generalize s.total = A at *
  generalize s.eusdNav = N at *
  generalize s.eusdShares = T at *
  generalize s.weusd = w at *
  rcases Nat.eq_zero_or_pos A with h0 | hA
  · have := hzero h0
    have : v = 0 := by omega
    subst_vars; simp
  have ho2 := ho2 hA
  constructor
  · refine Nat.le_of_mul_le_mul_right (?_ : _ * A ≤ _ * A) hA
    calc out * N * A = out * A * N := by grind
      _ ≤ w * v * N := Nat.mul_le_mul_right _ ho1
      _ = v * (w * N) := by grind
      _ ≤ v * (A * T + T) := Nat.mul_le_mul_left _ (Nat.le_of_lt hA2)
      _ = v * A * T + v * T := by grind
      _ ≤ v * A * T + A * T := Nat.add_le_add_left (Nat.mul_le_mul_right _ hv) _
      _ = (v + 1) * T * A := by grind
  · refine Nat.le_of_mul_le_mul_right (?_ : _ * A ≤ _ * A) hA
    calc v * T * A = v * (A * T) := by grind
      _ ≤ v * (w * N) := Nat.mul_le_mul_left _ hA1
      _ = w * v * N := by grind
      _ ≤ (out * A + A) * N := Nat.mul_le_mul_right _ (Nat.le_of_lt ho2)
      _ = (out + 1) * N * A := by grind

/-- **A redemption pays what is displayed**: never more than a stroop above it, nor more than the
value of one raw unit of weUSD below it. -/
theorem exit_pays_what_is_shown {c : Config} {s : State} (h : Inv c s) {k : Nat}
    (hk : k ≤ s.shares) :
    (s.exitPays k : Rat) * s.weusdPrice ≤ s.shown k + 1 ∧
      (s.shown k : Rat) - s.weusdPrice ≤ s.exitPays k * s.weusdPrice := by
  obtain ⟨h1, h2⟩ := exit_bounds h.price_pos hk
  have hT := cast_pos h.price_pos
  have h1' : (s.exitPays k : Rat) * s.eusdNav ≤ (s.shown k + 1) * s.eusdShares := by
    exact_mod_cast h1
  have h2' : (s.shown k : Rat) * s.eusdShares ≤ (s.exitPays k + 1) * s.eusdNav := by
    exact_mod_cast h2
  have e : ∀ a b d : Rat, a * (b / d) = a * b / d := fun a b d => by grind
  simp only [State.weusdPrice]
  constructor
  · rw [e, frac_le hT]; exact h1'
  · have : (s.shown k : Rat) ≤ (s.exitPays k + 1) * s.eusdNav / s.eusdShares := (le_frac hT).2 h2'
    grind

/-- While one weUSD is worth less than a million dollars, a displayed balance of a single stroop
is enough to leave. -/
theorem a_stroop_is_enough {s : State} (hp : 0 < s.eusdShares)
    (hcheap : s.eusdNav ≤ s.eusdShares) {k : Nat} (h1 : 1 ≤ s.shown k) : s.exitPays k ≠ 0 := by
  have hA : 0 < s.total := by
    refine Nat.pos_of_ne_zero fun h0 => ?_
    simp [State.shown, State.worth, mulDivFloor, h0] at h1
  have hle : s.total ≤ s.weusd := by
    rw [State.total, State.usd]
    refine Nat.le_trans (floor_mono _ (Nat.le_refl _) hcheap) ?_
    rw [mulDivFloor, Nat.mul_div_cancel _ hp]; exact Nat.le_refl _
  have : s.shown k ≤ s.exitPays k := by
    rw [State.exitPays, State.weusdFor, le_floor_iff hA, Nat.mul_comm]
    exact Nat.mul_le_mul_right _ hle
  omega

/-- A nominal amount never takes more shares than the owner has. -/
theorem debit_le_owned {c : Config} {s : State} (hc : c.Valid) (h : Inv c s) {owned amount k : Nat}
    (hd : s.debit owned amount = some k) : k ≤ owned := by
  simp only [State.debit] at hd
  split at hd
  · cases hd
  rename_i h0
  split at hd
  · cases hd
  rename_i hle
  split at hd
  · cases hd; exact Nat.le_refl _
  cases hd
  rw [ceil_le_iff (by omega)]
  exact (le_floor_iff (h.shares_pos hc)).1 (Nat.le_of_not_lt hle)

/-- Any other amount takes as few shares as it can: one fewer would display less than the amount. -/
theorem debit_is_tight {s : State} {owned amount k : Nat} (hd : s.debit owned amount = some k)
    (hpart : amount ≠ s.shown owned) : amount ≤ s.shown k ∧ s.shown (k - 1) < amount := by
  simp only [State.debit] at hd
  split at hd
  · cases hd
  rename_i h0
  split at hd
  · cases hd
  rename_i hle
  cases hd
  have hW : 0 < s.worth := by omega
  have hS : 0 < s.shares := by
    refine Nat.pos_of_ne_zero fun h => ?_
    simp [State.shown, mulDivFloor, h] at hle
    omega
  have h1 := le_ceil_mul (a := amount) (b := s.shares) hW
  have h2 := ceil_mul_lt (a := amount) (b := s.shares) hW
  refine ⟨(le_floor_iff hS).2 h1, Nat.lt_of_not_le fun h => ?_⟩
  have h3 := (le_floor_iff hS).1 h
  have h4 : 0 < amount * s.shares := Nat.mul_pos (by omega) hS
  rw [Nat.sub_mul] at h3
  omega

/-- The full displayed balance takes every share, leaving no dust. -/
theorem full_amount_takes_every_share {s : State} {owned : Nat} (h : s.shown owned ≠ 0) :
    s.debit owned (s.shown owned) = some owned := by
  have hw : s.worth ≠ 0 := fun h0 => h (by simp [State.shown, mulDivFloor, h0])
  simp [State.debit, h, hw]

end Elastic.Tranche

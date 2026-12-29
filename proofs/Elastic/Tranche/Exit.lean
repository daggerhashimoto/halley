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

/-! ## Nothing overflows

`redeem_senior` again, this time with every narrowing to `i128` and every `U256` product that the
contract checks. -/

/-- An `i128`, or `MathOverflow`. -/
def fit (n : Nat) : Option Nat := if n < i128Limit then some n else none
/-- A `U256`, or `MathOverflow`. -/
def fit256 (n : Nat) : Option Nat := if n < u256Limit then some n else none

/-- `math::mul_div_floor`. -/
def tryMulDivFloor (a b d : Nat) : Option Nat := do
  let product ← fit256 (a * b)
  if d = 0 then none else fit (product / d)

/-- `math::mul_div_ceil`. -/
def tryMulDivCeil (a b d : Nat) : Option Nat := do
  if d = 0 then none else
    let product ← fit256 (a * b)
    let raised ← fit256 (product + (d - 1))
    fit (raised / d)

/-- `math::mul_bps_div_floor`. -/
def tryMulBpsDivFloor (a b bps d : Nat) : Option Nat := do
  let product ← fit256 (a * b)
  if d = 0 then none else
    let remainder ← fit (product % d)
    let scaledRemainder ← tryMulDivFloor remainder bps d
    let quotient ← fit (product / d)
    let scaled ← fit256 (quotient * bps)
    let scaled ← fit256 (scaled + scaledRemainder)
    fit (scaled / bpsDenominator)

/-- `Pool::senior_yield`. -/
def State.tryYieldTo (s : State) (rate : Nat) : Option Nat :=
  if rate ≤ s.mark then some 0
  else tryMulBpsDivFloor s.nav (rate - s.mark) yieldShareBps s.mark

/-- `Pool::settle` without a deposit: sUSD's NAV and mark afterwards. -/
def State.trySettle (s : State) (total rate : Nat) : Option (Nat × Nat) := do
  let owed ← s.tryYieldTo rate
  let ceiling ← tryMulDivFloor total bpsDenominator rebaseCrBps
  let room := ceiling - s.nav
  if owed = 0 ∨ room = 0 then some (s.nav, s.mark)
  else if owed ≤ room then
    let nav ← fit (s.nav + owed)
    some (nav, rate)
  else
    let rise ← tryMulDivFloor (rate - s.mark) room owed
    let upTo ← fit (s.mark + rise)
    let paid ← s.tryYieldTo upTo
    if paid = 0 then some (s.nav, s.mark)
    else
      let nav ← fit (s.nav + paid)
      some (nav, upTo)

/-- What `redeem_senior` pays, and sUSD's NAV, mark and shares afterwards. `received` is what the
recipient held before. -/
def State.tryRedeem (s : State) (k received : Nat) : Option (Nat × Nat × Nat × Nat) := do
  let total ← tryMulDivFloor s.weusd s.eusdNav s.eusdShares
  let rate ← tryMulDivFloor weusdUnit s.eusdNav s.eusdShares
  let (nav, mark) ← if s.live then s.trySettle total rate else some (s.nav, s.mark)
  let usd ← tryMulDivFloor k (min nav total) s.shares
  let out ← tryMulDivFloor s.weusd usd total
  let reduction ← tryMulDivCeil nav k s.shares
  let _ ← fit (received + out)
  some (out, nav - reduction, mark, s.shares - k)

theorem fit_eq {n : Nat} (h : n < i128Limit) : fit n = some n := ite_eq_left h
theorem fit256_eq {n : Nat} (h : n < u256Limit) : fit256 n = some n := ite_eq_left h

theorem product_fits {a b : Nat} (ha : a < i128Limit) (hb : b < i128Limit) :
    a * b < u256Limit := by
  have := u256_never_overflows ha hb (d := 1) (by decide); omega

/-- A part `a ≤ d` of `b` is never more than `b`. -/
theorem floor_le_right {a b d : Nat} (h : a ≤ d) : mulDivFloor a b d ≤ b := by
  rw [mulDivFloor, Nat.mul_comm]; exact floor_le_self h

theorem tryMulDivFloor_eq {a b d : Nat} (ha : a < i128Limit) (hb : b < i128Limit) (hd : 0 < d)
    (h : mulDivFloor a b d < i128Limit) : tryMulDivFloor a b d = some (mulDivFloor a b d) := by
  have hd : d ≠ 0 := by omega
  simp only [tryMulDivFloor, fit256_eq (product_fits ha hb), Option.bind_eq_bind, Option.bind_some,
    hd, ite_false]
  exact fit_eq h

theorem tryMulDivCeil_eq {a b d : Nat} (ha : a < i128Limit) (hb : b < i128Limit) (hd : 0 < d)
    (hd' : d < i128Limit) (h : mulDivCeil a b d < i128Limit) :
    tryMulDivCeil a b d = some (mulDivCeil a b d) := by
  have hd : d ≠ 0 := by omega
  simp only [tryMulDivCeil, fit256_eq (product_fits ha hb),
    fit256_eq (u256_never_overflows ha hb hd'), Option.bind_eq_bind, Option.bind_some, hd,
    ite_false]
  exact fit_eq h

theorem tryMulBpsDivFloor_eq {a b d : Nat} (ha : a < i128Limit) (hb : b < i128Limit) (hd : 0 < d)
    (hd' : d < i128Limit) (hq : a * b / d < i128Limit) :
    tryMulBpsDivFloor a b yieldShareBps d = some (mulBpsDivFloor a b yieldShareBps d) := by
  have hr : a * b % d < d := Nat.mod_lt _ hd
  have hs : mulDivFloor (a * b % d) yieldShareBps d ≤ yieldShareBps :=
    floor_le_right (Nat.le_of_lt hr)
  have hy : yieldShareBps < i128Limit := by decide
  have hd0 : d ≠ 0 := by omega
  have e1 := tryMulDivFloor_eq (Nat.lt_trans hr hd') hy hd (Nat.lt_of_le_of_lt hs hy)
  have e2 := fit256_eq (product_fits hq hy)
  have e3 : a * b / d * yieldShareBps + mulDivFloor (a * b % d) yieldShareBps d < u256Limit := by
    simp only [i128Limit, u256Limit, yieldShareBps] at *; omega
  have e4 : (a * b / d * yieldShareBps + mulDivFloor (a * b % d) yieldShareBps d) / bpsDenominator
      < i128Limit := by
    simp only [i128Limit, yieldShareBps, bpsDenominator] at *; omega
  simp only [tryMulBpsDivFloor, fit256_eq (product_fits ha hb), fit_eq (Nat.lt_trans hr hd'), e1,
    fit_eq hq, e2, fit256_eq e3, Option.bind_eq_bind, Option.bind_some, hd0, ite_false]
  exact fit_eq e4

theorem tryYieldTo_eq {s : State} (hm : 0 < s.mark) (hnav : s.nav < i128Limit)
    (hmark : s.mark < i128Limit) (hrate : s.rate < i128Limit)
    (hgrown : s.nav * s.rate < i128Limit * s.mark) {r : Nat} (hr : r ≤ s.rate) :
    s.tryYieldTo r = some (s.yieldTo r) := by
  unfold State.tryYieldTo State.yieldTo
  split
  · rfl
  refine tryMulBpsDivFloor_eq hnav (by omega) hm hmark ((Nat.div_lt_iff_lt_mul hm).2 ?_)
  exact Nat.lt_of_le_of_lt (Nat.mul_le_mul_left _ (by omega)) hgrown

/-- The checked settlement gives sUSD's NAV and mark in the model, and the NAV fits. -/
theorem trySettle_eq {s : State} (hm : 0 < s.mark) (hnav : s.nav < i128Limit)
    (hmark : s.mark < i128Limit) (htotal : s.total < i128Limit) (hrate : s.rate < i128Limit)
    (hgrown : s.nav * s.rate < i128Limit * s.mark) :
    (s.settle 0).nav < i128Limit ∧
      s.trySettle s.total s.rate = some ((s.settle 0).nav, (s.settle 0).mark) := by
  have hy : ∀ r, r ≤ s.rate → s.tryYieldTo r = some (s.yieldTo r) := fun r hr =>
    tryYieldTo_eq hm hnav hmark hrate hgrown hr
  have hceil : mulDivFloor s.total bpsDenominator rebaseCrBps ≤ s.total :=
    floor_le_self (by decide)
  have e1 : tryMulDivFloor s.total bpsDenominator rebaseCrBps
      = some (mulDivFloor s.total bpsDenominator rebaseCrBps) :=
    tryMulDivFloor_eq htotal (by decide) (by decide) (by omega)
  simp only [State.settle, State.payable, usd_zero, Nat.add_zero, State.trySettle,
    hy _ (Nat.le_refl _), e1, Option.bind_eq_bind, Option.bind_some]
  split
  · exact ⟨hnav, rfl⟩
  rename_i h0
  split
  · have : s.nav + s.yieldTo s.rate < i128Limit := by omega
    exact ⟨this, by rw [fit_eq this]; rfl⟩
  rename_i hroom
  have hcut := cut_yield_le_room hm (Nat.lt_of_not_le hroom)
  have hrise : mulDivFloor (s.rate - s.mark)
      (mulDivFloor s.total bpsDenominator rebaseCrBps - s.nav) (s.yieldTo s.rate)
        ≤ s.rate - s.mark := floor_le_self (by omega)
  have hlt : s.mark < s.rate := by
    refine Nat.lt_of_not_le fun h => h0 (.inl ?_)
    simp [State.yieldTo, h]
  have e2 := tryMulDivFloor_eq (a := s.rate - s.mark)
    (b := mulDivFloor s.total bpsDenominator rebaseCrBps - s.nav) (d := s.yieldTo s.rate)
    (by omega) (by omega) (by omega) (by omega)
  generalize mulDivFloor (s.rate - s.mark)
    (mulDivFloor s.total bpsDenominator rebaseCrBps - s.nav) (s.yieldTo s.rate) = rise at *
  simp only [e2, fit_eq (show s.mark + rise < i128Limit by omega),
    hy (s.mark + rise) (by omega), Option.bind_some]
  split
  · exact ⟨hnav, rfl⟩
  · have : s.nav + s.yieldTo (s.mark + rise) < i128Limit := by omega
    exact ⟨this, by rw [fit_eq this]; rfl⟩

/-- **No realistic price can make a redemption overflow.** If the numbers stored by the contracts
fit in an `i128`, then every number `redeem_senior` computes fits too, and it computes what the
model says. `hgrown` limits the price: with a trillion dollars of sUSD, a rise of 10^19 times is
still fine. `hbacked` and `hunit` come from V1: weUSD is backed one for one by eUSD shares, of which
at least 10^15 are locked. -/
theorem exit_never_overflows {c : Config} {s : State} (hc : c.Valid) (h : Inv c s) {k received : Nat}
    (hk : k ≤ s.shares) (hexit : s.settleIfLive.worth ≠ 0)
    (hnav : s.nav < i128Limit) (hshares : s.shares < i128Limit) (hmark : s.mark < i128Limit)
    (heusd : s.eusdNav < i128Limit) (heusdShares : s.eusdShares < i128Limit)
    (hbacked : s.weusd ≤ s.eusdShares) (hunit : weusdUnit ≤ s.eusdShares)
    (hreceived : received + s.weusd < i128Limit) (hgrown : s.nav * s.rate < i128Limit * s.mark) :
    let t := s.settleIfLive
    s.tryRedeem k received
      = some (t.exitPays k, t.nav - mulDivCeil t.nav k t.shares, t.mark, t.shares - k) := by
  intro t
  have hS := h.shares_pos hc
  have hT := h.price_pos
  have hm := h.mark_pos
  have hU : weusdUnit < i128Limit := by decide
  have hweusd : s.weusd < i128Limit := by omega
  have htotal : s.total ≤ s.eusdNav := floor_le_right hbacked
  have hrate : s.rate ≤ s.eusdNav := floor_le_right hunit
  have e1 : tryMulDivFloor s.weusd s.eusdNav s.eusdShares = some s.total :=
    tryMulDivFloor_eq hweusd heusd hT (Nat.lt_of_le_of_lt htotal heusd)
  have e2 : tryMulDivFloor weusdUnit s.eusdNav s.eusdShares = some s.rate :=
    tryMulDivFloor_eq hU heusd hT (Nat.lt_of_le_of_lt hrate heusd)
  obtain ⟨ht, hbound, hsettled⟩ : (t.weusd = s.weusd ∧ t.total = s.total ∧ t.shares = s.shares) ∧
      t.nav < i128Limit ∧
      (if s.live then s.trySettle s.total s.rate else some (s.nav, s.mark))
        = some (t.nav, t.mark) := by
    by_cases hl : s.live = true
    · have et : t = s.settle 0 := by simp only [t, State.settleIfLive, hl, ite_true]
      obtain ⟨hb, hs⟩ := trySettle_eq hm hnav hmark (by omega) (by omega) hgrown
      rw [et]
      exact ⟨⟨rfl, rfl, rfl⟩, hb, by simp only [hl, ite_true, hs]⟩
    · have et : t = s := by simp only [t, State.settleIfLive, hl]; rfl
      rw [et]
      exact ⟨⟨rfl, rfl, rfl⟩, hnav, by simp only [hl]; rfl⟩
  have hexit : t.worth ≠ 0 := hexit
  clear_value t
  obtain ⟨tw, tt, ts⟩ := ht
  have hkt : k ≤ t.shares := by omega
  have hworth : t.worth ≤ t.total := Nat.min_le_right _ _
  have hshown := shown_le_worth hkt
  have hpays := exitPays_le_weusd hkt
  have e3 : tryMulDivFloor k (min t.nav s.total) s.shares = some (t.shown k) := by
    have : tryMulDivFloor k t.worth t.shares = some (t.shown k) :=
      tryMulDivFloor_eq (by omega) (by omega) (by omega) (Nat.lt_of_le_of_lt hshown (by omega))
    rwa [State.worth, tt, ts] at this
  have e4 : tryMulDivFloor s.weusd (t.shown k) s.total = some (t.exitPays k) := by
    have : tryMulDivFloor t.weusd (t.shown k) t.total = some (t.exitPays k) :=
      tryMulDivFloor_eq (by omega) (by omega) (by omega) (Nat.lt_of_le_of_lt hpays (by omega))
    rwa [tw, tt] at this
  have e5 : tryMulDivCeil t.nav k s.shares = some (mulDivCeil t.nav k s.shares) :=
    tryMulDivCeil_eq hbound (by omega) hS hshares
      (Nat.lt_of_le_of_lt ((ceil_le_iff hS).2 (Nat.mul_le_mul_left _ hk)) hbound)
  have e6 : fit (received + t.exitPays k) = some (received + t.exitPays k) := fit_eq (by omega)
  split at hsettled
  · rename_i hl
    simp only [State.tryRedeem, e1, e2, hl, ite_true, hsettled, e3, e4, e5, e6, ts,
      Option.bind_eq_bind, Option.bind_some]
  · rename_i hl
    simp only [Option.some.injEq, Prod.mk.injEq] at hsettled
    obtain ⟨en, em⟩ := hsettled
    simp only [State.tryRedeem, e1, e2, hl, en, em, e3, e4, e5, e6, ts, Option.bind_eq_bind,
      Option.bind_some]
    rfl

end Elastic.Tranche

import Elastic.Tranche.Checked
import Elastic.Tranche.Coverage
import Elastic.Tranche.Exit
/-!
# What overflow can do to the pool

Two things are shown about `tryStep`, the calls with the contracts' checked arithmetic. A call that
goes through does exactly what the model says, whatever the numbers. And the calls that overflow are
few: none but a deposit whose own result would be too large, for any price of eUSD that a pool can
meet.
-/
namespace Elastic.Tranche

/-! ## What went through is right -/

theorem fit_eq_some {n m : Nat} : fit n = some m ↔ n < i128Limit ∧ n = m := by
  simp [fit]

theorem fit256_eq_some {n m : Nat} : fit256 n = some m ↔ n < u256Limit ∧ n = m := by
  simp [fit256]

theorem require_eq_some {p : Prop} [Decidable p] {x : Unit} : require p = some x ↔ p := by
  simp [require]

theorem tryMulDivFloor_some {a b d r : Nat} (h : tryMulDivFloor a b d = some r) :
    r = mulDivFloor a b d ∧ r < i128Limit := by
  simp only [tryMulDivFloor, Option.bind_eq_bind, Option.bind_eq_some_iff, fit256_eq_some,
    Option.ite_none_left_eq_some, fit_eq_some] at h
  obtain ⟨_, ⟨_, rfl⟩, _, h, rfl⟩ := h
  exact ⟨rfl, h⟩

theorem tryMulDivCeil_some {a b d r : Nat} (h : tryMulDivCeil a b d = some r) :
    r = mulDivCeil a b d ∧ r < i128Limit := by
  simp only [tryMulDivCeil, Option.bind_eq_bind, Option.bind_eq_some_iff, fit256_eq_some,
    Option.ite_none_left_eq_some, fit_eq_some] at h
  obtain ⟨_, _, ⟨_, rfl⟩, _, ⟨_, rfl⟩, h, rfl⟩ := h
  exact ⟨rfl, h⟩

theorem tryMulBpsDivFloor_some {a b bps d r : Nat} (h : tryMulBpsDivFloor a b bps d = some r) :
    r = mulBpsDivFloor a b bps d := by
  simp only [tryMulBpsDivFloor, Option.bind_eq_bind, Option.bind_eq_some_iff, fit256_eq_some,
    Option.ite_none_left_eq_some, fit_eq_some] at h
  obtain ⟨_, ⟨_, rfl⟩, _, _, ⟨_, rfl⟩, _, hs, _, ⟨_, rfl⟩, _, ⟨_, rfl⟩, _, ⟨_, rfl⟩, _, rfl⟩ := h
  rw [(tryMulDivFloor_some hs).1]; rfl

theorem tryUsd_some {s : State} {x r : Nat} (h : s.tryUsd x = some r) :
    r = s.usd x ∧ r < i128Limit := tryMulDivFloor_some h

theorem tryYieldTo_some {s : State} {rate r : Nat} (h : s.tryYieldTo rate = some r) :
    r = s.yieldTo rate := by
  unfold State.tryYieldTo at h
  unfold State.yieldTo
  split
  · rename_i hr; rw [ite_eq_left hr] at h; exact (Option.some.inj h).symm
  · rename_i hr; rw [ite_eq_right hr] at h; exact tryMulBpsDivFloor_some h

theorem tryPayable_some {s : State} {rate backing : Nat} {p : Nat × Nat}
    (h : s.tryPayable rate backing = some p) : p = s.payable rate backing := by
  simp only [State.tryPayable, Option.bind_eq_bind, Option.bind_eq_some_iff] at h
  obtain ⟨_, ho, _, hc, h⟩ := h
  obtain rfl := tryYieldTo_some ho
  obtain ⟨rfl, _⟩ := tryMulDivFloor_some hc
  unfold State.payable
  simp only
  split
  · rename_i h0; rw [ite_eq_left h0] at h; exact (Option.some.inj h).symm
  rename_i h0; rw [ite_eq_right h0] at h
  split
  · rename_i h1; rw [ite_eq_left h1] at h; exact (Option.some.inj h).symm
  rename_i h1; rw [ite_eq_right h1] at h
  simp only [Option.bind_eq_some_iff, fit_eq_some] at h
  obtain ⟨_, hr, _, ⟨_, rfl⟩, _, hp, h⟩ := h
  obtain ⟨rfl, _⟩ := tryMulDivFloor_some hr
  obtain rfl := tryYieldTo_some hp
  split
  · rename_i h2; rw [ite_eq_left h2] at h; exact (Option.some.inj h).symm
  · rename_i h2; rw [ite_eq_right h2] at h; exact (Option.some.inj h).symm

/-- Nothing paid means no new mark. -/
theorem payable_zero {s : State} {rate backing : Nat} (h : (s.payable rate backing).1 = 0) :
    s.payable rate backing = (0, s.mark) := by
  unfold State.payable at *
  simp only at *
  split
  · rfl
  rename_i h0; rw [ite_eq_right h0] at h
  split
  · rename_i h1; rw [ite_eq_left h1] at h; exact absurd (.inl h) h0
  rename_i h1; rw [ite_eq_right h1] at h
  split
  · rfl
  · rename_i h2; rw [ite_eq_right h2] at h; exact absurd h h2

theorem trySettle_some {s t : State} {d : Nat} (h : s.trySettle s.total d = some t) :
    t = s.settle d := by
  simp only [State.trySettle, Option.bind_eq_bind, Option.bind_eq_some_iff, fit_eq_some,
    Prod.exists] at h
  obtain ⟨usd, hu, _, ⟨_, rfl⟩, _, hr, paid, mark, hp, h⟩ := h
  obtain ⟨rfl, _⟩ := tryUsd_some hr
  have hu : usd = s.usd d := by
    unfold State.tryDeposit at hu
    split at hu
    · exact (tryUsd_some hu).1
    · rename_i h0
      obtain rfl : d = 0 := by omega
      rw [usd_zero]; exact (Option.some.inj hu).symm
  subst hu
  have hp := tryPayable_some hp
  simp only [State.settle, State.rate, ← hp]
  split at h
  · rename_i h0
    subst h0
    have := payable_zero (s := s) (rate := s.usd weusdUnit) (backing := s.total + s.usd d)
      (by rw [← hp])
    rw [← hp] at this
    simp only [Prod.mk.injEq, true_and] at this
    subst this
    exact (Option.some.inj h).symm
  · simp only [Option.bind_eq_some_iff, fit_eq_some, Option.some.injEq] at h
    obtain ⟨_, ⟨_, rfl⟩, rfl⟩ := h
    rfl

theorem trySettleIfLive_some {s t : State} (h : s.trySettleIfLive s.total = some t) :
    t = s.settleIfLive := by
  unfold State.trySettleIfLive at h
  unfold State.settleIfLive
  split
  · rename_i hl; rw [ite_eq_left hl] at h; exact trySettle_some h
  · rename_i hl; rw [ite_eq_right hl] at h; exact (Option.some.inj h).symm

theorem tryMinCr_some {total nav : Nat} {x : Unit} (h : tryMinCr total nav = some x) :
    nav * minCrBps ≤ total * bpsDenominator := by
  simp only [tryMinCr, Option.bind_eq_bind, Option.bind_eq_some_iff, fit256_eq_some,
    require_eq_some] at h
  obtain ⟨_, ⟨_, rfl⟩, _, ⟨_, rfl⟩, h⟩ := h
  exact h

theorem moveOf_self {f : Nat → Nat} {u k : Nat} (h : k ≤ f u) : moveOf f u u k = f := by
  funext x; simp only [moveOf, upd]; split <;> simp_all

/-- **An overflow never goes wrong.** Whatever the numbers, a call that goes through with the
contracts' checked arithmetic does exactly what it does without any limit on size. So an overflow
can only refuse a call, which changes nothing, and every theorem about the pool holds for the calls
that go through. -/
theorem an_overflow_only_refuses {c : Config} {s s' : State} {op : Op}
    (h : tryStep c s op = some s') : step c s op = some s' := by
  cases op with
  | mintSenior u x =>
    simp only [tryStep, State.tryMintSenior, Option.bind_eq_bind, Option.bind_eq_some_iff,
      require_eq_some, fit_eq_some, Option.some.injEq] at h
    obtain ⟨_, ht, _, hlive, t, hs, _, hx, _, hnav, _, hu, _, husd, _, hr, _, ho, _, howed, _,
      ⟨_, rfl⟩, _, ⟨_, rfl⟩, _, hcr, _, hout, _, hout0, _, ⟨_, rfl⟩, _, hw, _, ⟨_, rfl⟩, _,
      ⟨_, rfl⟩, _, _, rfl⟩ := h
    obtain ⟨rfl, _⟩ := tryUsd_some ht
    obtain rfl := trySettle_some hs
    obtain ⟨rfl, _⟩ := tryUsd_some hu
    obtain ⟨rfl, _⟩ := tryUsd_some hr
    obtain rfl := tryYieldTo_some ho
    obtain ⟨rfl, _⟩ := tryMulDivFloor_some hout
    exact ite_eq_left ⟨hlive, hw.1, hx, hw.2, hnav.1, hnav.2, husd, howed, tryMinCr_some hcr,
      hout0⟩
  | redeemSenior u k to =>
    simp only [tryStep, State.tryRedeemSenior, Option.bind_eq_bind, Option.bind_eq_some_iff,
      require_eq_some, fit_eq_some, Option.some.injEq] at h
    obtain ⟨_, ht, t, hs, _, hk, _, ⟨hu, hto, hown, hS⟩, _, hw, _, hu', _, ho, _, ho0, _, hr, _,
      ⟨_, rfl⟩, rfl⟩ := h
    obtain ⟨rfl, _⟩ := tryUsd_some ht
    obtain rfl := trySettleIfLive_some hs
    have e : s.usd s.weusd = s.settleIfLive.total := by
      rcases settleIfLive_cases s with e | e <;> rw [e] <;> rfl
    rw [e] at hw hu' ho
    obtain ⟨rfl, _⟩ := tryMulDivFloor_some hu'
    obtain ⟨rfl, _⟩ := tryMulDivFloor_some ho
    obtain ⟨rfl, _⟩ := tryMulDivCeil_some hr
    exact ite_eq_left ⟨hu, hto, hk, hown, hS, hw, ho0⟩
  | mintJunior u x =>
    simp only [tryStep, State.tryMintJunior, Option.bind_eq_bind, Option.bind_eq_some_iff,
      require_eq_some, fit_eq_some, Option.some.injEq] at h
    obtain ⟨_, ht, _, hlive, t, hs, _, hx, _, hj, _, hu, _, husd, _, hout, _, hout0, _, hw, _,
      ⟨_, rfl⟩, _, ⟨_, rfl⟩, _, ⟨_, rfl⟩, rfl⟩ := h
    obtain ⟨rfl, _⟩ := tryUsd_some ht
    obtain rfl := trySettle_some hs
    obtain ⟨rfl, _⟩ := tryUsd_some hu
    obtain ⟨rfl, _⟩ := tryMulDivFloor_some hout
    exact ite_eq_left ⟨hlive, hw.1, hx, hw.2, hj, husd, hout0⟩
  | redeemJunior u k to =>
    simp only [tryStep, State.tryRedeemJunior, Option.bind_eq_bind, Option.bind_eq_some_iff,
      require_eq_some, fit_eq_some, Option.some.injEq] at h
    obtain ⟨_, ht, _, hlive, t, hs, _, hk, _, hr, _, ho, _, ⟨_, rfl⟩, _, hcl, _, hS, _, hu, _,
      hout, _, hout0, _, hl, _, hcr, _, hw, _, ⟨_, rfl⟩, rfl⟩ := h
    obtain ⟨rfl, _⟩ := tryUsd_some ht
    obtain rfl := trySettle_some hs
    obtain ⟨rfl, _⟩ := tryUsd_some hr
    obtain rfl := tryYieldTo_some ho
    obtain ⟨rfl, _⟩ := tryMulDivFloor_some hu
    obtain ⟨rfl, _⟩ := tryMulDivFloor_some hout
    obtain ⟨rfl, _⟩ := tryUsd_some hl
    exact ite_eq_left ⟨hlive, hw.1, hw.2.1, hk, hw.2.2, hS, hcl, hout0, tryMinCr_some hcr⟩
  | syncEpoch =>
    simp only [tryStep, State.trySyncEpoch, Option.bind_eq_bind, Option.bind_eq_some_iff,
      require_eq_some] at h
    obtain ⟨_, ht, _, hlive, _, hr, h⟩ := h
    obtain ⟨rfl, _⟩ := tryUsd_some ht
    obtain ⟨rfl, _⟩ := tryUsd_some hr
    refine (ite_eq_left hlive).trans (congrArg some ?_)
    simp only [State.epoch]
    split
    · rename_i h0
      rw [ite_eq_left (show s.usd s.weusd < s.nav from h0)] at h; exact Option.some.inj h
    · rename_i h0
      rw [ite_eq_right (show ¬ s.usd s.weusd < s.nav from h0)] at h
      simp only [Option.bind_eq_some_iff, Prod.exists, fit_eq_some, Option.some.injEq] at h
      obtain ⟨paid, mark, hp, _, ⟨_, rfl⟩, rfl⟩ := h
      have hp := tryPayable_some hp
      simp only [State.rate, State.total, ← hp]
  | transferSenior u to k =>
    simp only [tryStep, State.tryTransferSenior, Option.bind_eq_bind, Option.bind_eq_some_iff,
      require_eq_some] at h
    obtain ⟨_, hk, _, _, _, _, _, ⟨hown, hu, hto⟩, h⟩ := h
    refine (ite_eq_left ⟨hk, hown, hu, hto⟩).trans ?_
    split at h
    · rename_i e
      subst e
      rw [← h]
      refine congrArg some ?_
      rw [moveOf_self hown]
    · rename_i hne
      simp only [Option.bind_eq_some_iff, fit_eq_some, Option.some.injEq] at h
      obtain ⟨_, ⟨_, rfl⟩, rfl⟩ := h
      simp only [moveOf, upd_other (Ne.symm hne)]
  | transferJunior u to k =>
    simp only [tryStep, State.tryTransferJunior, Option.bind_eq_bind, Option.bind_eq_some_iff,
      require_eq_some, fit_eq_some, Option.some.injEq] at h
    obtain ⟨_, hg, _, ⟨_, rfl⟩, rfl⟩ := h
    exact ite_eq_left hg
  | send | donate | wrap | unwrap | reprice => exact h

/-! ## The claim stays in proportion to the collateral

sUSD's claim, at the price sUSD was last paid at, is never worth more than five times the vault's
weUSD. That is far from tight (at ordinary prices 115% cover makes it less than once), but it holds
from launch on for any prices and any trades, and it is what keeps every product small. -/

def Bounded (s : State) : Prop := s.nav * weusdUnit ≤ 5 * s.weusd * s.mark

/-- A payment raises the claim by a smaller part than the mark. -/
theorem settle_ratio {s : State} (hm : 0 < s.mark) (d : Nat) :
    (s.settle d).nav * s.mark ≤ s.nav * (s.settle d).mark := by
  rcases settle_spec hm d with e | ⟨_, hlt, _, hnav, _⟩
  · rw [e]; exact Nat.le_refl _
  rw [hnav, yieldTo_of_lt hm hlt]
  have h := Nat.div_mul_le_self (s.nav * ((s.settle d).mark - s.mark) * yieldShareBps)
    (s.mark * bpsDenominator)
  obtain ⟨D, hD⟩ : ∃ D, (s.settle d).mark = s.mark + D :=
    ⟨(s.settle d).mark - s.mark, by omega⟩
  rw [hD, Nat.add_sub_cancel_left] at h ⊢
  generalize s.nav * D * yieldShareBps / (s.mark * bpsDenominator) = y at *
  rw [Nat.add_mul, Nat.mul_add]
  simp only [yieldShareBps, bpsDenominator] at h
  have h' : y * s.mark * 10000 ≤ s.nav * D * 6500 := by
    rwa [← Nat.mul_assoc] at h
  omega

theorem Bounded.settle {s : State} (hm : 0 < s.mark) (h : Bounded s) (d : Nat) :
    Bounded (s.settle d) := by
  have h1 := settle_ratio hm d
  unfold Bounded at *
  rw [settle_weusd]
  generalize (s.settle d).nav = n' at *
  generalize (s.settle d).mark = m' at *
  refine Nat.le_of_mul_le_mul_right (c := s.mark) ?_ hm
  calc n' * weusdUnit * s.mark = n' * s.mark * weusdUnit := by grind
    _ ≤ s.nav * m' * weusdUnit := Nat.mul_le_mul_right _ h1
    _ = s.nav * weusdUnit * m' := by grind
    _ ≤ 5 * s.weusd * s.mark * m' := Nat.mul_le_mul_right _ h
    _ = 5 * s.weusd * m' * s.mark := by grind

/-- What sUSD is owed for a rise, from below. -/
theorem lt_yieldTo {s : State} {r : Nat} (hm : 0 < s.mark) (hr : s.mark < r) :
    s.nav * (r - s.mark) * 13 < (s.yieldTo r + 1) * s.mark * 20 := by
  have h := Nat.lt_mul_of_div_lt (Nat.lt_succ_self
    (s.nav * (r - s.mark) * yieldShareBps / (s.mark * bpsDenominator)))
    (Nat.mul_pos hm (by decide))
  rw [← yieldTo_of_lt hm hr] at h
  simp only [yieldShareBps, bpsDenominator, Nat.succ_eq_add_one] at h
  rw [← Nat.mul_assoc] at h
  omega

/-- A price at which nothing is owed is not far above the mark. -/
theorem nothing_owed_is_near {s : State} (hm : 0 < s.mark) (hn : s.nav ≠ 0) (h : s.owed = 0) :
    s.rate + 1 ≤ 5 * s.mark := by
  rcases Nat.lt_or_ge s.mark s.rate with hr | hr
  · have h1 := lt_yieldTo hm hr
    rw [show s.yieldTo s.rate = 0 from h] at h1
    have h2 : 1 * (s.rate - s.mark) ≤ s.nav * (s.rate - s.mark) :=
      Nat.mul_le_mul_right _ (by omega)
    omega
  · omega

theorem Initial.bounded {c : Config} {s : State} (h : Initial c s) : Bounded s := by
  have h1 := Coverage.at_price (s := s) h.priced (X := s.nav) (Y := s.weusd) h.covered
  have h2 := Nat.mul_le_mul_left (400 * s.weusd)
    (show s.rate + 1 ≤ 2 * s.mark by have := h.mark; have := h.mark_pos; omega)
  unfold Bounded
  have e : 400 * s.weusd * (2 * s.mark) = 800 * (s.weusd * s.mark) := by grind
  have e' : 460 * s.nav * weusdUnit = 460 * (s.nav * weusdUnit) := by grind
  have e'' : 5 * s.weusd * s.mark = 5 * (s.weusd * s.mark) := by grind
  omega

theorem Bounded.more {s : State} (h : Bounded s) (x : Nat) :
    s.nav * weusdUnit ≤ 5 * (s.weusd + x) * s.mark :=
  Nat.le_trans h (Nat.mul_le_mul_right _ (Nat.mul_le_mul_left _ (Nat.le_add_right _ _)))

/-- An xBASKET exit that passes its own check leaves the claim in proportion, even if sUSD is still
owed a large gain. -/
theorem Bounded.junior_exit {s : State} (hp : 0 < s.eusdShares) (hm : 0 < s.mark) {w : Nat}
    (hcr : (s.nav + s.owed) * minCrBps ≤ s.usd w * bpsDenominator) :
    s.nav * weusdUnit ≤ 5 * w * s.mark := by
  have h1 := Coverage.at_price hp hcr
  rcases Nat.eq_zero_or_pos s.nav with h0 | hn
  · rw [h0, Nat.zero_mul]; exact Nat.zero_le _
  rcases Nat.lt_or_ge s.mark s.rate with hr | hr
  · have h2 := lt_yieldTo hm hr
    rw [show s.yieldTo s.rate = s.owed from rfl] at h2
    obtain ⟨D, hD⟩ : ∃ D, s.rate = s.mark + D := ⟨s.rate - s.mark, by omega⟩
    rw [hD] at h1 hr
    rw [hD, Nat.add_sub_cancel_left] at h2
    generalize s.owed = o at *
    generalize s.nav = n at *
    generalize s.mark = m at *
    generalize weusdUnit = U at *
    have h3 : n * (m + D) * 13 ≤ (n + o) * m * 40 := by
      have g : 1 * m ≤ n * m := Nat.mul_le_mul_right _ hn
      have e1 : n * (m + D) * 13 = n * m * 13 + n * D * 13 := by grind
      have e2 : (n + o) * m * 40 = n * m * 40 + o * m * 40 := by grind
      have e3 : (o + 1) * m * 20 = o * m * 20 + 1 * m * 20 := by grind
      omega
    refine Nat.le_of_mul_le_mul_right (c := 5980 * (m + D)) ?_ (by omega)
    have g1 := Nat.mul_le_mul_right (460 * U) h3
    have g2 := Nat.mul_le_mul_right (40 * m) h1
    have g3 : 400 * w * (m + D + 1) * (40 * m) ≤ 400 * w * (m + D) * (60 * m) := by
      have : (m + D + 1) * (40 * m) ≤ (m + D) * (60 * m) := by
        have : (m + D + 1) * 2 ≤ (m + D) * 3 := by omega
        have := Nat.mul_le_mul_right (20 * m) this
        grind
      have := Nat.mul_le_mul_left (400 * w) this
      grind
    have g4 : 24000 * (w * m * (m + D)) ≤ 29900 * (w * m * (m + D)) :=
      Nat.mul_le_mul_right _ (by decide)
    grind
  · have h2 := Nat.mul_le_mul_left (400 * w) (show s.rate + 1 ≤ 2 * s.mark by omega)
    have h3 := Nat.mul_le_mul_right weusdUnit
      (Nat.mul_le_mul_left 460 (Nat.le_add_right s.nav s.owed))
    have e : 400 * w * (2 * s.mark) = 800 * (w * s.mark) := by grind
    have e' : 460 * s.nav * weusdUnit = 460 * (s.nav * weusdUnit) := by grind
    have e'' : 5 * w * s.mark = 5 * (w * s.mark) := by grind
    omega

/-- **The claim stays in proportion**, whatever the price does and whatever people trade. -/
theorem step_bounded {c : Config} (hc : c.Valid) {s s' : State} {op : Op} (h : Inv c s)
    (hb : Bounded s) (hs : step c s op = some s') : Bounded s' := by
  have hm := h.mark_pos
  have hset := fun d => Bounded.settle hm hb d
  cases op with
  | mintSenior u x =>
    simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, _, _, hn, _, _, howed, hcr, _⟩, rfl⟩ := hs
    have hp := (h.settle 0).price_pos
    have hm' := (h.settle 0).mark_pos
    generalize s.settle 0 = t at *
    have h1 := Coverage.at_price hp (Nat.le_trans hcr
      (Nat.mul_le_mul_right _ (Losses.usd_add_le hp t.weusd x)))
    have h2 := Nat.mul_le_mul_left (400 * (t.weusd + x)) (nothing_owed_is_near hm' hn howed)
    show (t.nav + t.usd x) * weusdUnit ≤ 5 * (t.weusd + x) * t.mark
    have e : 400 * (t.weusd + x) * (5 * t.mark) = 2000 * ((t.weusd + x) * t.mark) := by grind
    have e' : 460 * (t.nav + t.usd x) * weusdUnit = 460 * ((t.nav + t.usd x) * weusdUnit) := by
      grind
    have e'' : 5 * (t.weusd + x) * t.mark = 5 * ((t.weusd + x) * t.mark) := by grind
    omega
  | redeemSenior u k to =>
    simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    have hS := h.settleIfLive.shares_pos hc
    have ht : Bounded s.settleIfLive := by
      rcases settleIfLive_cases s with e | e <;> rw [e]
      · exact hb
      · exact hset 0
    generalize s.settleIfLive = t at *
    have h1 := Coverage.senior_exit_weusd (t := t) hS (k := k)
    show (t.nav - mulDivCeil t.nav k t.shares) * weusdUnit ≤ 5 * (t.weusd - t.exitPays k) * t.mark
    rcases Nat.eq_zero_or_pos t.nav with h0 | hn
    · rw [h0, Nat.zero_sub, Nat.zero_mul]; exact Nat.zero_le _
    unfold Bounded at ht
    generalize t.nav - mulDivCeil t.nav k t.shares = n' at *
    generalize t.weusd - t.exitPays k = w' at *
    refine Nat.le_of_mul_le_mul_right (c := t.nav) ?_ hn
    calc n' * weusdUnit * t.nav = n' * (t.nav * weusdUnit) := by grind
      _ ≤ n' * (5 * t.weusd * t.mark) := Nat.mul_le_mul_left _ ht
      _ = 5 * t.mark * (t.weusd * n') := by grind
      _ ≤ 5 * t.mark * (w' * t.nav) := Nat.mul_le_mul_left _ h1
      _ = 5 * w' * t.mark * t.nav := by grind
  | mintJunior u x =>
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact (hset x).more x
  | redeemJunior u k to =>
    simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, _, _, _, _, _, _, hcr⟩, rfl⟩ := hs
    exact Bounded.junior_exit (h.settle 0).price_pos (h.settle 0).mark_pos hcr
  | syncEpoch =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    rw [epoch_eq_settle hm]; exact hset 0
  | donate u x =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact hb.more x
  | transferSenior _ _ _ | transferJunior _ _ _ | send _ _ _ | wrap _ _ | unwrap _ _
  | reprice _ _ _ =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact hb

theorem bounded_from_launch {c : Config} {s₀ s : State} {ops : List Op} (h : Initial c s₀)
    (hr : run c s₀ ops = some s) : Bounded s := by
  obtain ⟨hc, hi⟩ := h.inv
  exact (run_induct (ok := fun _ => True) (P := fun _ t => Inv c t ∧ Bounded t)
    (fun _ _ _ _ _ ⟨hi, hb⟩ hs => ⟨step_inv hi hs, step_bounded hc hi hb hs⟩)
    ops [] s₀ s (fun _ _ => trivial) ⟨hi, h.bounded⟩ hr).2

/-! ## What cannot overflow -/

theorem thenDo {α β : Type} {o : Option α} {f : α → Option β} {a : α} {r : Option β}
    (h : o = some a) (h' : f a = r) : (o >>= f) = r := by rw [h]; exact h'

theorem require_eq {p : Prop} [Decidable p] (h : p) : require p = some () := ite_eq_left h

theorem fit_eq {n : Nat} (h : n < i128Limit) : fit n = some n := ite_eq_left h
theorem fit256_eq {n : Nat} (h : n < u256Limit) : fit256 n = some n := ite_eq_left h

theorem product_fits {a b : Nat} (ha : a < i128Limit) (hb : b < i128Limit) :
    a * b < u256Limit := by
  have := u256_never_overflows ha hb (d := 1) (by decide); omega

/-- A part `a ≤ d` of `b` is never more than `b`. -/
theorem floor_le_right {a b d : Nat} (h : a ≤ d) : mulDivFloor a b d ≤ b := by
  rw [mulDivFloor, Nat.mul_comm]; exact floor_le_self h

theorem tryMulDivFloor_eq {a b d : Nat} (ha : a < i128Limit) (hb : b < i128Limit) (hd : 0 < d)
    (h : mulDivFloor a b d < i128Limit) : tryMulDivFloor a b d = some (mulDivFloor a b d) :=
  thenDo (fit256_eq (product_fits ha hb))
    ((ite_eq_right (show ¬ d = 0 by omega)).trans (fit_eq h))

theorem tryMulDivCeil_eq {a b d : Nat} (ha : a < i128Limit) (hb : b < i128Limit) (hd : 0 < d)
    (hd' : d < i128Limit) (h : mulDivCeil a b d < i128Limit) :
    tryMulDivCeil a b d = some (mulDivCeil a b d) :=
  (ite_eq_right (show ¬ d = 0 by omega)).trans <|
    thenDo (fit256_eq (product_fits ha hb)) <|
    thenDo (fit256_eq (u256_never_overflows ha hb hd')) (fit_eq h)

theorem tryMulBpsDivFloor_eq {a b d : Nat} (ha : a < i128Limit) (hb : b < i128Limit) (hd : 0 < d)
    (hd' : d < i128Limit) (hq : a * b / d < i128Limit) :
    tryMulBpsDivFloor a b yieldShareBps d = some (mulBpsDivFloor a b yieldShareBps d) := by
  have hr : a * b % d < d := Nat.mod_lt _ hd
  have hs : mulDivFloor (a * b % d) yieldShareBps d ≤ yieldShareBps :=
    floor_le_right (Nat.le_of_lt hr)
  have hy : yieldShareBps < i128Limit := by decide
  have e3 : a * b / d * yieldShareBps + mulDivFloor (a * b % d) yieldShareBps d < u256Limit := by
    simp only [i128Limit, u256Limit, yieldShareBps] at *; omega
  have e4 : (a * b / d * yieldShareBps + mulDivFloor (a * b % d) yieldShareBps d) / bpsDenominator
      < i128Limit := by
    simp only [i128Limit, yieldShareBps, bpsDenominator] at *; omega
  exact thenDo (fit256_eq (product_fits ha hb)) <|
    (ite_eq_right (show ¬ d = 0 by omega)).trans <|
    thenDo (fit_eq (Nat.lt_trans hr hd')) <|
    thenDo (tryMulDivFloor_eq (Nat.lt_trans hr hd') hy hd (Nat.lt_of_le_of_lt hs hy)) <|
    thenDo (fit_eq hq) <| thenDo (fit256_eq (product_fits hq hy)) <|
    thenDo (fit256_eq e3) (fit_eq e4)

/-- The numbers the contracts store fit in an `i128`, and eUSD's value does five times over. -/
structure Fits (s : State) : Prop where
  value : 5 * s.eusdNav < i128Limit
  eusdShares : s.eusdShares < i128Limit
  nav : s.nav < i128Limit
  shares : s.shares < i128Limit
  mark : s.mark < i128Limit
  supply : s.supply < i128Limit

/-- Every weUSD has an eUSD share behind it, and there is a whole weUSD's worth of them. eUSD sees
to both: `System.weusd_is_backed`. -/
structure Backed (c : Config) (s : State) : Prop where
  weusd : sumTo c.users s.wallet + s.weusd ≤ s.eusdShares
  unit : weusdUnit ≤ s.eusdShares

/-- What the lemmas below need of a state. -/
structure Ready (c : Config) (s : State) : Prop where
  inv : Inv c s
  bounded : Bounded s
  fits : Fits s
  backed : Backed c s

section
variable {c : Config} {s : State}

theorem Ready.wallet_le (h : Ready c s) {u : Nat} (hu : u < c.users) :
    s.wallet u + s.weusd ≤ s.eusdShares := by
  have := le_sumTo s.wallet hu; have := h.backed.weusd; omega

theorem Ready.weusd_le (h : Ready c s) : s.weusd ≤ s.eusdShares := by
  have := h.backed.weusd; omega

theorem Ready.usd_le (_ : Ready c s) {x : Nat} (hx : x ≤ s.eusdShares) : s.usd x ≤ s.eusdNav :=
  floor_le_right hx

theorem Ready.usd (h : Ready c s) {x : Nat} (hx : x ≤ s.eusdShares) :
    s.tryUsd x = some (s.usd x) := by
  have := h.fits.value; have := h.fits.eusdShares; have := h.usd_le hx
  exact tryMulDivFloor_eq (by omega) (by omega) h.inv.price_pos
    (show s.usd x < i128Limit by omega)

theorem Ready.total (h : Ready c s) : s.tryTotal = some s.total := h.usd h.weusd_le
theorem Ready.total_le (h : Ready c s) : s.total ≤ s.eusdNav := h.usd_le h.weusd_le
theorem Ready.rate (h : Ready c s) : s.tryUsd weusdUnit = some s.rate := h.usd h.backed.unit
theorem Ready.rate_le (h : Ready c s) : s.rate ≤ s.eusdNav := h.usd_le h.backed.unit

/-- However far the price has risen, the claim times the rise is within reach of eUSD's value. -/
theorem Ready.grown (h : Ready c s) : s.nav * s.rate ≤ 5 * s.eusdNav * s.mark := by
  have h1 : s.rate * s.eusdShares ≤ weusdUnit * s.eusdNav := floor_mul_le _ _ _
  refine Nat.le_of_mul_le_mul_right (c := s.eusdShares) ?_ h.inv.price_pos
  calc s.nav * s.rate * s.eusdShares = s.nav * (s.rate * s.eusdShares) := Nat.mul_assoc _ _ _
    _ ≤ s.nav * (weusdUnit * s.eusdNav) := Nat.mul_le_mul_left _ h1
    _ = s.nav * weusdUnit * s.eusdNav := (Nat.mul_assoc _ _ _).symm
    _ ≤ 5 * s.weusd * s.mark * s.eusdNav := Nat.mul_le_mul_right _ h.bounded
    _ ≤ 5 * s.eusdShares * s.mark * s.eusdNav :=
      Nat.mul_le_mul_right _ (Nat.mul_le_mul_right _ (Nat.mul_le_mul_left _ h.weusd_le))
    _ = 5 * s.eusdNav * s.mark * s.eusdShares := by grind

theorem Ready.yieldTo (h : Ready c s) {r : Nat} (hr : r ≤ s.rate) :
    s.tryYieldTo r = some (s.yieldTo r) := by
  have := h.rate_le; have := h.fits.value
  unfold State.tryYieldTo State.yieldTo
  split
  · rfl
  refine tryMulBpsDivFloor_eq h.fits.nav (by omega) h.inv.mark_pos h.fits.mark
    (Nat.lt_of_le_of_lt (m := 5 * s.eusdNav) ?_ h.fits.value)
  refine Nat.div_le_of_le_mul ?_
  rw [Nat.mul_comm s.mark]
  exact Nat.le_trans (Nat.mul_le_mul_left _ (by omega)) h.grown

theorem payable_room (hm : 0 < s.mark) (rate backing : Nat) :
    s.nav + (s.payable rate backing).1 ≤ max s.nav backing := by
  have hceil : mulDivFloor backing bpsDenominator minCrBps ≤ backing := floor_le_self (by decide)
  simp only [State.payable]
  split
  · exact Nat.le_max_left _ _
  split
  · simp only; omega
  rename_i hroom
  have hcut := cut_yield_le_room hm (Nat.lt_of_not_le hroom)
  split
  · exact Nat.le_max_left _ _
  · simp only; omega

theorem Ready.payable (h : Ready c s) {backing : Nat} (hb : backing ≤ s.eusdNav) :
    s.tryPayable s.rate backing = some (s.payable s.rate backing) := by
  have hv := h.fits.value; have hr := h.rate_le
  have hceil : mulDivFloor backing bpsDenominator minCrBps ≤ backing := floor_le_self (by decide)
  refine thenDo (h.yieldTo (Nat.le_refl _)) <|
    thenDo (tryMulDivFloor_eq (by omega) (by decide) (by decide) (by omega)) ?_
  simp only [State.payable]
  split
  · rfl
  rename_i h0
  split
  · rfl
  rename_i hroom
  have hlt : s.mark < s.rate := by
    refine Nat.lt_of_not_le fun h => h0 (.inl ?_)
    simp [State.yieldTo, h]
  have hrise : mulDivFloor (s.rate - s.mark)
      (mulDivFloor backing bpsDenominator minCrBps - s.nav) (s.yieldTo s.rate)
        ≤ s.rate - s.mark := floor_le_self (by omega)
  refine thenDo (tryMulDivFloor_eq (by omega) (by omega) (by omega) (by omega)) <|
    thenDo (fit_eq (by omega)) <| thenDo (h.yieldTo (by omega)) ?_
  split <;> rfl

/-- The checked settlement is the model's, for any deposit that somebody can make. -/
theorem Ready.trySettle (h : Ready c s) {d : Nat} (hd : s.weusd + d ≤ s.eusdShares) :
    s.trySettle s.total d = some (s.settle d) := by
  have hv := h.fits.value; have hn := h.fits.nav
  have hb : s.total + s.usd d ≤ s.eusdNav :=
    Nat.le_trans (Losses.usd_add_le h.inv.price_pos _ _) (h.usd_le hd)
  have hu : s.tryDeposit d = some (s.usd d) := by
    unfold State.tryDeposit
    split
    · exact h.usd (by omega)
    · obtain rfl : d = 0 := by omega
      rw [usd_zero]
  have hroom := payable_room h.inv.mark_pos s.rate (s.total + s.usd d)
  refine thenDo hu <| thenDo (fit_eq (by omega)) <| thenDo h.rate <| thenDo (h.payable hb) ?_
  simp only [State.settle]
  split
  · rename_i h0; rw [payable_zero h0]; rfl
  · exact thenDo (fit_eq (by omega)) rfl

theorem Ready.settle (h : Ready c s) {d : Nat} (hd : s.weusd + d ≤ s.eusdShares) :
    Ready c (s.settle d) where
  inv := h.inv.settle d
  bounded := h.bounded.settle h.inv.mark_pos d
  fits := by
    have hv := h.fits.value; have hn := h.fits.nav; have hr := h.rate_le
    have hb : s.total + s.usd d ≤ s.eusdNav :=
      Nat.le_trans (Losses.usd_add_le h.inv.price_pos _ _) (h.usd_le hd)
    have hroom : (s.settle d).nav ≤ max s.nav (s.total + s.usd d) :=
      payable_room h.inv.mark_pos s.rate _
    refine ⟨hv, h.fits.eusdShares, by omega, h.fits.shares, ?_, h.fits.supply⟩
    rcases settle_spec h.inv.mark_pos d with e | ⟨_, _, hle, _⟩
    · rw [e]; exact h.fits.mark
    · omega
  backed := ⟨h.backed.weusd, h.backed.unit⟩

theorem Ready.settleIfLive (h : Ready c s) : Ready c s.settleIfLive ∧
    s.trySettleIfLive s.total = some s.settleIfLive := by
  unfold State.settleIfLive State.trySettleIfLive
  split
  · exact ⟨h.settle h.weusd_le, h.trySettle h.weusd_le⟩
  · exact ⟨h, rfl⟩

theorem tryMinCr_eq {total nav : Nat} (ht : total < i128Limit) (hn : nav < i128Limit)
    (h : nav * minCrBps ≤ total * bpsDenominator) : tryMinCr total nav = some () :=
  thenDo (fit256_eq (product_fits ht (by decide))) <|
    thenDo (fit256_eq (product_fits hn (by decide))) (require_eq h)

end

/-- **Only a deposit can overflow, and only if its result is too large to store.** Every other call
that the model accepts goes through with the contracts' checked arithmetic, whatever the price has
done. The numbers in question are the total of sUSD shares and the supply of xBASKET. -/
theorem only_a_large_deposit_overflows {c : Config} (hc : c.Valid) {s s' : State} {op : Op}
    (h : Ready c s) (hs : step c s op = some s') (hshares : s'.shares < i128Limit)
    (hsupply : s'.supply < i128Limit) : tryStep c s op = some s' := by
  have hv := h.fits.value
  have hS := h.fits.eusdShares
  have hw := h.weusd_le
  have ht := h.total_le
  have after := step_inv h.inv hs
  cases op with
  | mintSenior u x =>
    simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨hlive, hu, hx, hxw, hn, hnt, husd, howed, hcr, hout⟩, rfl⟩ := hs
    have hwal := h.wallet_le hu
    have t := h.settle (d := 0) hw
    have hd : s.total + s.usd x ≤ s.eusdNav :=
      Nat.le_trans (Losses.usd_add_le h.inv.price_pos _ _)
        (h.usd_le (show s.weusd + x ≤ s.eusdShares by
          have : x ≤ s.wallet u := hxw
          omega))
    have hmine := t.inv.holder_le hu
    have e1 := h.total
    have e2 := h.trySettle (d := 0) hw
    generalize hte : s.settle 0 = t' at *
    have hq : t'.eusdShares = s.eusdShares ∧ t'.weusd = s.weusd ∧ t'.wallet = s.wallet ∧
        t'.total = s.total ∧ t'.usd x = s.usd x ∧ t'.eusdNav = s.eusdNav := by
      subst hte; exact ⟨rfl, rfl, rfl, rfl, rfl, rfl⟩
    obtain ⟨q1, q2, q3, q4, q5, q6⟩ := hq
    rw [← q4] at e1 e2 hd
    rw [← q5] at hd
    rw [q3] at hxw
    have f1 := t.fits.shares
    have f2 := t.fits.nav
    have hshares : t'.shares + mulDivFloor (t'.usd x) t'.shares t'.nav < i128Limit := hshares
    have hev : mulDivFloor (mulDivFloor (t'.usd x) t'.shares t'.nav) (t'.nav + t'.usd x)
        (t'.shares + mulDivFloor (t'.usd x) t'.shares t'.nav) ≤ t'.nav + t'.usd x :=
      floor_le_right (Nat.le_add_left _ _)
    exact thenDo e1 <| thenDo (require_eq hlive) <| thenDo e2 <| thenDo (require_eq hx) <|
      thenDo (require_eq ⟨hn, hnt⟩) <| thenDo (t.usd (by omega)) <| thenDo (require_eq husd) <|
      thenDo t.rate <| thenDo (t.yieldTo (Nat.le_refl _)) <| thenDo (require_eq howed) <|
      thenDo (fit_eq (by omega)) <| thenDo (fit_eq (by omega)) <|
      thenDo (tryMinCr_eq (by omega) (by omega) hcr) <|
      thenDo (tryMulDivFloor_eq (by omega) f1 (by omega) (by omega)) <|
      thenDo (require_eq hout) <| thenDo (fit_eq (by omega)) <|
      thenDo (require_eq ⟨hu, by rw [q3]; exact hxw⟩) <| thenDo (fit_eq (by omega)) <|
      thenDo (fit_eq hshares) <|
      thenDo (tryMulDivFloor_eq (by omega) (by omega) (by omega) (by omega)) rfl
  | redeemSenior u k to =>
    simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨hu, hto, hk, hown, hkS, hworth, hout⟩, rfl⟩ := hs
    have hwal := h.wallet_le hto
    obtain ⟨t, e2⟩ := h.settleIfLive
    have e1 := h.total
    obtain ⟨q1, _, q2⟩ := settleIfLive_ledgers s
    have q3 : s.settleIfLive.total = s.total := by
      rcases settleIfLive_cases s with e | e <;> rw [e]; rfl
    generalize s.settleIfLive = t' at *
    rw [← q3] at e1 e2 ht
    have f1 := t.fits.shares
    have f2 := t.fits.nav
    have g1 := shown_le_total hkS
    have g2 := exitPays_le_weusd hkS
    have g3 : t'.worth ≤ t'.total := Nat.min_le_right _ _
    have g4 : 0 < t'.shares := t.inv.shares_pos hc
    have g5 : mulDivCeil t'.nav k t'.shares ≤ t'.nav :=
      (ceil_le_iff g4).2 (Nat.mul_le_mul_left _ hkS)
    exact thenDo e1 <| thenDo e2 <| thenDo (require_eq hk) <|
      thenDo (require_eq ⟨hu, hto, hown, hkS⟩) <| thenDo (require_eq hworth) <|
      thenDo (tryMulDivFloor_eq (b := t'.worth) (by omega) (by omega) g4
        (show t'.shown k < i128Limit by omega)) <|
      thenDo (tryMulDivFloor_eq (b := t'.shown k) (by omega) (by omega) (by omega)
        (show t'.exitPays k < i128Limit by omega)) <|
      thenDo (require_eq hout) <|
      thenDo (tryMulDivCeil_eq f2 (by omega) g4 f1 (by omega)) <|
      thenDo (fit_eq (show t'.wallet to + t'.exitPays k < i128Limit by rw [q2]; omega)) rfl
  | mintJunior u x =>
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨hlive, hu, hx, hxw, hj, husd, hout⟩, rfl⟩ := hs
    have hwal := h.wallet_le hu
    have hxw' : x ≤ s.wallet u := hxw
    have hd : s.weusd + x ≤ s.eusdShares := by omega
    have t := h.settle hd
    have e2 := h.trySettle hd
    have hmine := Trades.junior_holder_le t.inv hu
    have g1 : (s.settle x).usd x ≤ s.eusdNav := h.usd_le (by omega)
    have g2 : (s.settle x).juniorNav ≤ s.total := Nat.sub_le _ _
    have f1 := t.fits.supply
    have hsupply : (s.settle x).supply + mulDivFloor ((s.settle x).usd x) (s.settle x).supply
        (s.settle x).juniorNav < i128Limit := hsupply
    exact thenDo h.total <| thenDo (require_eq hlive) <| thenDo e2 <| thenDo (require_eq hx) <|
      thenDo (require_eq hj) <| thenDo (t.usd (show x ≤ s.eusdShares by omega)) <|
      thenDo (require_eq husd) <|
      thenDo (tryMulDivFloor_eq (d := (s.settle x).juniorNav) (by omega) f1 (by omega)
        (by omega)) <|
      thenDo (require_eq hout) <| thenDo (require_eq ⟨hu, hxw⟩) <|
      thenDo (fit_eq (show s.weusd + x < i128Limit by omega)) <| thenDo (fit_eq hsupply) <|
      thenDo (fit_eq (by omega)) rfl
  | redeemJunior u k to =>
    simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨hlive, hu, hto, hk, hown, hkS, hcl, hout, hcr⟩, rfl⟩ := hs
    have hwal := h.wallet_le hto
    have t := h.settle (d := 0) hw
    have e2 := h.trySettle (d := 0) hw
    have f1 := t.fits.supply
    have hcl' : (s.settle 0).nav + (s.settle 0).owed < s.total := hcl
    have g1 : mulDivFloor ((s.settle 0).total - ((s.settle 0).nav + (s.settle 0).owed)) k
        (s.settle 0).supply ≤ s.total :=
      Nat.le_trans (floor_le_self hkS) (Nat.sub_le _ _)
    have g2 : (s.settle 0).weusdFor (mulDivFloor ((s.settle 0).total
        - ((s.settle 0).nav + (s.settle 0).owed)) k (s.settle 0).supply) ≤ s.weusd :=
      floor_le_self g1
    have g3 : ∀ y, (s.settle 0).usd (s.weusd - y) ≤ s.eusdNav := fun y => h.usd_le (by omega)
    exact thenDo h.total <| thenDo (require_eq hlive) <| thenDo e2 <| thenDo (require_eq hk) <|
      thenDo t.rate <| thenDo (t.yieldTo (Nat.le_refl _)) <|
      thenDo (fit_eq (show (s.settle 0).nav + (s.settle 0).owed < i128Limit by omega)) <|
      thenDo (require_eq hcl) <| thenDo (require_eq hkS) <|
      thenDo (tryMulDivFloor_eq (Nat.lt_of_le_of_lt (Nat.sub_le _ _)
        (show s.total < i128Limit by omega)) (by omega) (by omega)
        (Nat.lt_of_le_of_lt g1 (by omega))) <|
      thenDo (tryMulDivFloor_eq (show s.weusd < i128Limit by omega)
        (Nat.lt_of_le_of_lt g1 (by omega)) (show 0 < s.total by omega)
        (Nat.lt_of_le_of_lt g2 (by omega))) <|
      thenDo (require_eq hout) <|
      thenDo (t.usd (show s.weusd - _ ≤ s.eusdShares by omega)) <|
      thenDo (tryMinCr_eq (Nat.lt_of_le_of_lt (g3 _) (by omega))
        (show (s.settle 0).nav + (s.settle 0).owed < i128Limit by omega) hcr) <|
      thenDo (require_eq ⟨hu, hto, hown⟩) <|
      thenDo (fit_eq (Nat.lt_of_le_of_lt (Nat.add_le_add_left g2 (s.wallet to)) (by omega))) rfl
  | syncEpoch =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨hlive, rfl⟩ := hs
    have hn := h.fits.nav
    have hroom := payable_room h.inv.mark_pos s.rate s.total
    refine thenDo h.total <| thenDo (require_eq hlive) <| thenDo h.rate ?_
    simp only [State.epoch]
    split
    · rfl
    · exact thenDo (h.payable ht) <| thenDo (fit_eq (by omega)) rfl
  | transferSenior u to k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨hk, hown, hu, hto⟩, rfl⟩ := hs
    have f1 := h.fits.shares
    have g1 := h.inv.holder_le hu
    have g2 : s.worth ≤ s.total := Nat.min_le_right _ _
    have g3 := shown_le_total (s := s) (k := k) (by omega)
    refine thenDo (require_eq hk) <| thenDo h.total <|
      thenDo (tryMulDivFloor_eq (b := s.worth) (by omega) (by omega) (by omega)
        (show s.shown k < i128Limit by omega)) <|
      thenDo (require_eq ⟨hown, hu, hto⟩) ?_
    by_cases e : u = to
    · subst e
      refine (ite_eq_left rfl).trans ?_
      rw [moveOf_self hown]
    · have g4 := after.holder_le hto
      simp only [moveOf, upd_same, upd_other (Ne.symm e)] at g4 ⊢
      exact (ite_eq_right e).trans <| thenDo (fit_eq (by omega)) rfl
  | transferJunior u to k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨hg, rfl⟩ := hs
    have f1 := h.fits.supply
    have g1 := Trades.junior_holder_le after hg.2.2
    simp only [moveOf, upd_same] at g1
    exact thenDo (require_eq hg) <| thenDo (fit_eq (by omega)) rfl
  | send | donate | wrap | unwrap | reprice => exact hs

/-- **Leaving never overflows, and neither does anything else but a deposit**: such a call does
exactly what the model says, and is refused exactly when the model refuses it. -/
theorem only_deposits_can_overflow {c : Config} (hc : c.Valid) {s : State} {op : Op}
    (h : Ready c s) (hop : ∀ u x, op ≠ .mintSenior u x ∧ op ≠ .mintJunior u x) :
    tryStep c s op = step c s op := by
  cases hs : step c s op with
  | none =>
    cases ht : tryStep c s op with
    | none => rfl
    | some s' => rw [an_overflow_only_refuses ht] at hs; cases hs
  | some s' =>
    have f1 := h.fits.shares
    have f2 := h.fits.supply
    have key : s'.shares ≤ s.shares ∧ s'.supply ≤ s.supply := by
      cases op with
      | mintSenior u x => exact absurd rfl (hop u x).1
      | mintJunior u x => exact absurd rfl (hop u x).2
      | redeemSenior u k to =>
        simp only [step, State.redeemSenior, Option.ite_none_right_eq_some,
          Option.some.injEq] at hs
        obtain ⟨_, rfl⟩ := hs
        rcases settleIfLive_cases s with e | e <;> rw [e] <;>
          exact ⟨Nat.sub_le _ _, Nat.le_refl _⟩
      | redeemJunior u k to =>
        simp only [step, State.redeemJunior, Option.ite_none_right_eq_some,
          Option.some.injEq] at hs
        obtain ⟨_, rfl⟩ := hs
        exact ⟨Nat.le_refl _, Nat.sub_le _ _⟩
      | syncEpoch =>
        simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
        obtain ⟨_, rfl⟩ := hs
        simp only [State.epoch]; split <;> exact ⟨Nat.le_refl _, Nat.le_refl _⟩
      | transferSenior | transferJunior | send | donate | wrap | unwrap | reprice =>
        simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
        obtain ⟨_, rfl⟩ := hs
        exact ⟨Nat.le_refl _, Nat.le_refl _⟩
    exact only_a_large_deposit_overflows hc h hs (by omega) (by omega)

/-- `exit_is_always_open` with checked arithmetic. -/
theorem exit_never_overflows {c : Config} {s : State} (hc : c.Valid) (h : Ready c s) {u k to : Nat}
    (hu : u < c.users) (hto : to < c.users) (hk : 0 < k) (hown : k ≤ s.susd u)
    (hsome : s.exitPays k ≠ 0) :
    ∃ s', tryStep c s (.redeemSenior u k to) = some s' ∧
      s'.wallet to = s.wallet to + s.settleIfLive.exitPays k := by
  obtain ⟨s', hs, hpaid, _⟩ := exit_is_always_open h.inv hu hto hk hown hsome
  exact ⟨s', by rw [only_deposits_can_overflow hc h fun _ _ => ⟨Op.noConfusion, Op.noConfusion⟩, hs], hpaid⟩

/-- sUSD's shares stay within twice the million for each stroop of its claim that they start at, up
to a redemption for every other stroop of the seed. That is 250 million redemptions at least. -/
theorem shares_from_launch {c : Config} {s₀ s : State} {ops : List Op} (h : Initial c s₀)
    (hr : run c s₀ ops = some s) (hred : 2 * redemptions ops ≤ s₀.nav) :
    s.shares ≤ 2 * sharesPerStroop * s.nav := by
  obtain ⟨hc, hi⟩ := h.inv
  have h1 := claim_never_falls hc hi hr
  have hL := hc.lockedSenior_pos
  have hS := (run_inv hi hr).shares_pos hc
  have hn : 0 < s₀.nav := Nat.lt_of_lt_of_le (by decide) h.seed_size
  have e0 : s₀.shares = c.lockedSenior := h.lockedSenior.symm
  have h2 : (s₀.nav : Rat) / c.lockedSenior
      ≤ (s.nav * c.lockedSenior + redemptions ops * s.shares) / (s.shares * c.lockedSenior) := by
    have q1 := cast_pos hL
    have q2 := cast_pos hS
    have : (s.nav * c.lockedSenior + redemptions ops * s.shares : Rat) / (s.shares * c.lockedSenior)
        = s.nav / s.shares + redemptions ops / c.lockedSenior := by grind
    rw [this]; simpa only [State.claim, e0] using h1
  rw [frac_le_frac (cast_pos hL) (by exact_mod_cast Nat.mul_pos hS hL)] at h2
  have h3 : s₀.nav * (s.shares * c.lockedSenior)
      ≤ (s.nav * c.lockedSenior + redemptions ops * s.shares) * c.lockedSenior := by
    exact_mod_cast h2
  rw [← Nat.mul_assoc] at h3
  have h4 := Nat.le_of_mul_le_mul_right h3 hL
  have h5 := Nat.mul_le_mul_right s.shares hred
  have hLn : c.lockedSenior = s₀.nav * sharesPerStroop := by
    rw [h.lockedSenior, h.shares]
  rw [hLn] at h4
  refine Nat.le_of_mul_le_mul_left (c := s₀.nav) ?_ hn
  have : s₀.nav * (2 * sharesPerStroop * s.nav) = 2 * (s.nav * (s₀.nav * sharesPerStroop)) := by
    grind
  have e5 : 2 * redemptions ops * s.shares = 2 * (redemptions ops * s.shares) := by grind
  omega

/-- **An sUSD deposit cannot overflow either**, from launch on, while eUSD is worth less than
$8 × 10^24 and there have been fewer redemptions than half the seed has stroops. -/
theorem susd_deposits_never_overflow {c : Config} {s₀ s s' : State} {ops : List Op}
    (h : Initial c s₀) (hr : run c s₀ ops = some s) (hred : 2 * redemptions ops ≤ s₀.nav)
    (hf : Fits s) (hk : Backed c s) (hv : 2 * sharesPerStroop * s.eusdNav < i128Limit) {u x : Nat}
    (hs : step c s (.mintSenior u x) = some s') :
    tryStep c s (.mintSenior u x) = some s' := by
  obtain ⟨hc, hi⟩ := h.inv
  have ready : Ready c s := ⟨run_inv hi hr, bounded_from_launch h hr, hf, hk⟩
  have h1 := senior_mint_leaves_115_percent ready.inv hs
  have h2 : s'.shares ≤ 2 * sharesPerStroop * s'.nav := by
    refine shares_from_launch (ops := ops ++ [.mintSenior u x]) h ?_ ?_
    · rw [Coverage.run_append, hr]; simp [run, hs]
    · simpa [redemptions, List.countP_append, Op.isRedeemSenior] using hred
  have h3 : s'.total ≤ s.eusdNav ∧ s'.supply = s.supply := by
    have hs := hs
    simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hu, _, hxw, _⟩, rfl⟩ := hs
    have hxw : x ≤ s.wallet u := hxw
    have := ready.wallet_le hu
    exact ⟨ready.usd_le (show s.weusd + x ≤ s.eusdShares by omega), rfl⟩
  have h4 : s'.nav ≤ s.eusdNav := by
    simp only [minCrBps, bpsDenominator] at h1; omega
  have h5 := Nat.mul_le_mul_left (2 * sharesPerStroop) h4
  exact only_a_large_deposit_overflows hc ready hs (by omega) (by rw [h3.2]; exact hf.supply)

/-! ## Nominal amounts -/

theorem tryDebit_some {s : State} {owned amount k : Nat} (h : s.tryDebit owned amount = some k) :
    s.debit owned amount = some k := by
  simp only [State.tryDebit, Option.bind_eq_bind, Option.bind_eq_some_iff, require_eq_some] at h
  obtain ⟨_, ht, _, ha, _, hw, _, hd, _, hle, h⟩ := h
  obtain ⟨rfl, _⟩ := tryUsd_some ht
  obtain ⟨rfl, _⟩ := tryMulDivFloor_some hd
  have hw : s.worth ≠ 0 := hw
  have hle : amount ≤ s.shown owned := hle
  refine (ite_eq_right (by omega)).trans <| (ite_eq_right (by omega)).trans ?_
  split
  · rename_i e
    rw [ite_eq_left (show amount = mulDivFloor owned (min s.nav (s.usd s.weusd)) s.shares from e)]
      at h
    exact h
  · rename_i e
    rw [ite_eq_right
      (show ¬ amount = mulDivFloor owned (min s.nav (s.usd s.weusd)) s.shares from e)] at h
    rw [(tryMulDivCeil_some h).1]; rfl

theorem Ready.debit {c : Config} (hc : c.Valid) {s : State} (h : Ready c s) {owned amount : Nat}
    (hown : owned ≤ s.shares) : s.tryDebit owned amount = s.debit owned amount := by
  cases hd : s.debit owned amount with
  | none =>
    cases ht : s.tryDebit owned amount with
    | none => rfl
    | some k => rw [tryDebit_some ht] at hd; cases hd
  | some k =>
    have hle := debit_le_owned hc h.inv hd
    have hv := h.fits.value
    have ht := h.total_le
    have f1 := h.fits.shares
    have hS := h.inv.shares_pos hc
    have g1 : s.worth ≤ s.total := Nat.min_le_right _ _
    have g2 := shown_le_total hown
    simp only [State.debit] at hd
    split at hd
    · cases hd
    rename_i h0
    split at hd
    · cases hd
    rename_i hlt
    refine thenDo h.total <| thenDo (require_eq (by omega)) <|
      thenDo (require_eq (show s.worth ≠ 0 by omega)) <|
      thenDo (tryMulDivFloor_eq (b := s.worth) (by omega) (by omega) hS
        (show s.shown owned < i128Limit by omega)) <|
      thenDo (require_eq (show amount ≤ s.shown owned by omega)) ?_
    split at hd
    · rename_i e; exact (ite_eq_left e).trans hd
    · rename_i e
      refine (ite_eq_right e).trans ?_
      cases hd
      exact tryMulDivCeil_eq (d := s.worth) (by omega) f1 (by omega) (by omega) (by omega)

/-- **Asking for an amount of sUSD instead of shares never overflows either.** The checked
arithmetic of `redeem_senior_amount`, `transfer` and `transfer_from` finds the same shares. -/
theorem amounts_never_overflow {c : Config} (hc : c.Valid) {s : State} (h : Ready c s)
    {u : Nat} (hu : u < c.users) (amount to : Nat) :
    s.tryRedeemAmountOp u amount to = s.redeemAmountOp u amount to ∧
      s.tryTransferAmountOp u to amount = s.transferAmountOp u to amount := by
  obtain ⟨t, e⟩ := h.settleIfLive
  have g1 := h.inv.holder_le hu
  have g2 := t.inv.holder_le hu
  obtain ⟨_, q, _⟩ := settleIfLive_ledgers s
  rw [q] at g2
  refine ⟨?_, ?_⟩
  · refine thenDo h.total <| thenDo e ?_
    rw [t.debit hc (by omega)]; rfl
  · simp only [State.tryTransferAmountOp, State.transferAmountOp, h.debit hc (by omega : s.susd u ≤ _)]

end Elastic.Tranche

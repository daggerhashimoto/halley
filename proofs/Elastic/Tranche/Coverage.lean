import Elastic.Tranche.Trades
import Elastic.Tranche.Payouts
import Elastic.Tranche.Losses
/-!
# sUSD's gains are paid

Trades must leave sUSD as well covered as a payout must, so nobody can thin the collateral to hold
a gain back. What rounding can hold back is the last step of the price: one stroop per weUSD.
-/
namespace Elastic.Tranche

/-- The collateral covers sUSD's claim at 115%, with one weUSD valued a stroop above the price sUSD
was last paid at. The price itself may be anywhere. -/
def Covered (s : State) : Prop :=
  s.nav * minCrBps * weusdUnit ≤ s.weusd * (s.mark + 1) * bpsDenominator

/-- A claim covered at 115% now is covered with one weUSD a stroop above its price. -/
theorem Coverage.at_price {s : State} (hp : 0 < s.eusdShares) {X Y : Nat}
    (h : X * minCrBps ≤ s.usd Y * bpsDenominator) :
    460 * X * weusdUnit ≤ 400 * Y * (s.rate + 1) := by
  have h1 : s.usd Y * s.eusdShares ≤ Y * s.eusdNav := floor_mul_le _ _ _
  have h2 : weusdUnit * s.eusdNav < s.rate * s.eusdShares + s.eusdShares := lt_floor_mul hp
  have h0 : 23 * X ≤ 20 * s.usd Y := by simp only [minCrBps, bpsDenominator] at h; omega
  generalize weusdUnit = U at *
  generalize s.rate = r at *
  generalize s.usd Y = V at *
  refine Nat.le_of_mul_le_mul_right (c := s.eusdShares) ?_ hp
  have g1 := Nat.mul_le_mul_right (20 * U * s.eusdShares) h0
  have g2 := Nat.mul_le_mul_left (400 * U) h1
  have g3 := Nat.mul_le_mul_left (400 * Y) (Nat.le_of_lt h2)
  grind

/-- `initialize` leaves sUSD covered. -/
theorem Initial.isCovered {c : Config} {s : State} (h : Initial c s) : Covered s := by
  have h1 := Coverage.at_price h.priced (Y := s.weusd) h.covered
  rw [← h.mark] at h1
  simp only [Covered, minCrBps, bpsDenominator]
  generalize weusdUnit = U at *
  have : 25 * (460 * s.nav * U) ≤ 25 * (400 * s.weusd * (s.mark + 1)) := Nat.mul_le_mul_left _ h1
  grind

/-- The gain from the mark to `x`, rounded down to a stroop. -/
theorem Coverage.yield_bounds {s : State} (hm : 0 < s.mark) {x : Nat} (hx : s.mark ≤ x) :
    20 * s.mark * s.yieldTo x ≤ 13 * s.nav * (x - s.mark) ∧
      13 * s.nav * (x - s.mark) < 20 * s.mark * (s.yieldTo x + 1) := by
  rcases Nat.eq_or_lt_of_le hx with e | hlt
  · rw [← e, yieldTo_mark, Nat.sub_self]; exact ⟨by omega, by omega⟩
  · rw [yieldTo_of_lt hm hlt]
    have hd : 0 < s.mark * bpsDenominator := Nat.mul_pos hm (by decide)
    have h1 := Nat.div_mul_le_self (s.nav * (x - s.mark) * yieldShareBps) (s.mark * bpsDenominator)
    have h2 := Nat.lt_div_mul_add (a := s.nav * (x - s.mark) * yieldShareBps) hd
    generalize s.nav * (x - s.mark) * yieldShareBps / (s.mark * bpsDenominator) = y at *
    simp only [yieldShareBps, bpsDenominator] at h1 h2
    generalize x - s.mark = j at *
    constructor
    · have : 500 * (20 * s.mark * y) ≤ 500 * (13 * s.nav * j) := by grind
      omega
    · have : 500 * (13 * s.nav * j) < 500 * (20 * s.mark * (y + 1)) := by grind
      omega

/-- What one step can leave unpaid: 0.65 stroops in every `mark` of sUSD's claim. With one weUSD at
$1 that is $0.000000065 per dollar of sUSD. -/
theorem one_step_is_small {s : State} (hm : 0 < s.mark) (h : s.rate ≤ s.mark + 1) :
    20 * s.mark * s.owed ≤ 13 * s.nav := by
  have h1 := (Coverage.yield_bounds hm (Nat.le_max_left s.mark s.rate)).1
  have h2 : 13 * s.nav * (max s.mark s.rate - s.mark) ≤ 13 * s.nav * 1 :=
    Nat.mul_le_mul_left _ (by omega)
  have h3 : s.owed = s.yieldTo (max s.mark s.rate) := by
    rcases Nat.le_total s.rate s.mark with hle | hle
    · rw [Nat.max_eq_left hle, yieldTo_mark]; simp [State.owed, State.yieldTo, hle]
    · rw [Nat.max_eq_right hle]; rfl
  rw [← h3] at h1
  omega

/-! ## Rounding -/

/-- What rounding in an xBASKET exit can leave uncovered, in 460ths of a stroop of sUSD's claim.
At a mark of 3 to 13 stroops one step of the price is a large part of it, so there the slack is a
part of the claim: at most 11/460. -/
def Coverage.slack (m n : Nat) : Nat :=
  if m = 2 then 0 else if m < 14 then (14 - m) * n else if 13 * n < 60 * m then 64 else 0

/-- `slack` case by case. -/
theorem Coverage.slack_cases (m n : Nat) :
    (m = 2 ∧ Coverage.slack m n = 0) ∨ (m ≠ 2 ∧ m < 14 ∧ Coverage.slack m n = (14 - m) * n) ∨
      (14 ≤ m ∧ 13 * n < 60 * m ∧ Coverage.slack m n = 64) ∨
      (14 ≤ m ∧ 60 * m ≤ 13 * n ∧ Coverage.slack m n = 0) := by
  unfold Coverage.slack; grind

/-- A payment for `j` steps adds less to the claim than those steps add to the cover. -/
theorem Coverage.raise_arith {m n j y : Nat} (hm : 2 ≤ m) (hn : 4 * m + 1000 ≤ n) (hj : 0 < j)
    (hy : 20 * m * y ≤ 13 * n * j) :
    460 * y * (m + 1) + Coverage.slack m n * (m + j + 1) ≤ 460 * n * j := by
  have h1 : n ≤ n * j := Nat.le_mul_of_pos_right _ hj
  have h2 : (4 * m + 1000) * j ≤ n * j := Nat.mul_le_mul_right _ hn
  have h3 : m ≤ m * j := Nat.le_mul_of_pos_right _ hj
  have e1 : 20 * m * y = 20 * (m * y) := by grind
  have e2 : 13 * n * j = 13 * (n * j) := by grind
  have e3 : 460 * y * (m + 1) = 460 * (m * y) + 460 * y := by grind
  have e4 : 460 * n * j = 460 * (n * j) := by grind
  have e5 : (4 * m + 1000) * j = 4 * (m * j) + 1000 * j := by grind
  rw [e1, e2] at hy; rw [e5] at h2; rw [e3, e4]
  rcases Coverage.slack_cases m n with ⟨rfl, h⟩ | ⟨_, _, h⟩ | ⟨h14, _, h⟩ | ⟨h14, _, h⟩ <;> rw [h]
  · omega
  · have e6 : (14 - m) * n * (m + j + 1) = (14 - m) * (n * j) + (14 - m) * (m + 1) * n := by grind
    have : m = 3 ∨ m = 4 ∨ m = 5 ∨ m = 6 ∨ m = 7 ∨ m = 8 ∨ m = 9 ∨ m = 10 ∨ m = 11 ∨ m = 12 ∨
      m = 13 := by omega
    rw [e6]
    rcases this with rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl <;> omega
  all_goals
    have h4 : 14 * y ≤ m * y := Nat.mul_le_mul_right _ h14
    omega

/-- So it leaves sUSD covered exactly. -/
theorem Coverage.raise {U W m n j y : Nat} (hm : 2 ≤ m) (hn : 4 * m + 1000 ≤ n) (hj : 0 < j)
    (hy : 20 * m * y ≤ 13 * n * j)
    (h : 460 * n * U ≤ 400 * W * (m + 1) + Coverage.slack m n * U) :
    460 * (n + y) * U ≤ 400 * W * (m + j + 1) := by
  have hk := Nat.mul_le_mul_right U (Coverage.raise_arith hm hn hj hy)
  have h' := Nat.mul_le_mul_right (m + j + 1) h
  generalize Coverage.slack m n = σ at *
  refine Nat.le_of_mul_le_mul_right (c := m + 1) ?_ (by omega)
  grind

/-- The collateral's value, from the cover at the mark and the price. -/
theorem Coverage.price_arith {U W N S T m n r σ : Nat}
    (h : 460 * n * U ≤ 400 * W * (m + 1) + σ * U) (hT : W * N < (T + 1) * S) (hr : r * S ≤ U * N)
    (hσ : σ ≤ 460 * n) :
    460 * n * r < 400 * (T + 1) * (m + 1) + σ * r := by
  obtain ⟨q, hq⟩ := Nat.exists_eq_add_of_le hσ
  have h1 : q * U ≤ 400 * W * (m + 1) := by rw [hq] at h; grind
  suffices q * r < 400 * (T + 1) * (m + 1) by rw [hq]; grind
  refine Nat.lt_of_mul_lt_mul_right (a := S) ?_
  have h2 := Nat.mul_le_mul_right N h1
  have h3 := Nat.mul_le_mul_left q hr
  have h4 := (Nat.mul_lt_mul_left (a := 400 * (m + 1)) (by omega)).2 hT
  grind

/-- All but the last of `j + 1` steps fit into the room for a payment. -/
theorem Coverage.room_arith {m n j T o R : Nat} (hm : 2 ≤ m) (hn : 4 * m + 1000 ≤ n) (hj : 0 < j)
    (hp : 460 * n * (m + j + 1) < 400 * (T + 1) * (m + 1) + Coverage.slack m n * (m + j + 1))
    (ho : 20 * m * o ≤ 13 * n * (j + 1)) (hR : 20 * T ≤ 23 * (R + n) + 22) :
    j * o ≤ (j + 1) * R := by
  have h0 : 400 * (T + 1) * (m + 1) ≤ (460 * R + 460 * n + 840) * (m + 1) :=
    Nat.mul_le_mul_right _ (by omega)
  have h1 : 460 * (n * j) < 460 * (m * R) + 460 * R + 840 * (m + 1)
      + Coverage.slack m n * (m + j + 1) := by grind
  have small : m < 14 → m = 2 ∨ m = 3 ∨ m = 4 ∨ m = 5 ∨ m = 6 ∨ m = 7 ∨ m = 8 ∨ m = 9 ∨ m = 10 ∨
    m = 11 ∨ m = 12 ∨ m = 13 := by omega
  have hσ : m < 14 ∧ Coverage.slack m n * (m + j + 1) ≤ (14 - m) * (n * j + (m + 1) * n) ∧
      (m = 2 → Coverage.slack m n * (m + j + 1) = 0) ∨
      14 ≤ m ∧ Coverage.slack m n * (m + j + 1) ≤ 64 * (m + j + 1) := by
    rcases Coverage.slack_cases m n with ⟨a, e⟩ | ⟨a, b, e⟩ | ⟨a, _, e⟩ | ⟨a, _, e⟩ <;> rw [e]
    · exact .inl ⟨by omega, by omega, by omega⟩
    · exact .inl ⟨b, by grind, by omega⟩
    · exact .inr ⟨a, Nat.le_refl _⟩
    · exact .inr ⟨a, by omega⟩
  generalize Coverage.slack m n * (m + j + 1) = σ at *
  refine Nat.le_of_not_lt fun hlt => ?_
  by_cases hj1 : j = 1
  · subst hj1
    have ho : 20 * (m * o) ≤ 26 * n := by grind
    have h2 : m * (2 * R + 1) ≤ m * o := Nat.mul_le_mul_left _ (by omega)
    have e2 : m * (2 * R + 1) = 2 * (m * R) + m := by grind
    rw [e2] at h2
    rcases hσ with ⟨hs, h, h'⟩ | ⟨hs, h⟩
    · rcases small hs with rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl <;>
        omega
    · have h3 : 14 * R ≤ m * R := Nat.mul_le_mul_right _ hs
      rcases Nat.lt_or_ge R 3 with hr | hr
      · have : R = 0 ∨ R = 1 ∨ R = 2 := by omega
        rcases this with rfl | rfl | rfl <;> omega
      · have h4 : m * 3 ≤ m * R := Nat.mul_le_mul_left _ hr
        omega
  · have key : 20 * (m * R) < 13 * (n * j) := by
      refine Nat.lt_of_not_le fun h => Nat.not_le_of_lt hlt ?_
      refine Nat.le_of_mul_le_mul_left (c := 20 * m) ?_ (by omega)
      have h5 := Nat.mul_le_mul_right (j + 1) h
      have h6 := Nat.mul_le_mul_right j ho
      grind
    have h2 : n * 2 ≤ n * j := Nat.mul_le_mul_left _ (by omega)
    have h3 : 1000 * j ≤ n * j := Nat.mul_le_mul_right _ (Nat.le_trans (Nat.le_add_left _ _) hn)
    rcases hσ with ⟨hs, h, h'⟩ | ⟨hs, h⟩
    · rcases small hs with rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl <;>
        omega
    · have h4 : 14 * R ≤ m * R := Nat.mul_le_mul_right _ hs
      omega

/-- What `j` paid steps gain in cover outweighs the rounding an exit can use. From a mark of two
stroops this takes at least twelve steps; `exit_arith` does the shorter rises. -/
theorem Coverage.gap_arith {m n j y o o' d : Nat} (hm : 2 ≤ m) (hn : 4 * (m + j) + 1000 ≤ n)
    (hj : 0 < j) (h2 : m = 2 → 12 ≤ j)
    (hy : 20 * m * y ≤ 13 * n * j) (hy' : 13 * n * j < 20 * m * (y + 1))
    (ho : 20 * m * o ≤ 13 * n * (j + 1)) (ho₁ : 20 * (m + j) * o' ≤ 13 * (n + y))
    (ho₂ : 13 * (n + y) < 20 * (m + j) * (o' + 1))
    (hd : 20 * d + 23 * (y + o') ≤ 23 * o + 19) :
    400 * d * (m + 1) + Coverage.slack m n * (m + j + 1) + 460 * y * (m + 1)
      ≤ 460 * n * j + Coverage.slack (m + j) (n + y) * (m + 1) := by
  -- the products as atoms
  have a1 : 20 * (m * y) ≤ 13 * (n * j) := by grind
  have a2 : 13 * (n * j) < 20 * (m * y) + 20 * m := by grind
  have a3 : 20 * (m * o) ≤ 13 * (n * j) + 13 * n := by grind
  have a4 : 20 * (m * o') + 20 * (j * o') ≤ 13 * n + 13 * y := by grind
  have a5 : 13 * n + 13 * y < 20 * (m * o') + 20 * (j * o') + 20 * m + 20 * j := by grind
  have a6 : 20 * (d * m) + 23 * (m * y) + 23 * (m * o') ≤ 23 * (m * o) + 19 * m := by
    have := Nat.mul_le_mul_left m hd; grind
  have n1 : n ≤ n * j := Nat.le_mul_of_pos_right _ hj
  have n2 : 4 * (m * j) + 4 * (j * j) + 1000 * j ≤ n * j := by
    have := Nat.mul_le_mul_right j hn; grind
  have n3 : j ≤ j * j := Nat.le_mul_of_pos_right _ hj
  -- o' is at most 0.65 n / m
  have b1 : 20 * (m * o') ≤ 13 * n := by
    refine Nat.le_of_mul_le_mul_right (c := m + j) ?_ (by omega)
    have h1 := Nat.mul_le_mul_left m ho₁
    have h2 : m * y ≤ n * j := by omega
    grind
  have b2 : 20 * (m * (j * o')) ≤ 13 * (n * j) := by
    have := Nat.mul_le_mul_right j b1; grind
  -- and at least 0.42 n / m, less one
  have b3 : 169 * n < 400 * (m * o') + 400 * m := by
    refine Nat.lt_of_mul_lt_mul_right (a := m + j) ?_
    have h1 := Nat.mul_lt_mul_of_pos_left ho₂ (show 0 < 20 * m by omega)
    have h2 := Nat.mul_le_mul_left m (show 1000 ≤ n by omega)
    grind
  suffices 400 * (d * m) + 400 * d + Coverage.slack m n * (m + j + 1) + 460 * (m * y) + 460 * y
      ≤ 460 * (n * j) + Coverage.slack (m + j) (n + y) * (m + 1) by grind
  have hσ' := Coverage.slack_cases (m + j) (n + y)
  have hσ := Coverage.slack_cases m n
  generalize Coverage.slack (m + j) (n + y) = σ' at *
  generalize Coverage.slack m n = σ at *
  clear hy hy' ho ho₁ ho₂
  rcases Nat.lt_or_ge m 14 with hs | hs
  · have e : σ * (m + j + 1) = 0 ∧ m = 2 ∨
        m ≠ 2 ∧ σ * (m + j + 1) = (14 - m) * (n * j + (m + 1) * n) := by
      rcases hσ with ⟨a, e⟩ | ⟨a, _, e⟩ | ⟨_, _⟩ | ⟨_, _⟩
      · exact .inl ⟨by rw [e, Nat.zero_mul], a⟩
      · exact .inr ⟨a, by rw [e]; grind⟩
      all_goals omega
    have : m = 2 ∨ m = 3 ∨ m = 4 ∨ m = 5 ∨ m = 6 ∨ m = 7 ∨ m = 8 ∨ m = 9 ∨ m = 10 ∨ m = 11 ∨
      m = 12 ∨ m = 13 := by omega
    generalize σ * (m + j + 1) = ρ at *
    clear hσ
    rcases this with rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl
    · rcases (by omega : j = 12 ∨ j = 13 ∨ 14 ≤ j) with rfl | rfl | hj
      · omega
      · omega
      · have n4 : n * 14 ≤ n * j := Nat.mul_le_mul_left _ hj
        omega
    · rcases (by omega : j = 1 ∨ j = 2 ∨ j = 3 ∨ 4 ≤ j) with rfl | rfl | rfl | hj
      · have : σ' = 10 * (n + y) := by omega
        omega
      · omega
      · omega
      · have n4 : n * 4 ≤ n * j := Nat.mul_le_mul_left _ hj
        omega
    · rcases (by omega : j = 1 ∨ 2 ≤ j) with rfl | hj
      · have : σ' = 9 * (n + y) := by omega
        omega
      · have n4 : n * 2 ≤ n * j := Nat.mul_le_mul_left _ hj
        omega
    all_goals omega
  · have c1 : 14 * (j * o') ≤ m * (j * o') := Nat.mul_le_mul_right _ hs
    have c2 : 14 * o ≤ m * o := Nat.mul_le_mul_right _ hs
    have c3 : 14 * d ≤ d * m := by rw [Nat.mul_comm d]; exact Nat.mul_le_mul_right _ hs
    by_cases hj1 : j = 1
    · subst hj1
      -- far above the price the bounds suffice; below, there are few cases
      rw [Nat.one_mul] at a4 a5
      by_cases hfar : 8 * m ≤ n
      · have : σ = 0 := by omega
        subst this; omega
      · have hy4 : y < 6 := Nat.lt_of_not_le fun h => by
          have := Nat.mul_le_mul_left m h; omega
        have ho4 : o' < 6 := Nat.lt_of_not_le fun h => by
          have := Nat.mul_le_mul_left m h; omega
        have hσ₁ : 13 * n < 60 * m ∧ σ = 64 ∨ 60 * m ≤ 13 * n ∧ σ = 0 := by omega
        have hσ₂ : 13 * (n + y) < 60 * (m + 1) ∧ σ' = 64 ∨
            60 * (m + 1) ≤ 13 * (n + y) ∧ σ' = 0 := by omega
        have ho : o ≤ y + o' + 2 := Nat.le_of_not_lt fun h => by
          have : m * (y + o' + 3) ≤ m * o := Nat.mul_le_mul_left m h
          have e : m * (y + o' + 3) = m * y + m * o' + 3 * m := by grind
          omega
        have hd' : d = 0 ∨ (d = 1 ∨ d = 2) ∧ m * (y + o' + 1) ≤ m * o ∨
            d = 3 ∧ m * (y + o' + 2) ≤ m * o := by
          rcases (by omega : d = 0 ∨ (d = 1 ∨ d = 2) ∧ y + o' + 1 ≤ o ∨ d = 3 ∧ y + o' + 2 ≤ o)
            with h | ⟨h, h'⟩ | ⟨h, h'⟩
          · exact .inl h
          · exact .inr (.inl ⟨h, Nat.mul_le_mul_left m h'⟩)
          · exact .inr (.inr ⟨h, Nat.mul_le_mul_left m h'⟩)
        clear hσ hσ' b1 b2 b3 n1 n2 n3 c1 c2 c3 h2 hm hj hd ho a6
        have : y = 0 ∨ y = 1 ∨ y = 2 ∨ y = 3 ∨ y = 4 ∨ y = 5 := by omega
        have : o' = 0 ∨ o' = 1 ∨ o' = 2 ∨ o' = 3 ∨ o' = 4 ∨ o' = 5 := by omega
        rcases ‹y = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl | rfl <;>
          rcases ‹o' = 0 ∨ _› with rfl | rfl | rfl | rfl | rfl | rfl <;>
          first
          | (exfalso; omega)
          | (rcases hd' with rfl | ⟨rfl | rfl, _⟩ | ⟨rfl, _⟩ <;>
              rcases hσ₁ with ⟨_, rfl⟩ | ⟨_, rfl⟩ <;>
              rcases hσ₂ with ⟨_, rfl⟩ | ⟨_, rfl⟩ <;> omega)
    · have n4 : n * 2 ≤ n * j := Nat.mul_le_mul_left _ (by omega)
      have : σ ≤ 64 := by omega
      have : σ * (m + j + 1) ≤ 64 * (m + j + 1) := Nat.mul_le_mul_right _ this
      omega

/-- The same with the values before and after the exit. -/
theorem Coverage.exit_arith {m n j y o o' T T' : Nat} (hm : 2 ≤ m) (hn : 4 * (m + j) + 1000 ≤ n)
    (hj : 0 < j) (hy : 20 * m * y ≤ 13 * n * j) (hy' : 13 * n * j < 20 * m * (y + 1))
    (ho : 20 * m * o ≤ 13 * n * (j + 1)) (ho₁ : 20 * (m + j) * o' ≤ 13 * (n + y))
    (ho₂ : 13 * (n + y) < 20 * (m + j) * (o' + 1))
    (hp : 460 * n * (m + j + 1) < 400 * (T + 1) * (m + 1) + Coverage.slack m n * (m + j + 1))
    (hT : 20 * T < 23 * (n + o)) (hT' : 23 * (n + y + o') ≤ 20 * T') (hle : T' ≤ T) :
    460 * (n + y) * (T + 1) * (m + 1) + Coverage.slack m n * T' * (m + j + 1)
      ≤ 460 * n * T' * (m + j + 1) + Coverage.slack (m + j) (n + y) * (T + 1) * (m + 1) := by
  by_cases h21 : m = 2 ∧ j < 12
  · obtain ⟨rfl, hj'⟩ := h21
    have e1 : Coverage.slack 2 n = 0 := rfl
    have e2 : Coverage.slack (2 + j) (n + y) = (12 - j) * (n + y) := by
      rcases Coverage.slack_cases (2 + j) (n + y) with ⟨_, _⟩ | ⟨_, _, e⟩ | ⟨_, _⟩ | ⟨_, _⟩ <;>
        first | omega | (rw [e]; congr 1; omega)
    rw [e1, e2]
    -- the values before and after, against the claims
    have f1 : (460 * j + 1219) * (n + y) ≤ 400 * (j + 2) * T' + 460 * (j + 2) := by
      have := Nat.mul_le_mul_left (20 * (2 + j)) hT'
      grind
    have f2 : 800 * (T + 1) ≤ (299 * j + 1219) * n + 760 := by grind
    have hq : n ≤ n + y := Nat.le_add_right _ _
    generalize n + y = q at *
    generalize T + 1 = V at *
    have g1 := Nat.mul_le_mul_left n f1
    have g2 := Nat.mul_le_mul_left q f2
    have g3 : 1000 * q ≤ n * q := Nat.mul_le_mul_right _ (by omega)
    have g4 : n * 1000 ≤ n * q := Nat.mul_le_mul_left _ (by omega)
    suffices 1380 * (q * V) ≤ 460 * (j + 3) * (n * T') + 3 * (12 - j) * (q * V) by grind
    have g1 : (460 * j + 1219) * (n * q) ≤ 400 * (j + 2) * (n * T') + 460 * (j + 2) * n := by grind
    have g2 : 800 * (q * V) ≤ (299 * j + 1219) * (n * q) + 760 * q := by grind
    have : j = 1 ∨ j = 2 ∨ j = 3 ∨ j = 4 ∨ j = 5 ∨ j = 6 ∨ j = 7 ∨ j = 8 ∨ j = 9 ∨ j = 10 ∨
      j = 11 := by omega
    rcases this with rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl <;> omega
  · obtain ⟨d, hd⟩ := Nat.exists_eq_add_of_le (Nat.le_succ_of_le hle)
    have hG := Coverage.gap_arith (d := d) hm hn hj (by omega) hy hy' ho ho₁ ho₂ (by omega)
    have h1 := Nat.mul_le_mul_right (T + 1) hG
    have h2 := Nat.mul_le_mul_left d (Nat.le_of_lt hp)
    generalize Coverage.slack m n = σ at *
    generalize Coverage.slack (m + j) (n + y) = σ' at *
    have hd : T + 1 = T' + d := hd
    have e : σ * (m + j + 1) * (T + 1) = σ * T' * (m + j + 1) + d * (σ * (m + j + 1)) := by
      rw [hd]; grind
    have e' : 460 * n * T' * (m + j + 1) + d * (460 * n * (m + j + 1))
        = 460 * n * (T + 1) * (m + j + 1) := by
      rw [hd]; grind
    grind


/-! ## One settlement, one exit -/

/-- sUSD is covered up to `slack`. Unlike `Covered`, trades keep this. -/
def Coverage.Near (s : State) : Prop :=
  460 * s.nav * weusdUnit
    ≤ 400 * s.weusd * (s.mark + 1) + Coverage.slack s.mark s.nav * weusdUnit

/-- A settlement that pays leaves sUSD covered exactly. -/
theorem Coverage.settle_exact {s : State} (hn : Coverage.Near s) (hm : 2 ≤ s.mark)
    (hbig : 4 * s.mark + 1000 ≤ s.nav) (d : Nat) :
    s.settle d = s ∨
      460 * (s.settle d).nav * weusdUnit ≤ 400 * s.weusd * ((s.settle d).mark + 1) := by
  rcases settle_spec (by omega : 0 < s.mark) d with e | ⟨_, hlt, _, hnav, _⟩
  · exact .inl e
  · refine .inr ?_
    have hy := (Coverage.yield_bounds (by omega) (Nat.le_of_lt hlt)).1
    rw [hnav]
    generalize (s.settle d).mark = x at *
    obtain ⟨j, rfl⟩ := Nat.exists_eq_add_of_lt hlt
    exact Coverage.raise (j := j + 1) hm hbig (by omega)
      (by rwa [show s.mark + j + 1 - s.mark = j + 1 by omega] at hy) hn

/-- Settling keeps sUSD covered up to `slack`. -/
theorem Coverage.Near.settle {s : State} (hn : Coverage.Near s) (hm : 2 ≤ s.mark)
    (hbig : 4 * s.mark + 1000 ≤ s.nav) (d : Nat) : Coverage.Near (s.settle d) := by
  rcases Coverage.settle_exact hn hm hbig d with e | e
  · rw [e]; exact hn
  · exact Nat.le_trans e (Nat.le_add_right _ _)

/-- The least the collateral can be worth at the current price. -/
theorem Coverage.price_floor {s : State} (hp : 0 < s.eusdShares) (hn : Coverage.Near s)
    (hbig : 1000 ≤ s.nav) :
    460 * s.nav * s.rate
      < 400 * (s.total + 1) * (s.mark + 1) + Coverage.slack s.mark s.nav * s.rate := by
  refine Coverage.price_arith (S := s.eusdShares) (N := s.eusdNav) hn ?_ (floor_mul_le _ _ _) ?_
  · have := lt_floor_mul (a := s.weusd) (b := s.eusdNav) hp
    rw [Nat.succ_mul]; exact this
  · rcases Coverage.slack_cases s.mark s.nav with ⟨_, e⟩ | ⟨_, _, e⟩ | ⟨_, _, e⟩ | ⟨_, _, e⟩ <;>
      rw [e] <;> first | omega | exact Nat.mul_le_mul_right _ (by omega)

/-- **Whoever trades first, sUSD is paid** for the whole rise but its last stroop. -/
theorem Coverage.settle_pays {s : State} (hp : 0 < s.eusdShares) (hn : Coverage.Near s)
    (hm : 2 ≤ s.mark) (hbig : 4 * s.mark + 1000 ≤ s.nav) (d : Nat) :
    s.rate ≤ (s.settle d).mark + 1 := by
  have hm0 : 0 < s.mark := by omega
  rcases Nat.lt_or_ge (s.mark + 1) s.rate with hlt | hle
  · obtain ⟨j, hj⟩ := Nat.exists_eq_add_of_lt hlt
    have hj : s.rate = s.mark + (j + 1) + 1 := by omega
    have hfl := Coverage.price_floor hp hn (by omega)
    obtain ⟨ho, ho'⟩ := Coverage.yield_bounds hm0 (x := s.rate) (by omega)
    have hk : s.rate - s.mark = j + 1 + 1 := by omega
    rw [hk] at ho ho'
    have hopos : s.yieldTo s.rate ≠ 0 := fun e => by rw [e] at ho'; grind
    have hR : 20 * (s.total + s.usd d)
        ≤ 23 * (mulDivFloor (s.total + s.usd d) bpsDenominator minCrBps - s.nav + s.nav) + 22 := by
      simp only [mulDivFloor, bpsDenominator, minCrBps]; omega
    have key := Coverage.room_arith (j := j + 1) hm hbig (by omega) (T := s.total + s.usd d)
      (by
        rw [hj] at hfl
        refine Nat.lt_of_lt_of_le hfl (Nat.add_le_add_right (Nat.mul_le_mul_right _ ?_) _)
        omega) ho hR
    simp only [State.settle, State.payable]
    generalize mulDivFloor (s.total + s.usd d) bpsDenominator minCrBps - s.nav = R at *
    have hRpos : R ≠ 0 := fun e => by
      rw [e, Nat.mul_zero] at key
      exact Nat.mul_ne_zero (Nat.succ_ne_zero j) hopos (Nat.le_zero.1 key)
    rw [ite_eq_right (by omega)]
    split
    · exact Nat.le_succ _
    · have hstep : j + 1 ≤ mulDivFloor (s.rate - s.mark) R (s.yieldTo s.rate) := by
        rw [le_floor_iff (by omega), hk]; exact key
      generalize mulDivFloor (s.rate - s.mark) R (s.yieldTo s.rate) = x at *
      have hy := (Coverage.yield_bounds hm0 (x := s.mark + x) (by omega)).2
      rw [ite_eq_right ?_]
      · simp only; omega
      · intro e
        rw [e, Nat.add_sub_cancel_left] at hy
        have : 13 * s.nav * 1 ≤ 13 * s.nav * x := Nat.mul_le_mul_left _ (by omega)
        omega
  · have := settle_mark_le hm0 d; omega

/-- A gain that is not paid in full did not fit under 115%. -/
theorem Coverage.short {s : State} (h : (s.settle 0).mark ≠ s.rate) (howed : s.owed ≠ 0) :
    20 * s.total < 23 * (s.nav + s.owed) := by
  refine Nat.lt_of_not_le fun hle => h ?_
  have hR : s.nav + s.owed ≤ mulDivFloor s.total bpsDenominator minCrBps := by
    simp only [mulDivFloor, bpsDenominator, minCrBps]; omega
  have e : s.yieldTo s.rate = s.owed := rfl
  simp only [State.settle, State.payable, usd_zero, Nat.add_zero, e]
  rw [ite_eq_right (by omega), ite_eq_left (by omega)]

/-- From the values before and after an exit to the cover after it. -/
theorem Coverage.cross_arith {U W W' N S T T' a b n q σ σ' : Nat} (hN : 0 < N)
    (h : 460 * n * U ≤ 400 * W * a + σ * U) (hT : W * N < (T + 1) * S) (hT' : T' * S ≤ W' * N)
    (ha : 0 < a)
    (hE : 460 * q * (T + 1) * a + σ * T' * b ≤ 460 * n * T' * b + σ' * (T + 1) * a) :
    460 * q * U ≤ 400 * W' * b + σ' * U := by
  refine Nat.le_of_not_lt fun hlt => ?_
  have hc : 0 < N * ((T + 1) * a) := Nat.mul_pos hN (Nat.mul_pos (Nat.succ_pos _) ha)
  have g1 := (Nat.mul_lt_mul_right hc).2 hlt
  have g2 := Nat.mul_le_mul_right (N * (T' * b)) h
  have g3 := Nat.mul_le_mul_left (400 * a * T' * b) (Nat.le_of_lt hT)
  have g4 := Nat.mul_le_mul_left (400 * b * (T + 1) * a) hT'
  have g5 := Nat.mul_le_mul_left (U * N) hE
  grind

/-- An xBASKET exit that passes its own check keeps sUSD covered up to `slack`. -/
theorem Coverage.exit_near {s : State} (hp : 0 < s.eusdShares) (hn : Coverage.Near s)
    (hm : 2 ≤ s.mark) (hbig : 4 * (s.settle 0).mark + 1000 ≤ s.nav) {W' : Nat} (hW : W' ≤ s.weusd)
    (hcheck : ((s.settle 0).nav + (s.settle 0).owed) * minCrBps ≤ s.usd W' * bpsDenominator) :
    460 * (s.settle 0).nav * weusdUnit ≤ 400 * W' * ((s.settle 0).mark + 1)
      + Coverage.slack (s.settle 0).mark (s.settle 0).nav * weusdUnit := by
  have hm0 : 0 < s.mark := by omega
  have hmark := settle_mark_le hm0 0
  rcases Nat.lt_or_ge (s.settle 0).mark s.rate with hlt | hle
  · have hone := Coverage.settle_pays hp hn hm (by omega) 0
    have hrate : s.rate = (s.settle 0).mark + 1 := by omega
    have hUV : s.usd W' ≤ s.total := floor_mono _ hW (Nat.le_refl _)
    have ho := Coverage.yield_bounds hm0 (x := s.rate) (by omega)
    have howed : s.owed ≠ 0 := fun e => by
      have e : s.yieldTo s.rate = 0 := e
      have h1 := ho.2
      rw [e] at h1
      have : 13 * s.nav * 1 ≤ 13 * s.nav * (s.rate - s.mark) := Nat.mul_le_mul_left _ (by omega)
      omega
    have hshort := Coverage.short (by omega) howed
    simp only [minCrBps, bpsDenominator] at hcheck
    rcases settle_spec hm0 0 with e | ⟨_, hlt', _, hnav, _⟩
    · rw [e] at hcheck; omega
    · have hy := Coverage.yield_bounds hm0 (x := (s.settle 0).mark) hmark
      have ho' := Coverage.yield_bounds (s := s.settle 0) (by omega) (x := s.rate) (by omega)
      have hfl := Coverage.price_floor hp hn (by omega)
      have hT' : s.usd W' * s.eusdShares ≤ W' * s.eusdNav := floor_mul_le _ _ _
      have hT : s.weusd * s.eusdNav < (s.total + 1) * s.eusdShares := by
        rw [Nat.succ_mul]; exact lt_floor_mul hp
      have hN : 0 < s.eusdNav := Nat.pos_of_ne_zero fun e => by
        have : s.rate = 0 := by simp [State.rate, State.usd, mulDivFloor, e]
        omega
      have e1 : (s.settle 0).owed = (s.settle 0).yieldTo s.rate := rfl
      have e2 : s.owed = s.yieldTo s.rate := rfl
      rw [e1] at hcheck; rw [e2] at hshort
      rw [hnav] at ho' hcheck ⊢
      generalize s.usd W' = T' at *
      generalize (s.settle 0).yieldTo s.rate = o' at *
      generalize s.yieldTo s.rate = o at *
      generalize s.yieldTo (s.settle 0).mark = y at *
      generalize (s.settle 0).mark = x at *
      rw [hrate] at ho ho' hfl
      obtain ⟨j, rfl⟩ := Nat.exists_eq_add_of_lt hlt'
      have k1 : s.mark + j + 1 - s.mark = j + 1 := by omega
      have k2 : s.mark + j + 1 + 1 - s.mark = j + 1 + 1 := by omega
      have k3 : s.mark + j + 1 + 1 - (s.mark + j + 1) = 1 := by omega
      rw [k1] at hy; rw [k2] at ho; rw [k3, Nat.mul_one] at ho'
      have hE := Coverage.exit_arith (j := j + 1) hm hbig (by omega) hy.1 hy.2 ho.1 ho'.1 ho'.2 hfl
        hshort (T' := T') (by omega) hUV
      exact Coverage.cross_arith hN hn hT hT' (by omega) hE
  · have h1 : (s.settle 0).nav * minCrBps ≤ s.usd W' * bpsDenominator :=
      Nat.le_trans (Nat.mul_le_mul_right _ (Nat.le_add_right _ _)) hcheck
    refine Nat.le_trans (Coverage.at_price hp h1) (Nat.le_trans (Nat.mul_le_mul_left _ ?_)
      (Nat.le_add_right _ _))
    omega

/-! ## Whole runs -/

/-- A smaller claim has no less slack for its size. -/
theorem Coverage.slack_mono {m n n' : Nat} (h : n' ≤ n) :
    Coverage.slack m n * n' ≤ Coverage.slack m n' * n := by
  rcases Coverage.slack_cases m n with ⟨_, e⟩ | ⟨_, _, e⟩ | ⟨_, _, e⟩ | ⟨_, _, e⟩ <;>
    rcases Coverage.slack_cases m n' with ⟨_, e'⟩ | ⟨_, _, e'⟩ | ⟨_, _, e'⟩ | ⟨_, _, e'⟩ <;>
    rw [e, e'] <;> first | omega | grind

/-- A rise of one step already earns a stroop, so with nothing owed there is no rise. -/
theorem Coverage.owed_pos {s : State} (hm : 0 < s.mark) (hbig : 3 * s.mark ≤ s.nav)
    (h : s.owed = 0) : s.rate ≤ s.mark := by
  refine Nat.le_of_not_lt fun hlt => ?_
  have h1 := (Coverage.yield_bounds hm (Nat.le_of_lt hlt)).2
  have e : s.yieldTo s.rate = 0 := h
  rw [e] at h1
  have : 13 * s.nav * 1 ≤ 13 * s.nav * (s.rate - s.mark) := Nat.mul_le_mul_left _ (by omega)
  omega

/-- An exit that takes no more of the weUSD than of the claim keeps the cover. -/
theorem Coverage.senior_exit {W W' m n n' U σ σ' : Nat} (hn : 0 < n) (hσ : σ * n' ≤ σ' * n)
    (hr : W * n' ≤ W' * n) (h : 460 * n * U ≤ 400 * W * (m + 1) + σ * U) :
    460 * n' * U ≤ 400 * W' * (m + 1) + σ' * U := by
  refine Nat.le_of_mul_le_mul_right (c := n) ?_ hn
  have g1 := Nat.mul_le_mul_right n' h
  have g2 := Nat.mul_le_mul_left (400 * (m + 1)) hr
  have g3 := Nat.mul_le_mul_left U hσ
  grind

/-- An sUSD exit takes no more of the weUSD than of the claim. -/
theorem Coverage.senior_exit_weusd {t : State} (hS : 0 < t.shares) {k : Nat} :
    t.weusd * (t.nav - mulDivCeil t.nav k t.shares) ≤ (t.weusd - t.exitPays k) * t.nav := by
  have h2 : t.shown k * t.shares ≤ k * t.worth := floor_mul_le _ _ _
  have h3 : t.worth ≤ t.total := Nat.min_le_right _ _
  have h4 : t.nav * k ≤ mulDivCeil t.nav k t.shares * t.shares := le_ceil_mul hS
  have h5 : t.exitPays k * t.total ≤ t.weusd * t.shown k := floor_mul_le _ _ _
  have key : t.exitPays k * t.nav ≤ t.weusd * mulDivCeil t.nav k t.shares := by
    rcases Nat.eq_zero_or_pos t.total with h0 | hA
    · have : t.exitPays k = 0 := by simp [State.exitPays, State.weusdFor, mulDivFloor, h0]
      rw [this, Nat.zero_mul]; exact Nat.zero_le _
    · have h6 : t.exitPays k * t.shares ≤ t.weusd * k := by
        refine Nat.le_of_mul_le_mul_right (c := t.total) ?_ hA
        have g1 := Nat.mul_le_mul_right t.shares h5
        have g2 := Nat.mul_le_mul_left t.weusd h2
        have g3 := Nat.mul_le_mul_left (t.weusd * k) h3
        grind
      refine Nat.le_of_mul_le_mul_right (c := t.shares) ?_ hS
      have g1 := Nat.mul_le_mul_right t.nav h6
      have g2 := Nat.mul_le_mul_left t.weusd h4
      grind
  rw [Nat.mul_sub, Nat.sub_mul]
  omega

/-- **sUSD stays covered up to `slack`**, whatever the price does and whatever people trade. -/
theorem Coverage.step_near {c : Config} (hc : c.Valid) {s s' : State} {op : Op} (h : Inv c s)
    (hn : Coverage.Near s) (hlow : 2 ≤ s.mark) (hcheap : 4 * s'.mark + 1000 ≤ s.nav)
    (hs : step c s op = some s') : Coverage.Near s' := by
  have hmark := (payouts_step_growth hc h hs).1
  have hm0 := h.mark_pos
  have hbig : 4 * s.mark + 1000 ≤ s.nav := by omega
  have hset := fun d => Coverage.Near.settle hn hlow hbig d
  have more : ∀ (t : State) (x : Nat), Coverage.Near t →
      460 * t.nav * weusdUnit ≤ 400 * (t.weusd + x) * (t.mark + 1)
        + Coverage.slack t.mark t.nav * weusdUnit := fun t x ht =>
    Nat.le_trans ht (Nat.add_le_add_right
      (Nat.mul_le_mul_right _ (Nat.mul_le_mul_left _ (Nat.le_add_right _ _))) _)
  cases op with
  | mintSenior u x =>
    simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, _, _, _, _, _, howed, hcr, _⟩, rfl⟩ := hs
    have hnav := settle_nav_le hm0 0
    have hp := (h.settle 0).price_pos
    have hpos := (h.settle 0).mark_pos
    simp only at hcheap
    generalize s.settle 0 = t at *
    have hr := Coverage.owed_pos hpos (by omega) howed
    have h1 := Coverage.at_price hp (Nat.le_trans hcr
      (Nat.mul_le_mul_right _ (Trades.usd_add_le t t.weusd x)))
    exact Nat.le_trans h1 (Nat.le_trans (Nat.mul_le_mul_left _ (Nat.succ_le_succ hr))
      (Nat.le_add_right _ _))
  | redeemSenior u k to =>
    simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, _, _, hk, _⟩, rfl⟩ := hs
    have hS := h.settleIfLive.shares_pos hc
    have ht : Coverage.Near s.settleIfLive ∧ s.nav ≤ s.settleIfLive.nav := by
      rcases settleIfLive_cases s with e | e <;> rw [e]
      · exact ⟨hn, Nat.le_refl _⟩
      · exact ⟨hset 0, settle_nav_le hm0 0⟩
    generalize s.settleIfLive = t at *
    exact Coverage.senior_exit (by omega) (Coverage.slack_mono (Nat.sub_le _ _))
      (Coverage.senior_exit_weusd hS) ht.1
  | mintJunior u x =>
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact more _ x (hset x)
  | redeemJunior u k to =>
    simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, _, _, _, _, _, _, hcr⟩, rfl⟩ := hs
    exact Coverage.exit_near h.price_pos hn hlow hcheap (Nat.sub_le _ _) hcr
  | syncEpoch =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    rw [epoch_eq_settle hm0]; exact hset 0
  | donate u x =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact more s x hn
  | transferSenior _ _ _ | transferJunior _ _ _ | send _ _ _ | wrap _ _ | unwrap _ _
  | reprice _ _ _ =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact hn

/-- Running two lists one after the other. -/
theorem Coverage.run_append {c : Config} {s : State} :
    ∀ (a b : List Op), run c s (a ++ b) = (run c s a).bind fun t => run c t b
  | [], _ => rfl
  | op :: a, b => by
    simp only [List.cons_append, run, Option.bind_assoc]
    congr 1; funext t; exact Coverage.run_append a b

/-- Each redemption costs the sUSD claim at launch at most a stroop. -/
theorem Coverage.nav_from_launch {c : Config} {s₀ s : State} {ops : List Op} (h : Initial c s₀)
    (hr : run c s₀ ops = some s) : s₀.nav ≤ s.nav + redemptions ops := by
  obtain ⟨hc, hi⟩ := h.inv
  have h1 := claim_never_falls hc hi hr
  have hL := cast_pos hc.lockedSenior_pos
  have hS : (c.lockedSenior : Rat) ≤ s.shares := by
    have := (run_inv hi hr).shares_sum
    exact_mod_cast (by omega : c.lockedSenior ≤ s.shares)
  have h2 : s.claim ≤ s.nav / c.lockedSenior := by
    rw [State.claim, frac_le_frac (by grind) hL]
    exact Rat.mul_le_mul_of_nonneg_left hS (cast_nonneg _)
  have h3 : s₀.claim = s₀.nav / c.lockedSenior := by rw [State.claim, h.lockedSenior]
  rw [h3] at h1
  have e : (s.nav : Rat) / c.lockedSenior + redemptions ops / c.lockedSenior
      = (s.nav + redemptions ops) / c.lockedSenior := by grind
  have h4 : (s₀.nav : Rat) / c.lockedSenior ≤ (s.nav + redemptions ops) / c.lockedSenior := by
    rw [← e]; grind
  rw [frac_le_frac hL hL] at h4
  have h5 := Rat.le_of_mul_le_mul_right h4 hL
  exact_mod_cast h5

/-- Covered exactly is covered up to `slack`. -/
theorem Coverage.near_of_covered {s : State} (h : Covered s) : Coverage.Near s := by
  refine Nat.le_trans ?_ (Nat.le_add_right _ _)
  simp only [Covered, minCrBps, bpsDenominator] at h
  generalize weusdUnit = U at *
  have : 25 * (460 * s.nav * U) ≤ 25 * (400 * s.weusd * (s.mark + 1)) := by grind
  omega

/-- The same from launch, for the prices and redemptions of a whole run. -/
theorem Coverage.near_from_launch {c : Config} {s₀ s : State} {before : List Op}
    (h : Initial c s₀) (hr : run c s₀ before = some s)
    (hlow : 2 ≤ s₀.rate) (hcheap : 4 * s.mark + redemptions before + 1000 ≤ s₀.nav) :
    Coverage.Near s ∧ 2 ≤ s.mark ∧ 4 * s.mark + 1000 ≤ s.nav := by
  obtain ⟨hc, hi⟩ := h.inv
  have key := run_induct (ok := fun _ => True) (P := fun done t => run c s₀ done = some t ∧
      s₀.mark ≤ t.mark ∧
      (4 * t.mark + redemptions done + 1000 ≤ s₀.nav → Coverage.Near t))
    (fun done t t' op _ ⟨hrun, hle, hp⟩ hs => by
      have hit := run_inv hi hrun
      have hmark := (payouts_step_growth hc hit hs).1
      have hnav := Coverage.nav_from_launch h hrun
      have hred : redemptions done ≤ redemptions (done ++ [op]) := by
        simp [redemptions, List.countP_append]
      refine ⟨by rw [Coverage.run_append, hrun]; simp [run, hs], by omega,
        fun hch => ?_⟩
      have := h.mark
      exact Coverage.step_near hc hit (hp (by omega)) (by omega) (by omega) hs)
    before [] s₀ s (fun _ _ => trivial) ⟨rfl, Nat.le_refl _,
      fun _ => Coverage.near_of_covered h.isCovered⟩ hr
  have := h.mark
  have := Coverage.nav_from_launch h hr
  simp only [List.nil_append] at key
  exact ⟨key.2.2 hcheap, by omega, by omega⟩

/-- The operations that settle first. -/
def Op.settles : Op → Bool
  | .mintSenior _ _ | .redeemSenior _ _ _ | .mintJunior _ _ | .redeemJunior _ _ _ | .syncEpoch => true
  | _ => false

/-- What an operation does to the price and to the mark. -/
theorem Coverage.step_mark {c : Config} {s s' : State} {op : Op} (hm : 0 < s.mark)
    (hop : op.isInternal = true) (hs : step c s op = some s') :
    s'.rate = s.rate ∧ s'.live = s.live ∧
      (s'.mark = s.mark ∨ ∃ d, s'.mark = (s.settle d).mark) ∧
      (s.live = true → op.settles = true → ∃ d, s'.mark = (s.settle d).mark) := by
  cases op with
  | mintSenior u x =>
    simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨rfl, rfl, .inr ⟨0, rfl⟩, fun _ _ => ⟨0, rfl⟩⟩
  | redeemSenior u k to =>
    simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    refine ⟨?_, ?_, ?_, fun hl _ => ⟨0, by simp only [State.settleIfLive, hl, ite_true]⟩⟩ <;>
      rcases settleIfLive_cases s with e | e <;> simp only [e]
    · rfl
    · rfl
    · rfl
    · exact .inl trivial
    · exact .inr ⟨0, rfl⟩
  | mintJunior u x =>
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨rfl, rfl, .inr ⟨x, rfl⟩, fun _ _ => ⟨x, rfl⟩⟩
  | redeemJunior u k to =>
    simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨rfl, rfl, .inr ⟨0, rfl⟩, fun _ _ => ⟨0, rfl⟩⟩
  | syncEpoch =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    rw [epoch_eq_settle hm]; exact ⟨rfl, rfl, .inr ⟨0, rfl⟩, fun _ _ => ⟨0, rfl⟩⟩
  | transferSenior _ _ _ | transferJunior _ _ _ | send _ _ _ | donate _ _ =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨rfl, rfl, .inl rfl, fun _ h => by simp [Op.settles] at h⟩
  | wrap _ _ | unwrap _ _ | reprice _ _ _ => simp [Op.isInternal] at hop

/-- **No gain is held back.** Start from launch and let prices move and people trade in any way.
Then any trade or epoch while eUSD is `Live` leaves sUSD paid up to the current price of one weUSD,
but for at most its last stroop. (A rise that is gone by then is not paid.)

One weUSD must have been worth at least two stroops at launch, and at most a quarter of the sUSD
seed's dollars where sUSD was last paid. `hcheap` also takes off a stroop for each redemption, which
is what rounding can cost the seed, and $0.0001. -/
theorem no_gain_is_held_back {c : Config} {s₀ s s' : State} {before : List Op} {op : Op}
    (h : Initial c s₀) (hr : run c s₀ before = some s) (hlive : s.live = true)
    (hop : op.settles = true) (hs : step c s op = some s') (hlow : 2 ≤ s₀.rate)
    (hcheap : 4 * s.mark + redemptions before + 1000 ≤ s₀.nav) :
    s'.rate ≤ s'.mark + 1 ∧ 20 * s'.mark * s'.owed ≤ 13 * s'.nav := by
  obtain ⟨hnear, hm, hbig⟩ := Coverage.near_from_launch h hr hlow hcheap
  have hi := run_inv h.inv.2 hr
  have hint : op.isInternal = true := by cases op <;> simp_all [Op.settles, Op.isInternal]
  obtain ⟨hrate, _, _, hmark⟩ := Coverage.step_mark hi.mark_pos hint hs
  obtain ⟨d, hd⟩ := hmark hlive hop
  have h1 : s'.rate ≤ s'.mark + 1 := by
    rw [hrate, hd]; exact Coverage.settle_pays hi.price_pos hnear hm hbig d
  exact ⟨h1, one_step_is_small (step_inv hi hs).mark_pos h1⟩

/-- **No order of trades holds back a payout.** Once eUSD has accepted a price, let anyone trade in
any way. One `sync_epoch` then brings sUSD's claim to at least what `mark_never_outruns_payment`
says for the whole rise but its last stroop, with no condition on the collateral. The conditions on
the price are those of `no_gain_is_held_back`, for the current price too. -/
theorem no_order_of_trades_holds_back_a_payout {c : Config} {s₀ s s' : State}
    {before ops : List Op} (h : Initial c s₀) (hr : run c s₀ before = some s)
    (hlive : s.live = true) (hops : ∀ op, op ∈ ops → op.isInternal = true)
    (hr' : run c s ops = some s') (hlow : 2 ≤ s₀.rate)
    (hcheap : 4 * max s.mark s.rate + redemptions (before ++ ops) + 1000 ≤ s₀.nav) :
    ∃ s'', step c s' .syncEpoch = some s'' ∧ s.rate ≤ s''.mark + 1 ∧
      s.claim * (20 * s''.mark / (13 * s.mark + 7 * s''.mark))
        ≤ s''.claim + 2 * (ops.length + 1) * (s''.mark / s.mark) / c.lockedSenior := by
  obtain ⟨hc, hi₀⟩ := h.inv
  have hi := run_inv hi₀ hr
  obtain ⟨_, hrate, hl, hmark⟩ : Inv c s' ∧ s'.rate = s.rate ∧ s'.live = s.live ∧
      s'.mark ≤ max s.mark s.rate :=
    run_induct (ok := fun op => op.isInternal = true) (P := fun _ t => Inv c t ∧
      t.rate = s.rate ∧ t.live = s.live ∧ t.mark ≤ max s.mark s.rate)
      (fun _ t t' op hop ⟨hit, h1, h2, h3⟩ hs => by
        obtain ⟨g1, g2, g3, _⟩ := Coverage.step_mark hit.mark_pos hop hs
        refine ⟨step_inv hit hs, g1.trans h1, g2.trans h2, ?_⟩
        rcases g3 with e | ⟨d, e⟩
        · rw [e]; exact h3
        · have := (settle_pays_for_the_mark hit.mark_pos d).2.2
          omega)
      ops [] s s' hops ⟨hi, rfl, rfl, Nat.le_max_left _ _⟩ hr'
  have hrun : run c s₀ (before ++ ops) = some s' := by rw [Coverage.run_append, hr]; exact hr'
  have hs : step c s' .syncEpoch = some s'.epoch.2 := by simp [step, hl, hlive]
  refine ⟨_, hs, ?_, ?_⟩
  · have h1 := (no_gain_is_held_back h hrun (hl.trans hlive) rfl hs hlow (by omega)).1
    have h2 := (Coverage.step_mark (run_inv hi hr').mark_pos rfl hs).1
    rw [h2, hrate] at h1; exact h1
  · have hrun' : run c s (ops ++ [.syncEpoch]) = some s'.epoch.2 := by
      rw [Coverage.run_append, hr']; simp [run, hs]
    have := mark_never_outruns_payment hc hi hrun'
    simpa using this

/-! ## In and out of xBASKET -/

/-- Paying a gain in two parts never adds up to more than paying it at once. -/
theorem Coverage.split_costs_nothing {s : State} (hm : 0 < s.mark) (d : Nat) :
    (s.settle d).nav + (s.settle d).owed ≤ s.nav + s.owed := by
  rcases settle_spec hm d with e | ⟨_, hlt, hle, hnav, _⟩
  · rw [e]; exact Nat.le_refl _
  · have hy := (Coverage.yield_bounds hm (Nat.le_of_lt hlt)).1
    have ho := (Coverage.yield_bounds hm (x := s.rate) (by omega)).2
    have ho' := (Coverage.yield_bounds (s := s.settle d) (by omega) (x := s.rate) hle).1
    have e1 : (s.settle d).owed = (s.settle d).yieldTo s.rate := rfl
    have e2 : s.owed = s.yieldTo s.rate := rfl
    rw [e1, e2]
    rw [hnav] at ho' ⊢
    generalize (s.settle d).yieldTo s.rate = o' at *
    generalize s.yieldTo s.rate = o at *
    generalize s.yieldTo (s.settle d).mark = y at *
    generalize (s.settle d).mark = x at *
    obtain ⟨j, rfl⟩ := Nat.exists_eq_add_of_le (Nat.le_of_lt hlt)
    obtain ⟨k, hk⟩ := Nat.exists_eq_add_of_le hle
    rw [hk] at ho ho'
    rw [Nat.add_sub_cancel_left] at hy ho'
    rw [show s.mark + j + k - s.mark = j + k by omega] at ho
    have h1 : 20 * s.mark * o' ≤ 13 * s.nav * k := by
      refine Nat.le_of_mul_le_mul_right (c := s.mark + j) ?_ (by omega)
      have g1 := Nat.mul_le_mul_left s.mark ho'
      have g2 : s.mark * y ≤ s.nav * j := by
        have : 20 * (s.mark * y) ≤ 13 * (s.nav * j) := by grind
        omega
      have g3 := Nat.mul_le_mul_right (13 * k) g2
      grind
    have h2 : 20 * s.mark * (y + o') < 20 * s.mark * (o + 1) := by grind
    have := Nat.lt_of_mul_lt_mul_left h2
    omega

/-- **Buying xBASKET and selling it straight back costs only rounding**, if `redeem_junior` accepts
the sale: two stroops, the value of one raw xBASKET and of one raw weUSD, and the buyer's share of
the gain still unpaid. After launch that is at most one step of the price:
`an_xbasket_round_trip_costs_only_rounding`. -/
theorem Coverage.round_trip_cost {c : Config} (hc : c.Valid) {s s₁ s₂ : State} {u x : Nat}
    (h : Inv c s) (hbuy : step c s (.mintJunior u x) = some s₁)
    (hsell : step c s₁ (.redeemJunior u (s₁.xbasket u - s.xbasket u) u) = some s₂) :
    (x : Rat) * s.weusdPrice ≤ ((s₂.wallet u : Rat) - s₁.wallet u) * s.weusdPrice
      + (s₁.xbasket u - s.xbasket u : Rat) * s₁.owed / s₁.supply
      + (s.settle x).xbasketPrice + s.weusdPrice + 2 := by
  have h₁ := step_inv h hbuy
  have hdep := junior_deposit_is_fair hc h hbuy
  have hexit := junior_exit_is_fair hc h₁ hsell
  have hsplit := Coverage.split_costs_nothing h₁.mark_pos 0
  -- the deposit is worth less than a stroop more than its rounded value
  have hx : (x : Rat) * s.weusdPrice < s.usd x + 1 := by
    have := frac_lt_floor (a := x) (b := s.eusdNav) h.price_pos
    have e : (x : Rat) * s.weusdPrice = x * s.eusdNav / s.eusdShares := by
      unfold State.weusdPrice; grind
    rw [e]; exact this
  have hprice : s₁.weusdPrice = s.weusdPrice := by
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hbuy
    obtain ⟨_, rfl⟩ := hbuy; rfl
  have hmore : s.xbasket u ≤ s₁.xbasket u := by
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hbuy
    obtain ⟨_, rfl⟩ := hbuy; simp [upd_same]
  -- the weUSD that leaves the vault reaches the wallet
  obtain ⟨hpaid, hclaim, hkJ⟩ : ((s₂.wallet u : Rat) - s₁.wallet u = s₁.weusd - s₂.weusd) ∧
      (s₁.settle 0).nav + (s₁.settle 0).owed < s₁.total ∧
      s₁.xbasket u - s.xbasket u ≤ s₁.supply := by
    simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hsell
    obtain ⟨⟨_, _, _, _, _, hkJ, hclaim, _⟩, rfl⟩ := hsell
    refine ⟨?_, hclaim, hkJ⟩
    have hv := floor_le_self (a := (s₁.settle 0).total - ((s₁.settle 0).nav + (s₁.settle 0).owed))
      hkJ
    have hout := Trades.weusdFor_le (s := s₁.settle 0) (Nat.le_trans hv (Nat.sub_le _ _))
    simp only [upd_same, settle_weusd, settle_wallet] at *
    rw [cast_sub hout, Rat.natCast_add]; grind
  have hJ := cast_pos (h₁.supply_pos hc)
  have hk : (((s₁.xbasket u - s.xbasket u : Nat)) : Rat) = s₁.xbasket u - s.xbasket u :=
    cast_sub hmore
  rw [hprice, ← hpaid] at hexit
  rw [← hk] at hdep ⊢
  simp only [settle_total, settle_supply] at hexit
  generalize s₁.xbasket u - s.xbasket u = k at *
  -- what the bought xBASKET is worth, against what it is redeemed for
  have hnav := settle_nav_le h₁.mark_pos 0
  have hsplit' : ((s₁.settle 0).nav : Rat) + (s₁.settle 0).owed ≤ s₁.nav + s₁.owed := by
    exact_mod_cast hsplit
  have hworth : (k : Rat) * s₁.xbasketPrice
      ≤ k * ((s₁.total : Rat) - (s₁.settle 0).nav - (s₁.settle 0).owed) / s₁.supply
        + k * s₁.owed / s₁.supply := by
    have e : (k : Rat) * s₁.xbasketPrice = k * ((s₁.total : Rat) - s₁.nav) / s₁.supply := by
      rw [State.xbasketPrice, State.juniorNav, cast_sub (by omega)]; grind
    have e' : ∀ a b : Rat, a / s₁.supply + b / s₁.supply = (a + b) / s₁.supply := fun a b => by
      grind
    rw [e, e', frac_le_frac hJ hJ]
    refine Rat.mul_le_mul_of_nonneg_right ?_ (Rat.le_of_lt hJ)
    have := Rat.mul_le_mul_of_nonneg_left hsplit' (cast_nonneg k)
    grind
  grind

/-- After launch, what the round trip can leave unpaid is one step of the price. -/
theorem an_xbasket_round_trip_costs_only_rounding {c : Config} {s₀ s s₁ s₂ : State}
    {before : List Op} {u x : Nat} (h : Initial c s₀) (hr : run c s₀ before = some s)
    (hbuy : step c s (.mintJunior u x) = some s₁)
    (hsell : step c s₁ (.redeemJunior u (s₁.xbasket u - s.xbasket u) u) = some s₂)
    (hlow : 2 ≤ s₀.rate) (hcheap : 4 * s.mark + redemptions before + 1000 ≤ s₀.nav) :
    s₁.rate ≤ s₁.mark + 1 ∧
    (x : Rat) * s.weusdPrice ≤ ((s₂.wallet u : Rat) - s₁.wallet u) * s.weusdPrice
      + (s₁.xbasket u - s.xbasket u : Rat) * s₁.owed / s₁.supply
      + (s.settle x).xbasketPrice + s.weusdPrice + 2 := by
  have hlive : s.live = true := by
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some] at hbuy
    exact hbuy.1.1
  exact ⟨(no_gain_is_held_back h hr hlive rfl hbuy hlow hcheap).1,
    Coverage.round_trip_cost h.inv.1 (run_inv h.inv.2 hr) hbuy hsell⟩

/-! ## Why `Near` and not `Covered`

An xBASKET exit checks the claim and the unpaid gain in whole stroops, so it can leave a fraction of
a stroop less than `Covered` asks for. -/

/-- A launch with a $50 sUSD seed, 115% collateral and one weUSD at just under $10.8333336. -/
def Coverage.launch : State where
  weusd := 53076921955030
  eusdNav := 108333335999999999999
  eusdShares := 10 ^ 25
  live := true
  nav := 500000000
  shares := 500000000000000
  mark := 108333335
  susd := fun _ => 0
  supply := 75000002000000
  xbasket := fun _ => 0
  wallet := fun _ => 0

/-- Its accounts and locked seeds. -/
def Coverage.config : Config := ⟨1, 500000000000000, 75000002000000⟩

/-- xBASKET is bought in a dip. After it a little sUSD is minted, a little weUSD is donated, and
xBASKET is sold down to 115%. In a second dip some of the sUSD leaves. Then the price rises to two
stroops above where it began. -/
def Coverage.ops : List Op :=
  [.wrap 0 53076921955030, .reprice 510000000 53076921955030 true, .mintJunior 0 26538460977515,
    .reprice 108333335999999999999 (10 ^ 25) true, .mintSenior 0 1846154, .donate 0 92307,
    .redeemJunior 0 1576293133571938 0, .reprice 458333352 53076923893492 true,
    .redeemSenior 0 12000000 0,
    .reprice 575000016999999999999 53076922619646000000000000 true]

/-- `Coverage.launch` is a state that `initialize` can leave behind. -/
theorem Coverage.launch_initial : Initial Coverage.config Coverage.launch where
  seeded := ⟨0, 46153845017752, 6923076937278, by decide +kernel⟩
  priced := by decide +kernel
  live := rfl
  seed_size := by decide +kernel
  covered := by decide +kernel
  mark := by decide +kernel
  mark_pos := by decide +kernel
  shares := by decide +kernel
  supply := by decide +kernel
  lockedSenior := rfl
  lockedJunior := rfl
  susd := rfl
  xbasket := rfl

/-- One more xBASKET exit then leaves sUSD paid up to a mark at which it is not `Covered`. -/
theorem Coverage.an_exit_can_miss_covered : ∃ s s', run Coverage.config Coverage.launch
      Coverage.ops = some s ∧ step Coverage.config s (.redeemJunior 0 10965518 0) = some s' ∧
      s.nav = 500000008 ∧ s.mark = 108333335 ∧ s'.mark = 108333336 ∧ Covered s ∧ ¬ Covered s' := by
  have h1 : (run Coverage.config Coverage.launch Coverage.ops).any (fun s =>
      (step Coverage.config s (.redeemJunior 0 10965518 0)).any fun s' =>
        decide (s.nav = 500000008 ∧ s.mark = 108333335 ∧ s'.mark = 108333336 ∧
          s.nav * minCrBps * weusdUnit ≤ s.weusd * (s.mark + 1) * bpsDenominator ∧
          ¬ s'.nav * minCrBps * weusdUnit ≤ s'.weusd * (s'.mark + 1) * bpsDenominator)) = true := by
    decide +kernel
  obtain ⟨s, hs, h2⟩ := (Option.any_eq_true _ _).1 h1
  obtain ⟨s', hs', h3⟩ := (Option.any_eq_true _ _).1 h2
  obtain ⟨a, b, c, d, e⟩ := of_decide_eq_true h3
  exact ⟨s, s', hs, hs', a, b, c, d, e⟩

end Elastic.Tranche

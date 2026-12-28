import Elastic.Arith
/-!
# Issuance and redemption of a single asset

`q` is the pool of one asset, `S` the total shares, `k` the shares traded.
Minting costs `mulDivCeil q k S` (`Pool::amounts_in`) and redeeming pays
`mulDivFloor q k S` (`Pool::amounts_out`). Neither mentions a price.
-/
namespace Elastic

/-- A mint is never free. -/
theorem mint_cost_pos {q k S : Nat} (hq : 0 < q) (hk : 0 < k) (hS : 0 < S) :
    0 < mulDivCeil q k S := by
  rcases Nat.eq_zero_or_pos (mulDivCeil q k S) with h | h
  · have h1 := (ceil_le_iff (a := q) (b := k) (x := 0) hS).1 (Nat.le_of_eq h)
    have h2 := Nat.mul_pos hq hk
    omega
  · exact h

/-- **Round trip.** Minting `k` shares and redeeming them returns at most what was
paid, and at most one raw unit less, for every pool size and share supply. The
pool `q` is arbitrary, so this also covers a pool inflated by a donation. -/
theorem round_trip {q k S : Nat} (hS : 0 < S) :
    let paid := mulDivCeil q k S
    let back := mulDivFloor (q + paid) k (S + k)
    back ≤ paid ∧ paid ≤ back + 1 := by
  intro paid back
  have hSk : 0 < S + k := by omega
  have h1 : q * k ≤ paid * S := le_ceil_mul hS
  have h2 : paid * S < q * k + S := ceil_mul_lt hS
  constructor
  · have hb : back * (S + k) ≤ (q + paid) * k := floor_mul_le _ _ _
    have : (q + paid) * k ≤ paid * (S + k) := by
      rw [Nat.add_mul, Nat.mul_add]; omega
    exact Nat.le_of_mul_le_mul_right (Nat.le_trans hb this) hSk
  · rcases Nat.eq_zero_or_pos paid with h0 | h0
    · omega
    · have : paid - 1 ≤ back := by
        refine (le_floor_iff hSk).2 ?_
        obtain ⟨p, hp⟩ : ∃ p, paid = p + 1 := ⟨paid - 1, by omega⟩
        rw [hp] at h2 ⊢
        simp only [Nat.add_mul, Nat.mul_add, Nat.add_sub_cancel, Nat.one_mul] at h2 ⊢
        omega
      omega

/-- Minting never lowers collateral per share: `q / S ≤ (q + paid) / (S + k)`. -/
theorem mint_backing {q k S : Nat} (hS : 0 < S) :
    q * (S + k) ≤ (q + mulDivCeil q k S) * S := by
  have h := le_ceil_mul (a := q) (b := k) hS
  rw [Nat.mul_add, Nat.add_mul]; omega

/-- Redeeming never lowers collateral per share: `q / S ≤ (q - out) / (S - k)`. -/
theorem redeem_backing {q k S : Nat} :
    q * (S - k) ≤ (q - mulDivFloor q k S) * S := by
  have h := floor_mul_le q k S
  rw [Nat.mul_sub, Nat.sub_mul]; omega

/-- **A donation cannot be recouped.** Of `d` units given to the pool, a holder of
`k` out of `S` shares gets back less than `d * k / S + 1`. -/
theorem donation_recovery {q d k S : Nat} (hS : 0 < S) :
    (mulDivFloor (q + d) k S - mulDivFloor q k S) * S < d * k + S := by
  have h1 := floor_mul_le (q + d) k S
  have h2 := lt_floor_mul (a := q) (b := k) hS
  rw [Nat.add_mul] at h1
  rw [Nat.sub_mul]; omega

/-- Taking `floor (k * N / T)` out of `N` along with `k` of the `T` shares leaves the value of
any `j` remaining shares where it was, or up to one higher. -/
theorem frozen_value {N T k j : Nat} (hk : k < T) (hj : j ≤ T - k) :
    mulDivFloor j N T ≤ mulDivFloor j (N - mulDivFloor k N T) (T - k) ∧
    mulDivFloor j (N - mulDivFloor k N T) (T - k) ≤ mulDivFloor j N T + 1 := by
  have hT : 0 < T := by omega
  have hR : 0 < T - k := by omega
  have q1 : mulDivFloor k N T * T ≤ k * N := floor_mul_le _ _ _
  have q2 : k * N < mulDivFloor k N T * T + T := lt_floor_mul hT
  have a1 : mulDivFloor j N T * T ≤ j * N := floor_mul_le _ _ _
  have a2 : j * N < mulDivFloor j N T * T + T := lt_floor_mul hT
  have hq : mulDivFloor k N T ≤ N := by
    unfold mulDivFloor; rw [Nat.mul_comm]; exact floor_le_self (Nat.le_of_lt hk)
  have b1 : mulDivFloor j (N - mulDivFloor k N T) (T - k) * (T - k)
      ≤ j * (N - mulDivFloor k N T) := floor_mul_le _ _ _
  refine ⟨(le_floor_iff hR).2 ?_, Nat.lt_succ_iff.1 ?_⟩ <;>
    generalize mulDivFloor j (N - mulDivFloor k N T) (T - k) = b at * <;>
    generalize mulDivFloor j N T = a at * <;>
    generalize mulDivFloor k N T = q at * <;>
    obtain ⟨M, rfl⟩ := Nat.exists_eq_add_of_le hq <;>
    obtain ⟨R, rfl⟩ := Nat.exists_eq_add_of_le (Nat.le_of_lt hk) <;>
    simp only [Nat.add_sub_cancel_left] at *
  · refine Nat.le_of_mul_le_mul_right ?_ hT
    have h1 := Nat.mul_le_mul_right R a1
    have h2 : j * (q * R) ≤ j * (k * M) := Nat.mul_le_mul_left j (by
      simp only [Nat.mul_add] at q1; rw [Nat.mul_comm k q] at q1; omega)
    simp only [Nat.mul_add, Nat.mul_comm, Nat.mul_left_comm] at *; omega
  · refine Nat.lt_of_mul_lt_mul_right (a := R * (k + R)) ?_
    have h1 := Nat.mul_le_mul_right (k + R) b1
    have h2 : j * (k * M) ≤ j * (q * R + (k + R)) := Nat.mul_le_mul_left j (by
      simp only [Nat.mul_add] at q2; rw [Nat.mul_comm k q] at q2; omega)
    have h3 := Nat.mul_lt_mul_of_pos_right a2 hR
    have h4 := Nat.mul_le_mul_right (k + R) hj
    simp only [Nat.succ_eq_add_one, Nat.mul_add, Nat.mul_comm, Nat.mul_left_comm,
      Nat.mul_one] at *; omega

end Elastic

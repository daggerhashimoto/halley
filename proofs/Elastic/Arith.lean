/-!
# Rounding arithmetic

Mirrors `contracts/elastic-vault/src/math.rs`. Amounts are non-negative in every
successful contract call, so they are modelled as `Nat`.
-/
namespace Elastic

/-- `math::mul_div_floor`: `floor(a * b / d)`. -/
def mulDivFloor (a b d : Nat) : Nat := a * b / d

/-- `math::mul_div_ceil`: `ceil(a * b / d)`, computed the way the contract does. -/
def mulDivCeil (a b d : Nat) : Nat := (a * b + (d - 1)) / d

theorem le_floor_iff {a b d x : Nat} (hd : 0 < d) :
    x ≤ mulDivFloor a b d ↔ x * d ≤ a * b :=
  Nat.le_div_iff_mul_le hd

theorem ceil_le_iff {a b d x : Nat} (hd : 0 < d) :
    mulDivCeil a b d ≤ x ↔ a * b ≤ x * d := by
  unfold mulDivCeil
  rw [← Nat.lt_succ_iff, Nat.div_lt_iff_lt_mul hd, Nat.succ_mul]
  omega

theorem floor_mul_le (a b d : Nat) : mulDivFloor a b d * d ≤ a * b :=
  Nat.div_mul_le_self _ _

theorem lt_floor_mul {a b d : Nat} (hd : 0 < d) : a * b < mulDivFloor a b d * d + d := by
  have h := (Nat.div_lt_iff_lt_mul (x := a * b) (y := mulDivFloor a b d + 1) hd).1
    (Nat.lt_succ_self _)
  rwa [Nat.succ_mul] at h

theorem le_ceil_mul {a b d : Nat} (hd : 0 < d) : a * b ≤ mulDivCeil a b d * d :=
  (ceil_le_iff hd).1 (Nat.le_refl _)

theorem ceil_mul_lt {a b d : Nat} (hd : 0 < d) : mulDivCeil a b d * d < a * b + d := by
  have h : mulDivCeil a b d * d ≤ a * b + (d - 1) := Nat.div_mul_le_self _ _
  omega

theorem floor_le_ceil (a b d : Nat) : mulDivFloor a b d ≤ mulDivCeil a b d :=
  Nat.div_le_div_right (Nat.le_add_right _ _)

theorem floor_mono {a a' b b' : Nat} (d : Nat) (ha : a ≤ a') (hb : b ≤ b') :
    mulDivFloor a b d ≤ mulDivFloor a' b' d :=
  Nat.div_le_div_right (Nat.mul_le_mul ha hb)

/-- A slice `k ≤ d` of `a` is never more than `a`. -/
theorem floor_le_self {a k d : Nat} (hk : k ≤ d) : mulDivFloor a k d ≤ a := by
  rcases Nat.eq_zero_or_pos d with rfl | hd
  · simp [mulDivFloor]
  · exact Nat.div_le_of_le_mul (by rw [Nat.mul_comm d a]; exact Nat.mul_le_mul_left a hk)

/-! ## Machine integers

Inputs and results are `i128`; products go through `U256`. -/

def i128Limit : Nat := 2 ^ 127
def u256Limit : Nat := 2 ^ 256

/-- `mul_div_floor` with the contract's failure cases. -/
def checkedFloor (a b d : Nat) : Option Nat :=
  if d = 0 then none
  else if mulDivFloor a b d < i128Limit then some (mulDivFloor a b d) else none

/-- **Intermediate products never overflow `U256`**, in either rounding direction. -/
theorem u256_never_overflows {a b d : Nat}
    (ha : a < i128Limit) (hb : b < i128Limit) (hd : d < i128Limit) :
    a * b + (d - 1) < u256Limit := by
  have h : a * b ≤ (i128Limit - 1) * (i128Limit - 1) :=
    Nat.mul_le_mul (by omega) (by omega)
  simp only [i128Limit, u256Limit] at *
  omega

end Elastic

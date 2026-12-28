import Elastic.Arith
/-! # Rounded divisions as exact fractions -/
namespace Elastic.Tranche

theorem cast_pos {n : Nat} (h : 0 < n) : (0 : Rat) < n := by exact_mod_cast h
theorem cast_nonneg (n : Nat) : (0 : Rat) ≤ n := by exact_mod_cast Nat.zero_le n
theorem cast_sub {n k : Nat} (h : k ≤ n) : ((n - k : Nat) : Rat) = n - k := by
  have : ((n - k : Nat) : Rat) + k = n := by exact_mod_cast Nat.sub_add_cancel h
  grind

theorem frac_le {a b x : Rat} (hb : 0 < b) : a / b ≤ x ↔ a ≤ x * b := by
  rw [← Rat.not_lt, ← Rat.not_lt, Rat.lt_div_iff hb]
theorem le_frac {a b x : Rat} (hb : 0 < b) : x ≤ a / b ↔ x * b ≤ a := by
  rw [← Rat.not_lt, ← Rat.not_lt, Rat.div_lt_iff hb]

theorem frac_le_frac {a b c d : Rat} (hb : 0 < b) (hd : 0 < d) :
    a / b ≤ c / d ↔ a * d ≤ c * b := by
  rw [frac_le hb]
  have : c / d * b = c * b / d := by grind
  rw [this, le_frac hd]

theorem frac_nonneg {a b : Rat} (ha : 0 ≤ a) (hb : 0 < b) : 0 ≤ a / b := by
  rw [le_frac hb]; simpa using ha

theorem floor_le_frac {a b d : Nat} (hd : 0 < d) : (mulDivFloor a b d : Rat) ≤ (a * b : Rat) / d := by
  rw [le_frac (cast_pos hd)]; exact_mod_cast floor_mul_le a b d

theorem frac_lt_floor {a b d : Nat} (hd : 0 < d) :
    (a * b : Rat) / d < (mulDivFloor a b d : Rat) + 1 := by
  rw [Rat.div_lt_iff (cast_pos hd)]
  have : a * b < (mulDivFloor a b d + 1) * d := by
    rw [Nat.succ_mul]; exact lt_floor_mul hd
  exact_mod_cast this

theorem frac_le_ceil {a b d : Nat} (hd : 0 < d) : (a * b : Rat) / d ≤ mulDivCeil a b d := by
  rw [frac_le (cast_pos hd)]; exact_mod_cast le_ceil_mul hd

theorem ceil_lt_frac {a b d : Nat} (hd : 0 < d) :
    (mulDivCeil a b d : Rat) < (a * b : Rat) / d + 1 := by
  have h : mulDivCeil a b d * d < a * b + d := ceil_mul_lt hd
  have h' : (mulDivCeil a b d : Rat) * d < a * b + d := by exact_mod_cast h
  have hd' := cast_pos hd
  have : (a * b : Rat) / d + 1 = (a * b + d) / d := by grind
  rw [this, Rat.lt_div_iff hd']; exact h'

end Elastic.Tranche

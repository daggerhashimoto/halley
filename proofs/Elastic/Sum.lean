/-! # Finite sums and point updates -/
namespace Elastic

/-- `f 0 + … + f (n - 1)`. -/
def sumTo : Nat → (Nat → Nat) → Nat
  | 0, _ => 0
  | n + 1, f => sumTo n f + f n

/-- `f` with the value at `a` replaced by `v`. -/
def upd (f : Nat → Nat) (a v : Nat) : Nat → Nat := fun x => if x = a then v else f x

@[simp] theorem upd_same (f : Nat → Nat) (a v : Nat) : upd f a v a = v := by simp [upd]
theorem upd_other {f : Nat → Nat} {a v x : Nat} (h : x ≠ a) : upd f a v x = f x := by simp [upd, h]

theorem sumTo_congr {n : Nat} {f g : Nat → Nat} (h : ∀ i, i < n → f i = g i) :
    sumTo n f = sumTo n g := by
  induction n with
  | zero => rfl
  | succ n ih => simp only [sumTo]; rw [ih fun i hi => h i (by omega), h n (by omega)]

theorem sumTo_le {n : Nat} {f g : Nat → Nat} (h : ∀ i, i < n → f i ≤ g i) :
    sumTo n f ≤ sumTo n g := by
  induction n with
  | zero => exact Nat.le_refl _
  | succ n ih =>
    have := ih fun i hi => h i (by omega)
    have := h n (by omega)
    simp only [sumTo]; omega

theorem sumTo_add (n : Nat) (f g : Nat → Nat) :
    sumTo n (fun i => f i + g i) = sumTo n f + sumTo n g := by
  induction n with
  | zero => rfl
  | succ n ih => simp only [sumTo, ih]; omega

theorem sumTo_mul (n : Nat) (f : Nat → Nat) (c : Nat) :
    sumTo n (fun i => f i * c) = sumTo n f * c := by
  induction n with
  | zero => simp [sumTo]
  | succ n ih => simp only [sumTo, ih, Nat.add_mul]

theorem sumTo_const (n c : Nat) : sumTo n (fun _ => c) = n * c := by
  induction n with
  | zero => simp [sumTo]
  | succ n ih => simp only [sumTo, ih, Nat.succ_mul]

/-- One extra unit per term. -/
theorem sumTo_succ_each (n : Nat) (f : Nat → Nat) :
    sumTo n f + n = sumTo n fun i => f i + 1 := by
  rw [sumTo_add, sumTo_const, Nat.mul_one]

theorem sumTo_zero {n : Nat} {f : Nat → Nat} (h : ∀ i, i < n → f i = 0) : sumTo n f = 0 := by
  rw [sumTo_congr h, sumTo_const]; simp

theorem le_sumTo {n i : Nat} (f : Nat → Nat) (h : i < n) : f i ≤ sumTo n f := by
  induction n with
  | zero => omega
  | succ n ih =>
    simp only [sumTo]
    rcases Nat.lt_succ_iff_lt_or_eq.1 h with h | rfl
    · have := ih h; omega
    · omega

/-- Changing one entry changes the sum by exactly that much. -/
theorem sumTo_upd {n a : Nat} (f : Nat → Nat) (v : Nat) (h : a < n) :
    sumTo n (upd f a v) + f a = sumTo n f + v := by
  induction n with
  | zero => omega
  | succ n ih =>
    simp only [sumTo]
    rcases Nat.lt_succ_iff_lt_or_eq.1 h with h | rfl
    · rw [upd_other (show n ≠ a by omega)]; have := ih h; omega
    · have : sumTo a (upd f a v) = sumTo a f :=
        sumTo_congr fun i hi => upd_other (show i ≠ a by omega)
      rw [upd_same, this]; omega

/-- Moving `k` between two entries (possibly the same one) keeps the sum. -/
theorem sumTo_move {n a b k : Nat} (f : Nat → Nat) (ha : a < n) (hb : b < n) (hk : k ≤ f a) :
    let g := upd f a (f a - k)
    sumTo n (upd g b (g b + k)) = sumTo n f := by
  intro g
  have h1 := sumTo_upd g (g b + k) hb
  have h2 := sumTo_upd f (f a - k) ha
  simp only [g] at *; omega

/-- Splits a sum by a predicate. -/
theorem sumTo_split (n : Nat) (p : Nat → Bool) (f : Nat → Nat) :
    sumTo n (fun i => if p i then f i else 0) + sumTo n (fun i => if p i then 0 else f i)
      = sumTo n f := by
  rw [← sumTo_add]
  exact sumTo_congr fun i _ => by cases p i <;> simp

end Elastic

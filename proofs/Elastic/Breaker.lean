import Elastic.Model
/-!
# The circuit breaker

What stands between an oracle and displayed balances.
-/
namespace Elastic

variable {c : Config} {l : Limits} {pool : Nat → Nat}

/-- Not deviating means staying inside the band, both edges included. -/
theorem not_deviates_iff {old new bps : Nat} :
    ¬ Deviates old new bps ↔
      new * 10000 ≤ old * (10000 + bps) ∧ old * 10000 ≤ new * 10000 + old * bps := by
  unfold Deviates absDiff
  rw [Nat.mul_add, Nat.add_mul, Nat.sub_mul, Nat.sub_mul]; omega

/-- **A price reaches balances only by passing the breaker.** An applied sync used in-bounds
readings and a NAV that fits in an `i128`, and either every move was within limits, or an earlier reading at least 15 minutes
old agrees to 2% and every asset that moved materially was observed again since. -/
theorem applied_sync_was_checked {now : Nat} {v : Valuation}
    {reading : Nat → Option (Nat × Nat)}
    (h : (sync c l pool now v reading).1 = .applied) :
    let new := candidate v.accepted reading
    (sync c l pool now v reading).2 = ⟨new, navOf c pool new.price, none⟩ ∧
    InBounds c l v.accepted reading ∧ navOf c pool new.price < i128Limit ∧
    (Calm c l pool v.accepted new ∨ ∃ p, v.pending = some p ∧ Confirmed c l now v.accepted p new) := by
  intro new
  unfold sync at h ⊢
  simp only at h ⊢
  split at h
  · rename_i hb
    rw [ite_eq_left hb]
    split at h
    · rename_i hcalm; rw [ite_eq_left hcalm]; exact ⟨rfl, hb.1, hb.2, .inl hcalm⟩
    · rename_i hcalm
      rw [ite_eq_right hcalm]
      split at h
      · cases h
      · rename_i p hp
        split at h
        · rename_i hag
          split at h
          · rename_i hconf
            simp only [hp, ite_eq_left hag, ite_eq_left hconf]
            exact ⟨rfl, hb.1, hb.2, .inr ⟨p, rfl, hconf⟩⟩
          · cases h
        · cases h
  · cases h

/-- **A tripped sync changes no balance**: accepted prices and NAV stay frozen. -/
theorem tripped_sync_freezes {now : Nat} {v : Valuation} {reading : Nat → Option (Nat × Nat)}
    (h : (sync c l pool now v reading).1 = .tripped) :
    (sync c l pool now v reading).2.accepted = v.accepted ∧
    (sync c l pool now v reading).2.nav = v.nav := by
  unfold sync at h ⊢
  simp only at h ⊢
  split at h
  · rename_i hb
    rw [ite_eq_left hb]
    split at h
    · cases h
    · rename_i hcalm
      rw [ite_eq_right hcalm]
      split at h
      · exact ⟨rfl, rfl⟩
      · rename_i p hp
        split at h
        · rename_i hag
          split at h
          · cases h
          · rename_i hconf; simp only [ite_eq_left hag, ite_eq_right hconf]; exact ⟨trivial, trivial⟩
        · rename_i hag; simp only [ite_eq_right hag]; exact ⟨trivial, trivial⟩
  · rename_i hb; rw [ite_eq_right hb]; exact ⟨rfl, rfl⟩

/-- **A NAV that does not fit in an `i128` always trips**, whatever is pending and however long
it has waited, so an issuer can freeze valuation but cannot make a sync fail or overflow. -/
theorem overflowing_sync_trips {now : Nat} {v : Valuation} {reading : Nat → Option (Nat × Nat)}
    (h : i128Limit ≤ navOf c pool (candidate v.accepted reading).price) :
    (sync c l pool now v reading).1 = .tripped := by
  unfold sync
  simp only
  rw [ite_eq_right fun hb => Nat.not_lt.2 h hb.2]

/-- **Without confirmation, one sync moves NAV at most 15%** from the value of the same
collateral at the previous prices. -/
theorem unconfirmed_sync_is_bounded {now : Nat} {v : Valuation}
    {reading : Nat → Option (Nat × Nat)} (hp : v.pending = none)
    (h : (sync c l pool now v reading).1 = .applied) :
    let before := navOf c pool v.accepted.price
    let after := (sync c l pool now v reading).2.nav
    after * 10000 ≤ before * 11500 ∧ before * 8500 ≤ after * 10000 := by
  intro before after
  obtain ⟨hv, _, _, hc | ⟨p, hp', _⟩⟩ := applied_sync_was_checked h
  · obtain ⟨h1, h2⟩ := not_deviates_iff.1 hc.2.2
    have band : ∀ a b : Nat, a * 10000 ≤ b * (10000 + maxAggBps) →
        b * 10000 ≤ a * 10000 + b * maxAggBps → a * 10000 ≤ b * 11500 ∧ b * 8500 ≤ a * 10000 := by
      intro a b; unfold maxAggBps; omega
    have e : after = navOf c pool (candidate v.accepted reading).price :=
      congrArg Valuation.nav hv
    rw [e]; exact band _ _ h1 h2
  · rw [hp] at hp'; cases hp'

/-- **The limit is per sync, so it compounds**: after `n` unconfirmed syncs over unchanged
collateral the bound is `1.15 ^ n`, with no minimum time between syncs. -/
theorem unconfirmed_syncs_compound (nav : Nat → Nat)
    (h : ∀ j, ¬ Deviates (nav j) (nav (j + 1)) maxAggBps) (n : Nat) :
    nav n * 10000 ^ n ≤ nav 0 * 11500 ^ n ∧ nav 0 * 8500 ^ n ≤ nav n * 10000 ^ n := by
  induction n with
  | zero => simp
  | succ n ih =>
    have hd := not_deviates_iff.1 (h n)
    simp only [maxAggBps] at hd
    constructor
    · calc nav (n + 1) * 10000 ^ (n + 1)
          = nav (n + 1) * 10000 * 10000 ^ n := by rw [Nat.pow_succ']; exact (Nat.mul_assoc ..).symm
        _ ≤ nav n * 11500 * 10000 ^ n := Nat.mul_le_mul_right _ (by omega)
        _ = nav n * 10000 ^ n * 11500 := Nat.mul_right_comm _ _ _
        _ ≤ nav 0 * 11500 ^ n * 11500 := Nat.mul_le_mul_right _ ih.1
        _ = nav 0 * 11500 ^ (n + 1) := by rw [Nat.pow_succ, Nat.mul_assoc]
    · calc nav 0 * 8500 ^ (n + 1)
          = nav 0 * 8500 ^ n * 8500 := by rw [Nat.pow_succ, Nat.mul_assoc]
        _ ≤ nav n * 10000 ^ n * 8500 := Nat.mul_le_mul_right _ ih.2
        _ = nav n * 8500 * 10000 ^ n := Nat.mul_right_comm _ _ _
        _ ≤ nav (n + 1) * 10000 * 10000 ^ n := Nat.mul_le_mul_right _ (by omega)
        _ = nav (n + 1) * 10000 ^ (n + 1) := by rw [Nat.pow_succ']; exact Nat.mul_assoc ..

/-! ## The median filter -/

/-- **One bad print out of three cannot leave the range of the other two.** -/
theorem median_filters_one_outlier (good₁ good₂ bad lo hi : Nat)
    (h₁ : lo ≤ good₁ ∧ good₁ ≤ hi) (h₂ : lo ≤ good₂ ∧ good₂ ≤ hi) :
    (lo ≤ median3 good₁ good₂ bad ∧ median3 good₁ good₂ bad ≤ hi) ∧
    (lo ≤ median3 good₁ bad good₂ ∧ median3 good₁ bad good₂ ≤ hi) ∧
    (lo ≤ median3 bad good₁ good₂ ∧ median3 bad good₁ good₂ ≤ hi) := by
  unfold median3; omega

end Elastic

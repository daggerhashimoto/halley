import Elastic.Model
/-!
# The books balance

Invariants of every reachable state, issuer clawbacks included.
-/
namespace Elastic

/-- The books balance. Holds in every reachable state, issuer clawbacks included. -/
structure Inv (c : Config) (s : State) : Prop where
  /-- Every share is the seed's or some holder's. -/
  shares_sum : c.seed + sumTo c.users s.shares = s.total
  /-- `ReservedClaims` is exactly the sum of individual claims. -/
  claims_sum : ∀ i, i < c.assets → sumTo c.users (fun u => s.claims u i) = s.reserved i
  weusd_sum : sumTo c.users s.weusd = s.supply
  /-- Every weUSD has a share behind it in the wrapper's account. -/
  wrapped : s.supply ≤ s.shares c.wrapper

theorem Initial.inv {c : Config} {s : State} (h : Initial c s) : Inv c s where
  shares_sum := by rw [h.shares, h.total, sumTo_zero fun _ _ => rfl]; rfl
  claims_sum := fun i _ => by rw [h.claims, h.reserved]; exact sumTo_zero fun _ _ => rfl
  weusd_sum := by rw [h.weusd, h.supply]; exact sumTo_zero fun _ _ => rfl
  wrapped := by rw [h.supply]; exact Nat.zero_le _

theorem Inv.holder_le {c : Config} {s : State} (h : Inv c s) {u : Nat} (hu : u < c.users) :
    c.seed + s.shares u ≤ s.total := by
  have := le_sumTo s.shares hu
  have := h.shares_sum
  omega

theorem Inv.seed_le {c : Config} {s : State} (h : Inv c s) : c.seed ≤ s.total := by
  have := h.shares_sum; omega

/-- **The share supply never reaches zero**, so no call divides by zero. -/
theorem Inv.total_pos {c : Config} {s : State} (hc : c.Valid) (h : Inv c s) : 0 < s.total :=
  Nat.lt_of_lt_of_le hc.seed_pos h.seed_le

theorem moveOf_from {f : Nat → Nat} {a b k : Nat} (h : b ≠ a) : moveOf f a b k a = f a - k := by
  simp [moveOf, upd, Ne.symm h]

theorem moveOf_to {f : Nat → Nat} {a b k : Nat} (h : b ≠ a) : moveOf f a b k b = f b + k := by
  simp [moveOf, upd, h]

theorem moveOf_self {f : Nat → Nat} {a k : Nat} (hk : k ≤ f a) : moveOf f a a k = f := by
  funext x; simp only [moveOf, upd]; split <;> simp_all

theorem moveOf_other {f : Nat → Nat} {a b k x : Nat} (ha : x ≠ a) (hb : x ≠ b) :
    moveOf f a b k x = f x := by simp [moveOf, upd, ha, hb]

/-- Nobody but the payer of a move can lose by it. -/
theorem le_moveOf {f : Nat → Nat} {a b k x : Nat} (ha : x ≠ a) : f x ≤ moveOf f a b k x := by
  by_cases hb : x = b
  · subst hb; rw [moveOf_to ha]; omega
  · rw [moveOf_other ha hb]; exact Nat.le_refl _

theorem sumTo_moveOf {n a b k : Nat} {f : Nat → Nat} (ha : a < n) (hb : b < n) (hk : k ≤ f a) :
    sumTo n (moveOf f a b k) = sumTo n f := sumTo_move f ha hb hk

/-- Adding `v` at one row of a table adds `v` to the column's sum. -/
theorem sumTo_row {n a v : Nat} (f : Nat → Nat) (h : a < n) :
    sumTo n (fun x => if x = a then v else f x) + f a = sumTo n f + v := sumTo_upd f v h

/-- **Every operation keeps the books balanced.** -/
theorem step_inv {c : Config} (hc : c.Valid) {s s' : State} {op : Op}
    (h : Inv c s) (hs : step c s op = some s') : Inv c s' := by
  have hw := hc.wrapper_lt
  cases op with
  | mint u k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hu, hne, _⟩, rfl⟩ := hs
    refine ⟨?_, h.claims_sum, h.weusd_sum, ?_⟩
    · have := sumTo_upd s.shares (s.shares u + k) hu
      have := h.shares_sum
      simp only [State.revalue]; omega
    · simp only [State.revalue, upd_other (Ne.symm hne)]; exact h.wrapped
  | redeem u k to failed =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hk, hu, hne, hto, _⟩, rfl⟩ := hs
    refine ⟨?_, fun i hi => ?_, h.weusd_sum, ?_⟩
    · have := sumTo_upd s.shares (s.shares u - k) hu
      have := h.shares_sum
      have := le_sumTo s.shares hu
      simp only [State.revalueOr]; omega
    · have hcl := h.claims_sum i hi
      cases hf : failed i
      · simp only [State.revalueOr, hf]; simpa using hcl
      · have := sumTo_row (v := s.claims to i + s.outOf k i) (fun x => s.claims x i) hto
        have e : sumTo c.users (fun x => if x = to then s.claims x i + s.outOf k i else s.claims x i)
            = sumTo c.users (fun x => if x = to then s.claims to i + s.outOf k i else s.claims x i) :=
          sumTo_congr fun x _ => by split <;> simp_all
        simp only [State.revalueOr, hf, and_true, ite_true, e]; omega
    · simp only [State.revalueOr, upd_other (Ne.symm hne)]; exact h.wrapped
  | transfer u to k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hk, hu, hne, hto⟩, rfl⟩ := hs
    refine ⟨?_, h.claims_sum, h.weusd_sum, ?_⟩
    · simp only [sumTo_moveOf hu hto hk]; exact h.shares_sum
    · exact Nat.le_trans h.wrapped (le_moveOf (Ne.symm hne))
  | wrap u k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hk, hu, hne⟩, rfl⟩ := hs
    refine ⟨?_, h.claims_sum, ?_, ?_⟩
    · simp only [sumTo_moveOf hu hw hk]; exact h.shares_sum
    · have := sumTo_upd s.weusd (s.weusd u + k) hu
      have := h.weusd_sum
      simp only; omega
    · have := h.wrapped
      simp only [moveOf_to (Ne.symm hne)]; omega
  | unwrap u k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hk, hkw, hu, hne⟩, rfl⟩ := hs
    refine ⟨?_, h.claims_sum, ?_, ?_⟩
    · simp only [sumTo_moveOf hw hu hkw]; exact h.shares_sum
    · have := sumTo_upd s.weusd (s.weusd u - k) hu
      have := h.weusd_sum
      have := le_sumTo s.weusd hu
      simp only; omega
    · have := h.wrapped
      simp only [moveOf_from hne]; omega
  | weusdTransfer u to k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨hk, hu, _, hto⟩, rfl⟩ := hs
    exact ⟨h.shares_sum, h.claims_sum, by simp only [sumTo_moveOf hu hto hk]; exact h.weusd_sum,
      h.wrapped⟩
  | claim u i to =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, hu, _, _⟩, rfl⟩ := hs
    refine ⟨h.shares_sum, fun j hj => ?_, h.weusd_sum, h.wrapped⟩
    have hcl := h.claims_sum j hj
    by_cases hji : j = i
    · subst hji
      have := sumTo_row (v := 0) (fun x => s.claims x j) hu
      simp only [and_true, upd_same]; omega
    · simp only [hji, and_false, ite_false, upd_other hji]; exact hcl
  | reprice p =>
    simp only [step, Option.some.injEq] at hs
    subst hs
    exact ⟨h.shares_sum, h.claims_sum, h.weusd_sum, h.wrapped⟩
  | donate u i d =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact ⟨h.shares_sum, h.claims_sum, h.weusd_sum, h.wrapped⟩
  | clawback i d =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact ⟨h.shares_sum, h.claims_sum, h.weusd_sum, h.wrapped⟩

/-- Lifts a one-step fact to whole runs. -/
theorem run_induct {c : Config} {P : State → Prop} {ok : Op → Prop}
    (hstep : ∀ s s' op, ok op → P s → step c s op = some s' → P s') :
    ∀ (ops : List Op) (s s' : State), (∀ op, op ∈ ops → ok op) → P s →
      run c s ops = some s' → P s'
  | [], s, s', _, hp, hr => by simp only [run, Option.some.injEq] at hr; exact hr ▸ hp
  | op :: ops, s, s', hok, hp, hr => by
    simp only [run, Option.bind_eq_some_iff] at hr
    obtain ⟨m, hm, hr⟩ := hr
    exact run_induct hstep ops m s' (fun o ho => hok o (List.mem_cons_of_mem _ ho))
      (hstep s m op (hok op (List.mem_cons_self ..)) hp hm) hr

theorem run_inv {c : Config} (hc : c.Valid) {s s' : State} {ops : List Op}
    (h : Inv c s) (hr : run c s ops = some s') : Inv c s' :=
  run_induct (ok := fun _ => True) (fun _ _ _ _ hp hs => step_inv hc hp hs) ops s s'
    (fun _ _ => trivial) h hr

end Elastic

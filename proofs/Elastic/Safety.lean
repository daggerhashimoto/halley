import Elastic.Invariants
import Elastic.Issuance
/-!
# Nobody can extract collateral

Everything here holds for every sequence of calls, under *arbitrary* oracle prices.
-/
namespace Elastic

/-- The operation is not an issuer clawback of asset `i`. -/
def Op.spares (i : Nat) : Op → Prop
  | .clawback j _ => j ≠ i
  | _ => True

/-- The vault holds at least the claims it owes in asset `i`. -/
def Solvent (s : State) (i : Nat) : Prop := s.reserved i ≤ s.custody i

theorem Inv.claim_le {c : Config} {s : State} (h : Inv c s) {u i : Nat} (hu : u < c.users)
    (hi : i < c.assets) : s.claims u i ≤ s.reserved i := by
  rw [← h.claims_sum i hi]; exact le_sumTo (fun u => s.claims u i) hu

/-! ## Collateral per share only goes up -/

theorem step_backing {c : Config} (hc : c.Valid) {s s' : State} {op : Op} {i : Nat}
    (hi : i < c.assets) (h : Inv c s) (hop : op.spares i) (hs : step c s op = some s') :
    s.pool i * s'.total ≤ s'.pool i * s.total := by
  have hS := h.total_pos hc
  cases op with
  | mint u k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, _, hin⟩, rfl⟩ := hs
    have hp := (hin i hi).1
    have e : s.custody i + s.costOf k i - s.reserved i = s.pool i + s.costOf k i := by
      simp only [State.pool] at *; omega
    simp only [State.revalue]
    show s.pool i * (s.total + k) ≤ (s.custody i + s.costOf k i - s.reserved i) * s.total
    rw [e]; exact mint_backing hS
  | redeem u k to failed =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    have e : (if failed i then s.custody i else s.custody i - s.outOf k i)
        - (if failed i then s.reserved i + s.outOf k i else s.reserved i)
        = s.pool i - s.outOf k i := by
      simp only [State.pool]; split <;> omega
    simp only [State.revalueOr]
    show s.pool i * (s.total - k) ≤ (_ - _) * s.total
    rw [e]; exact redeem_backing
  | transfer u to k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact Nat.le_refl _
  | wrap u k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact Nat.le_refl _
  | unwrap u k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact Nat.le_refl _
  | weusdTransfer u to k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact Nat.le_refl _
  | claim u j to =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hcu, hu, _, hj⟩, rfl⟩ := hs
    refine Nat.mul_le_mul_right _ ?_
    by_cases hji : i = j
    · subst hji
      have := h.claim_le hu hj
      simp only [State.pool, upd_same]; omega
    · simp only [State.pool, upd_other hji]; exact Nat.le_refl _
  | reprice p =>
    simp only [step, Option.some.injEq] at hs
    subst hs; exact Nat.le_refl _
  | donate u j d =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    refine Nat.mul_le_mul_right _ ?_
    by_cases hji : i = j
    · subst hji; simp only [State.pool, upd_same]; omega
    · simp only [State.pool, upd_other hji]; exact Nat.le_refl _
  | clawback j d =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    refine Nat.mul_le_mul_right _ ?_
    simp only [State.pool, upd_other (Ne.symm hop)]; exact Nat.le_refl _

/-- **No dilution.** Over any run without an issuer clawback of asset `i`, the amount
of asset `i` behind each share never falls: `pool / total ≤ pool' / total'`. -/
theorem backing_never_falls {c : Config} (hc : c.Valid) {s s' : State} {ops : List Op} {i : Nat}
    (hi : i < c.assets) (h : Inv c s) (hops : ∀ op, op ∈ ops → op.spares i)
    (hr : run c s ops = some s') :
    s.pool i * s'.total ≤ s'.pool i * s.total := by
  have := run_induct (c := c) (ok := Op.spares i)
    (P := fun t => Inv c t ∧ s.pool i * t.total ≤ t.pool i * s.total)
    (fun t t' op hop ⟨ht, hb⟩ hs => by
      refine ⟨step_inv hc ht hs, ?_⟩
      have h1 := step_backing hc hi ht hop hs
      have hT := ht.total_pos hc
      refine Nat.le_of_mul_le_mul_right ?_ hT
      calc s.pool i * t'.total * t.total
          = s.pool i * t.total * t'.total := Nat.mul_right_comm _ _ _
        _ ≤ t.pool i * s.total * t'.total := Nat.mul_le_mul_right _ hb
        _ = t.pool i * t'.total * s.total := Nat.mul_right_comm _ _ _
        _ ≤ t'.pool i * t.total * s.total := Nat.mul_le_mul_right _ h1
        _ = t'.pool i * s.total * t.total := Nat.mul_right_comm _ _ _)
    ops s s' hops ⟨h, Nat.le_refl _⟩ hr
  exact this.2

/-- **A holder's exit never gets worse.** What `k` shares redeem for in asset `i` is, after
any run without a clawback of `i`, at least what it was before. -/
theorem entitlement_never_falls {c : Config} (hc : c.Valid) {s s' : State} {ops : List Op}
    {i : Nat} (hi : i < c.assets) (h : Inv c s) (hops : ∀ op, op ∈ ops → op.spares i)
    (hr : run c s ops = some s') (k : Nat) : s.outOf k i ≤ s'.outOf k i := by
  have hS := h.total_pos hc
  have hb := backing_never_falls hc hi h hops hr
  refine (le_floor_iff ((run_inv hc h hr).total_pos hc)).2 (Nat.le_of_mul_le_mul_right ?_ hS)
  calc s.outOf k i * s'.total * s.total
      = s.outOf k i * s.total * s'.total := Nat.mul_right_comm _ _ _
    _ ≤ s.pool i * k * s'.total := Nat.mul_le_mul_right _ (floor_mul_le _ _ _)
    _ = s.pool i * s'.total * k := Nat.mul_right_comm _ _ _
    _ ≤ s'.pool i * s.total * k := Nat.mul_le_mul_right _ hb
    _ = s'.pool i * k * s.total := Nat.mul_right_comm _ _ _

/-- **No route beats one direct redemption.** However a run gets from `total` down to
`total - k` shares, the pool gives up at most what redeeming `k` at once would pay. -/
theorem best_exit_is_direct {c : Config} (hc : c.Valid) {s s' : State} {ops : List Op}
    {i k : Nat} (hi : i < c.assets) (h : Inv c s) (hops : ∀ op, op ∈ ops → op.spares i)
    (hr : run c s ops = some s') (hk : s'.total + k = s.total) :
    s.pool i ≤ s'.pool i + s.outOf k i := by
  have hS := h.total_pos hc
  have hb := backing_never_falls hc hi h hops hr
  have : s.pool i - s'.pool i ≤ s.outOf k i := by
    refine (le_floor_iff hS).2 ?_
    have e : s'.total = s.total - k := by omega
    rw [e, Nat.mul_sub] at hb
    rw [Nat.sub_mul]; omega
  omega

/-- **No route beats one direct mint.** However a run gets from `total` up to `total + k`
shares, the pool takes in at least what minting `k` at once would cost. -/
theorem best_entry_is_direct {c : Config} (hc : c.Valid) {s s' : State} {ops : List Op}
    {i k : Nat} (hi : i < c.assets) (h : Inv c s) (hops : ∀ op, op ∈ ops → op.spares i)
    (hr : run c s ops = some s') (hk : s'.total = s.total + k) :
    s.pool i + s.costOf k i ≤ s'.pool i := by
  have hS := h.total_pos hc
  have hb := backing_never_falls hc hi h hops hr
  rw [hk, Nat.mul_add] at hb
  have hle : s.pool i ≤ s'.pool i := Nat.le_of_mul_le_mul_right (by omega) hS
  have : s.costOf k i ≤ s'.pool i - s.pool i := by
    refine (ceil_le_iff hS).2 ?_
    rw [Nat.sub_mul]; omega
  omega

/-! ## Claims stay backed -/

theorem step_solvent {c : Config} {s s' : State} {op : Op} {i : Nat}
    (h : Inv c s) (hsol : Solvent s i) (hop : op.spares i)
    (hs : step c s op = some s') : Solvent s' i := by
  unfold Solvent at *
  cases op with
  | mint u k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    simp only [State.revalue]; omega
  | redeem u k to failed =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hk, hu, _⟩, rfl⟩ := hs
    have hkt : k ≤ s.total := by have := h.holder_le hu; omega
    have hout : s.outOf k i ≤ s.pool i := floor_le_self hkt
    simp only [State.revalueOr, State.pool] at *
    split <;> omega
  | claim u j to =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, hu, _, hj⟩, rfl⟩ := hs
    by_cases hji : i = j
    · subst hji
      have := h.claim_le hu hj
      simp only [upd_same]; omega
    · simp only [upd_other hji]; exact hsol
  | donate u j d =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    by_cases hji : i = j
    · subst hji; simp only [upd_same]; omega
    · simp only [upd_other hji]; exact hsol
  | clawback j d =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    simp only [upd_other (Ne.symm hop)]; exact hsol
  | reprice p =>
    simp only [step, Option.some.injEq] at hs
    subst hs; exact hsol
  | transfer _ _ _ | wrap _ _ | unwrap _ _ | weusdTransfer _ _ _ =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact hsol

theorem run_solvent {c : Config} (hc : c.Valid) {s s' : State} {ops : List Op} {i : Nat}
    (h : Inv c s) (hsol : Solvent s i)
    (hops : ∀ op, op ∈ ops → op.spares i) (hr : run c s ops = some s') : Solvent s' i :=
  (run_induct (ok := Op.spares i) (P := fun t => Inv c t ∧ Solvent t i)
    (fun _ _ _ hop ⟨ht, hb⟩ hs => ⟨step_inv hc ht hs, step_solvent ht hb hop hs⟩)
    ops s s' hops ⟨h, hsol⟩ hr).2

/-- **Every claim is payable** while no issuer has clawed back into the reserve. -/
theorem claim_is_payable {c : Config} {s : State} {u i to : Nat} (h : Inv c s)
    (hsol : Solvent s i) (hu : u < c.users) (hto : to < c.users) (hi : i < c.assets)
    (hcl : s.claims u i ≠ 0) : (step c s (.claim u i to)).isSome := by
  have := h.claim_le hu hi
  have hle : s.claims u i ≤ s.custody i := Nat.le_trans this hsol
  simp [step, hcl, hle, hu, hto, hi]

/-- **Every weUSD can be unwrapped**, by everyone, at any time. -/
theorem unwrap_never_blocked {c : Config} {s : State} {u k : Nat} (h : Inv c s) (hk : 0 < k)
    (hku : k ≤ s.weusd u) (hu : u < c.users) (hne : u ≠ c.wrapper) :
    (step c s (.unwrap u k)).isSome := by
  have h1 := le_sumTo s.weusd hu
  have h2 := h.weusd_sum
  have h3 := h.wrapped
  have hle : k ≤ s.shares c.wrapper := by omega
  simp [step, hk, hku, hle, hu, hne]

/-! ## Nobody profits -/

/-- Asset `i` in a user's wallet plus what the vault owes them. -/
def State.wealth (s : State) (i u : Nat) : Nat := s.wallet u i + s.claims u i

/-- Shares a user controls, wrapped or not. The wrapper itself controls only shares
sent to it by mistake. -/
def State.equity (c : Config) (s : State) (u : Nat) : Nat :=
  (if u = c.wrapper then s.shares u - s.supply else s.shares u) + s.weusd u

theorem Inv.total_eq_equity {c : Config} (hc : c.Valid) {s : State} (h : Inv c s) :
    c.seed + sumTo c.users (s.equity c) = s.total := by
  have e : sumTo c.users (s.equity c)
      = sumTo c.users (upd s.shares c.wrapper (s.shares c.wrapper - s.supply))
        + sumTo c.users s.weusd := by
    rw [← sumTo_add]
    refine sumTo_congr fun u _ => ?_
    simp only [State.equity, upd]; split <;> simp_all
  have h1 := sumTo_upd s.shares (s.shares c.wrapper - s.supply) hc.wrapper_lt
  have h2 := h.shares_sum
  have h3 := h.weusd_sum
  have h4 := h.wrapped
  have h5 := le_sumTo s.shares hc.wrapper_lt
  omega

/-- Units of asset `i` in the vault and in all wallets. -/
def State.units (c : Config) (s : State) (i : Nat) : Nat :=
  s.custody i + sumTo c.users fun u => s.wallet u i

theorem sumTo_cell {n a : Nat} {f g : Nat → Nat} (ha : a < n) (h : ∀ x, x ≠ a → g x = f x) :
    sumTo n g + f a = sumTo n f + g a := by
  have := sumTo_upd f (g a) ha
  rwa [sumTo_congr (g := g) fun x _ => ?_] at this
  by_cases hx : x = a
  · subst hx; simp
  · rw [upd_other hx, h x hx]

/-- The protocol neither creates nor destroys collateral. -/
theorem step_units {c : Config} {s s' : State} {op : Op} {i : Nat}
    (hi : i < c.assets) (h : Inv c s) (hop : op.spares i) (hs : step c s op = some s') :
    s'.units c i = s.units c i := by
  unfold State.units
  cases op with
  | mint u k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hu, _, hin⟩, rfl⟩ := hs
    have hw := (hin i hi).2
    have := sumTo_cell (f := fun x => s.wallet x i)
      (g := fun x => if x = u then s.wallet x i - s.costOf k i else s.wallet x i) hu
      (fun x hx => by simp [hx])
    simp only [State.revalue, ite_true] at *; omega
  | redeem u k to failed =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hk, hu, _, hto, _⟩, rfl⟩ := hs
    have hkt : k ≤ s.total := by have := h.holder_le hu; omega
    have hout : s.outOf k i ≤ s.pool i := floor_le_self hkt
    have := sumTo_cell (f := fun x => s.wallet x i)
      (g := fun x => if x = to ∧ failed i = false then s.wallet x i + s.outOf k i
        else s.wallet x i) hto (fun x hx => by simp [hx])
    cases hf : failed i <;> simp [State.revalueOr, State.pool, hf] at * <;> omega
  | claim u j to =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hcu, _, hto, _⟩, rfl⟩ := hs
    by_cases hji : i = j
    · subst hji
      have := sumTo_cell (f := fun x => s.wallet x i)
        (g := fun x => if x = to ∧ i = i then s.wallet x i + s.claims u i else s.wallet x i) hto
        (fun x hx => by simp [hx])
      simp only [upd_same, and_true, ite_true] at *; omega
    · simp only [upd_other hji, hji, and_false, ite_false]
  | donate u j d =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨hd, hu, _, _⟩, rfl⟩ := hs
    by_cases hji : i = j
    · subst hji
      have := sumTo_cell (f := fun x => s.wallet x i)
        (g := fun x => if x = u ∧ i = i then s.wallet x i - d else s.wallet x i) hu
        (fun x hx => by simp [hx])
      simp only [upd_same, and_true, ite_true] at *; omega
    · simp only [upd_other hji, hji, and_false, ite_false]
  | clawback j d =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    simp only [upd_other (Ne.symm hop)]
  | reprice p =>
    simp only [step, Option.some.injEq] at hs
    subst hs; rfl
  | transfer _ _ _ | wrap _ _ | unwrap _ _ | weusdTransfer _ _ _ =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; rfl

/-- **An account that signs nothing loses nothing**: not tokens, claims, shares or weUSD. -/
theorem step_bystander {c : Config} {s s' : State} {op : Op} {v i : Nat} (h : Inv c s)
    (hv : op.actor ≠ some v) (hs : step c s op = some s') :
    s.wealth i v ≤ s'.wealth i v ∧ s.equity c v ≤ s'.equity c v := by
  unfold State.wealth State.equity
  cases op with
  | mint u k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    have hvu : v ≠ u := fun e => hv (by simp [Op.actor, e])
    simp [State.revalue, hvu, upd_other hvu]
  | redeem u k to failed =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    have hvu : v ≠ u := fun e => hv (by simp [Op.actor, e])
    simp only [State.revalueOr, upd_other hvu]
    refine ⟨?_, Nat.le_refl _⟩
    cases failed i <;> by_cases hvt : v = to <;> simp [hvt] <;> omega
  | transfer u to k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    have hvu : v ≠ u := fun e => hv (by simp [Op.actor, e])
    have := le_moveOf (f := s.shares) (b := to) (k := k) hvu
    refine ⟨Nat.le_refl _, ?_⟩
    simp only; split <;> omega
  | wrap u k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    have hvu : v ≠ u := fun e => hv (by simp [Op.actor, e])
    refine ⟨Nat.le_refl _, ?_⟩
    simp only [upd_other hvu]
    by_cases hw : v = c.wrapper
    · subst hw; simp only [ite_true, moveOf_to hvu]; omega
    · simp only [hw, ite_false, moveOf_other hvu hw]; exact Nat.le_refl _
  | unwrap u k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hk, _, hu, _⟩, rfl⟩ := hs
    have hvu : v ≠ u := fun e => hv (by simp [Op.actor, e])
    refine ⟨Nat.le_refl _, ?_⟩
    simp only [upd_other hvu]
    have h1 := le_sumTo s.weusd hu
    have h2 := h.weusd_sum
    have h3 := h.wrapped
    by_cases hw : v = c.wrapper
    · subst hw; simp only [ite_true, moveOf_from (Ne.symm hvu)]; omega
    · simp only [hw, ite_false, moveOf_other hw hvu]; exact Nat.le_refl _
  | weusdTransfer u to k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    have hvu : v ≠ u := fun e => hv (by simp [Op.actor, e])
    exact ⟨Nat.le_refl _, Nat.add_le_add_left (le_moveOf hvu) _⟩
  | claim u j to =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    have hvu : v ≠ u := fun e => hv (by simp [Op.actor, e])
    refine ⟨?_, Nat.le_refl _⟩
    simp only [hvu, false_and, ite_false]; split <;> omega
  | reprice p =>
    simp only [step, Option.some.injEq] at hs
    subst hs; exact ⟨Nat.le_refl _, Nat.le_refl _⟩
  | donate u j d =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    have hvu : v ≠ u := fun e => hv (by simp [Op.actor, e])
    simp [hvu]
  | clawback j d =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨Nat.le_refl _, Nat.le_refl _⟩

/-- `f` summed over the members of `A`. -/
def among (c : Config) (A : Nat → Bool) (f : Nat → Nat) : Nat :=
  sumTo c.users fun u => if A u then f u else 0

/-- **No coalition can profit.** Take any set `A` of accounts and any sequence of calls that
only they sign: minting, redeeming, transferring, wrapping, claiming, donating, in any order,
at any size, with the oracle reporting whatever prices suit them. If they finish with at least
the shares they started with, they hold no more of any asset than they started with. -/
theorem no_coalition_profits {c : Config} (hc : c.Valid) {s s' : State} {ops : List Op}
    {A : Nat → Bool} {i : Nat} (hi : i < c.assets) (h : Inv c s) (hsol : Solvent s i)
    (hops : ∀ op, op ∈ ops → op.spares i)
    (hsigned : ∀ op, op ∈ ops → ∀ u, op.actor = some u → A u = true)
    (hr : run c s ops = some s')
    (hshares : among c A (s.equity c) ≤ among c A (s'.equity c)) :
    among c A (s'.wealth i) ≤ among c A (s.wealth i) := by
  have hinv' := run_inv hc h hr
  have hsol' := run_solvent hc h hsol hops hr
  have key := run_induct (c := c)
    (ok := fun op => op.spares i ∧ ∀ u, op.actor = some u → A u = true)
    (P := fun t => Inv c t ∧ t.units c i = s.units c i ∧
      ∀ v, A v = false → s.wealth i v ≤ t.wealth i v ∧ s.equity c v ≤ t.equity c v)
    (fun t t' op hop ⟨ht, hu, hb⟩ hs => by
      refine ⟨step_inv hc ht hs, (step_units hi ht hop.1 hs).trans hu, fun v hv => ?_⟩
      have hna : op.actor ≠ some v := fun e => by simp [hop.2 v e] at hv
      have h1 := step_bystander (i := i) ht hna hs
      have h2 := hb v hv
      exact ⟨Nat.le_trans h2.1 h1.1, Nat.le_trans h2.2 h1.2⟩)
    ops s s' (fun op ho => ⟨hops op ho, hsigned op ho⟩)
    ⟨h, rfl, fun _ _ => ⟨Nat.le_refl _, Nat.le_refl _⟩⟩ hr
  obtain ⟨_, hunits, hby⟩ := key
  have others : ∀ {f g : Nat → Nat}, (∀ v, A v = false → f v ≤ g v) →
      sumTo c.users (fun u => if A u then 0 else f u)
        ≤ sumTo c.users (fun u => if A u then 0 else g u) := fun hfg =>
    sumTo_le fun u _ => by cases hAu : A u <;> simp [hfg u, hAu]
  have e1 := others fun v hv => (hby v hv).2
  have e2 := others fun v hv => (hby v hv).1
  have t1 := sumTo_split c.users A (s.equity c)
  have t2 := sumTo_split c.users A (s'.equity c)
  have t3 := h.total_eq_equity hc
  have t4 := hinv'.total_eq_equity hc
  have htot : s.total ≤ s'.total := by simp only [among] at hshares; omega
  have hpool : s.pool i ≤ s'.pool i := by
    refine Nat.le_of_mul_le_mul_right ?_ (hinv'.total_pos hc)
    exact Nat.le_trans (backing_never_falls hc hi h hops hr) (Nat.mul_le_mul_left _ htot)
  have w1 := sumTo_split c.users A (s.wealth i)
  have w2 := sumTo_split c.users A (s'.wealth i)
  have w3 : sumTo c.users (s.wealth i) = _ :=
    sumTo_add c.users (fun u => s.wallet u i) (fun u => s.claims u i)
  have w4 : sumTo c.users (s'.wealth i) = _ :=
    sumTo_add c.users (fun u => s'.wallet u i) (fun u => s'.claims u i)
  have c1 := h.claims_sum i hi
  have c2 := hinv'.claims_sum i hi
  simp only [among, State.units, State.pool, Solvent] at *
  omega

/-! ## The oracle never decides who owns what -/

/-- The state with its valuation erased. -/
def State.holdings (s : State) : State := { s with price := fun _ => 0, nav := 0 }

/-- The operation with any oracle prices erased. -/
def Op.blind : Op → Op
  | .reprice _ => .reprice fun _ => 0
  | op => op

theorem map_guard {p : Prop} [Decidable p] {a b : State} (h : a.holdings = b.holdings) :
    (if p then some a else none).map State.holdings
      = (if p then some b else none).map State.holdings := by
  by_cases hp : p <;> simp [hp, h]

theorem step_holdings {c : Config} {s t : State} (op : Op) (h : s.holdings = t.holdings) :
    (step c s op).map State.holdings = (step c t op).map State.holdings := by
  obtain ⟨cu, re, pr, to, na, sh, cl, we, su, wa⟩ := s
  obtain ⟨cu', re', pr', to', na', sh', cl', we', su', wa'⟩ := t
  simp only [State.holdings, State.mk.injEq] at h
  obtain ⟨rfl, rfl, -, rfl, -, rfl, rfl, rfl, rfl, rfl⟩ := h
  cases op <;> first | rfl | exact map_guard rfl

/-- **Prices have no say over ownership.** Give two vaults with the same holdings the same
calls but completely different oracle histories. They end with the same tokens, shares,
claims and weUSD in the same hands. (Amounts are in shares: a payment stated in dollars
does look at NAV, see `payment_is_exact`.) -/
theorem oracle_cannot_move_assets {c : Config} :
    ∀ (ops ops' : List Op) (s t : State), s.holdings = t.holdings →
      ops.map Op.blind = ops'.map Op.blind →
      (run c s ops).map State.holdings = (run c t ops').map State.holdings
  | [], [], _, _, h, _ => by simp [run, h]
  | [], _ :: _, _, _, _, h => by simp at h
  | _ :: _, [], _, _, _, h => by simp at h
  | op :: ops, op' :: ops', s, t, h, hops => by
    simp only [List.map_cons, List.cons.injEq] at hops
    have hstep : (step c s op).map State.holdings = (step c t op').map State.holdings := by
      cases op <;> cases op' <;> simp only [Op.blind, reduceCtorEq] at hops <;>
        first
          | exact congrArg some h
          | (rw [hops.1]; exact step_holdings _ h)
          | exact absurd hops.1 (by simp)
    simp only [run]
    cases h1 : step c s op <;> cases h2 : step c t op' <;> simp [h1, h2] at hstep ⊢
    exact oracle_cannot_move_assets ops ops' _ _ hstep hops.2

end Elastic

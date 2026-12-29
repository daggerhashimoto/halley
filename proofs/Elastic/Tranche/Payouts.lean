import Elastic.Tranche.Books
/-!
# sUSD's claim never shrinks, and trades cannot cancel its payouts

A gain is safe once it is paid. Until then a fall in price cancels it: see
`Limits.a_gain_nobody_collects_is_lost_in_a_fall`. While eUSD is `Live` and one weUSD costs less
than a quarter of the sUSD seed, trades can keep no more than the last step of a rise from being
paid: see `Elastic.Tranche.Coverage`, which also excludes a launch at a price below two stroops.
-/
namespace Elastic.Tranche

theorem payouts_susd_le {c : Config} {s s' : State} {op : Op} {u : Nat}
    (hop : op.actor ≠ some u) (hs : step c s op = some s') : s.susd u ≤ s'.susd u := by
  cases op with
  | syncEpoch =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    unfold State.epoch; split <;> exact Nat.le_refl _
  | transferSenior v to k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact le_moveOf fun e => hop (by rw [e]; rfl)
  | mintSenior v x =>
    simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    have : u ≠ v := fun e => hop (by rw [e]; rfl)
    simp [upd, this]
  | redeemSenior v k to =>
    simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    have : u ≠ v := fun e => hop (by rw [e]; rfl)
    rcases settleIfLive_cases s with e | e <;> simp [upd, this, e]
  | mintJunior v x =>
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact Nat.le_refl _
  | redeemJunior v k to =>
    simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact Nat.le_refl _
  | transferJunior _ _ _ | send _ _ _ | donate _ _ | wrap _ _ | unwrap _ _ | reprice _ _ _ =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact Nat.le_refl _

theorem payouts_redemptions_snoc (ops : List Op) (op : Op) :
    (redemptions (ops ++ [op]) : Rat) = redemptions ops + if op.isRedeemSenior then 1 else 0 := by
  have : redemptions (ops ++ [op]) = redemptions ops + if op.isRedeemSenior then 1 else 0 := by
    simp [redemptions, List.countP_append, List.countP_cons]
  rw [this]; split <;> simp [Rat.add_zero]

theorem payouts_share_le {L S : Nat} (hL : 0 < L) (h : L ≤ S) : 1 / (S : Rat) ≤ 1 / (L : Rat) := by
  rw [frac_le_frac (cast_pos (by omega)) (cast_pos hL)]
  have : (L : Rat) ≤ S := by exact_mod_cast h
  grind

/-- **An sUSD share's claim never falls**, through any prices and any trades, except by rounding.
Each redemption costs all remaining shares together at most a stroop (`step_claim`). This adds
that up over a run, as if only the locked seed remained. -/
theorem claim_never_falls {c : Config} (hc : c.Valid) {s s' : State} {ops : List Op}
    (h : Inv c s) (hr : run c s ops = some s') :
    s.claim ≤ s'.claim + redemptions ops / c.lockedSenior := by
  have hL := hc.lockedSenior_pos
  refine (run_induct (ok := fun _ => True) (P := fun done t => Inv c t ∧
    s.claim ≤ t.claim + redemptions done / c.lockedSenior)
    ?_ ops [] s s' (fun _ _ => trivial) ⟨h, ?_⟩ hr).2
  · intro done t t' op _ ⟨hi, hp⟩ hs
    have hi' := step_inv hi hs
    refine ⟨hi', ?_⟩
    have h1 := step_claim hc hi hs
    have h2 := payouts_share_le hL (S := t'.shares) (by have := hi'.shares_sum; omega)
    rw [payouts_redemptions_snoc]
    split at h1 <;> simp_all <;> grind
  · simp only [redemptions, List.countP_nil]; grind

/-- **For a holder who does nothing**, that is at most a stroop per redemption by others,
however many shares they hold. -/
theorem holder_claim_never_falls {c : Config} (hc : c.Valid) {s s' : State} {ops : List Op}
    {u : Nat} (hu : u < c.users) (h : Inv c s) (hops : ∀ op, op ∈ ops → op.actor ≠ some u)
    (hr : run c s ops = some s') :
    s.susd u * s.claim ≤ s'.susd u * s'.claim + redemptions ops := by
  refine (run_induct (ok := fun op => op.actor ≠ some u) (P := fun done t => Inv c t ∧
    s.susd u * s.claim ≤ t.susd u * t.claim + redemptions done)
    ?_ ops [] s s' hops ⟨h, ?_⟩ hr).2
  · intro done t t' op hop ⟨hi, hp⟩ hs
    have hi' := step_inv hi hs
    refine ⟨hi', ?_⟩
    have hS := cast_pos (hi'.shares_pos hc)
    have hk : (t.susd u : Rat) ≤ t'.susd u := by exact_mod_cast payouts_susd_le hop hs
    have hk' : (t'.susd u : Rat) ≤ t'.shares := by
      exact_mod_cast Nat.le_trans (Nat.le_add_left _ _) (hi'.holder_le hu)
    have h1 := Rat.mul_le_mul_of_nonneg_left (step_claim hc hi hs) (cast_nonneg (t.susd u))
    have h0 : 0 ≤ t'.claim := frac_nonneg (cast_nonneg _) hS
    have h2 := Rat.mul_le_mul_of_nonneg_right hk h0
    have h3 : (t.susd u : Rat) * (1 / t'.shares) ≤ 1 := by
      have e : (t.susd u : Rat) * (1 / t'.shares) = t.susd u / t'.shares := by grind
      rw [e, frac_le hS]; grind
    rw [payouts_redemptions_snoc]
    split at h1 <;> grind
  · simp only [redemptions, List.countP_nil]; grind

/-- sUSD still has a claim after any run with fewer redemptions than the locked seed's claim in
stroops: at least 500 million at launch. -/
theorem claim_stays_positive {c : Config} (hc : c.Valid) {s s' : State} {ops : List Op}
    (h : Inv c s) (hr : run c s ops = some s') (hfew : redemptions ops < c.lockedSenior * s.claim) :
    0 < s'.nav := by
  refine Nat.pos_of_ne_zero fun h0 => ?_
  have hL := cast_pos hc.lockedSenior_pos
  have h1 := claim_never_falls hc h hr
  have e : s'.claim = 0 := by rw [State.claim, h0]; grind
  rw [e, Rat.zero_add, le_frac hL] at h1
  grind

/-- **The mark only rises when sUSD is paid for the rise**, in full and up to a price that has
been reached. -/
theorem settle_pays_for_the_mark {s : State} (hm : 0 < s.mark) (d : Nat) :
    (s.settle d).nav = s.nav + s.yieldTo (s.settle d).mark ∧ s.mark ≤ (s.settle d).mark ∧
      ((s.settle d).mark = s.mark ∨ (s.settle d).mark ≤ s.rate) := by
  rcases settle_spec hm d with e | ⟨_, h1, h2, h3, _⟩
  · rw [e, yieldTo_mark]; exact ⟨rfl, Nat.le_refl _, .inl rfl⟩
  · exact ⟨h3, Nat.le_of_lt h1, .inr h2⟩

/-- Paying for a rise in two steps, from `a` to `h` and from `h` to `x`. -/
theorem payouts_two_rises {a h x : Rat} (ha : 0 < a) (h1 : a ≤ h) (h2 : h ≤ x) :
    20 * x / (13 * a + 7 * x) ≤ 20 * h / (13 * a + 7 * h) * ((7 * h + 13 * x) / (20 * h)) := by
  have hh : 0 < h := by grind
  have hx : 0 < x := by grind
  have e : 20 * h / (13 * a + 7 * h) * ((7 * h + 13 * x) / (20 * h))
      = (7 * h + 13 * x) / (13 * a + 7 * h) := by
    have : 13 * a + 7 * h ≠ 0 := by grind
    grind
  rw [e, frac_le_frac (by grind) (by grind)]
  have := Rat.mul_nonneg (a := x - h) (b := x - a) (by grind) (by grind)
  grind

theorem payouts_growth_le {h x : Rat} (hh : 0 < h) (h2 : h ≤ x) :
    (7 * h + 13 * x) / (20 * h) ≤ x / h := by
  rw [frac_le_frac (by grind) hh]
  have := Rat.mul_nonneg (a := x - h) (b := h) (by grind) (by grind)
  grind

/-- One more call: `c₀` is the first claim, `c` and `c'` the claims before and after the call. -/
theorem payouts_absorb {a h x c₀ c c' n L : Rat} (ha : 0 < a) (h1 : a ≤ h) (h2 : h ≤ x)
    (hc₀ : 0 ≤ c₀) (hn : 0 ≤ n) (hL : 0 < L)
    (hp : c₀ * (20 * h / (13 * a + 7 * h)) ≤ c + 2 * n * (h / a) / L)
    (hq : c * ((7 * h + 13 * x) / (20 * h)) ≤ c' + 2 / L) :
    c₀ * (20 * x / (13 * a + 7 * x)) ≤ c' + 2 * (n + 1) * (x / a) / L := by
  have hh : 0 < h := by grind
  have f1 := payouts_two_rises ha h1 h2
  have f2 := payouts_growth_le hh h2
  have f3 : 1 ≤ x / a := by rw [le_frac ha]; grind
  have hm : 0 ≤ (7 * h + 13 * x) / (20 * h) := frac_nonneg (by grind) (by grind)
  generalize (7 * h + 13 * x) / (20 * h) = m at *
  generalize 20 * x / (13 * a + 7 * x) = φ' at *
  generalize 20 * h / (13 * a + 7 * h) = φ at *
  have g1 := Rat.mul_le_mul_of_nonneg_left f1 hc₀
  have g2 := Rat.mul_le_mul_of_nonneg_right hp hm
  have he : 0 ≤ 2 * n * (h / a) / L :=
    frac_nonneg (Rat.mul_nonneg (by grind) (frac_nonneg (by grind) ha)) hL
  have g3 := Rat.mul_le_mul_of_nonneg_left f2 he
  have e3 : 2 * n * (h / a) / L * (x / h) = 2 * n * (x / a) / L := by grind
  have g4 : 2 / L ≤ 2 * (x / a) / L := by
    rw [frac_le_frac hL hL]
    exact Rat.mul_le_mul_of_nonneg_right (by grind) (Rat.le_of_lt hL)
  have e4 : 2 * (n + 1) * (x / a) / L = 2 * n * (x / a) / L + 2 * (x / a) / L := by grind
  rw [e4]; rw [e3] at g3
  grind

/-- What sUSD is paid for a rise to `x` is worth the rise, less one rounding. -/
theorem payouts_yield_growth {c : Config} (hc : c.Valid) {s : State} (h : Inv c s) {x : Nat}
    (hx : s.mark ≤ x) :
    s.claim * ((7 * s.mark + 13 * x) / (20 * s.mark))
      ≤ ((s.nav + s.yieldTo x : Nat) : Rat) / s.shares + 1 / c.lockedSenior := by
  have hm := cast_pos h.mark_pos
  have hS := cast_pos (h.shares_pos hc)
  have hle : 1 / (s.shares : Rat) ≤ 1 / c.lockedSenior :=
    payouts_share_le hc.lockedSenior_pos (by have := h.shares_sum; omega)
  refine Rat.le_trans ?_ (Rat.add_le_add_left.2 hle)
  have hfl : (s.nav : Rat) * (x - s.mark) * 6500
      ≤ s.yieldTo x * (s.mark * 10000) + s.mark * 10000 := by
    rcases Nat.eq_or_lt_of_le hx with e | hlt
    · rw [← e, yieldTo_mark]; grind
    · rw [yieldTo_of_lt h.mark_pos hlt, ← cast_sub hx]
      have := lt_floor_mul (a := s.nav * (x - s.mark)) (b := yieldShareBps)
        (Nat.mul_pos h.mark_pos (by decide : 0 < bpsDenominator))
      exact_mod_cast Nat.le_of_lt this
  have e1 : (s.nav : Rat) / s.shares * ((7 * s.mark + 13 * x) / (20 * s.mark))
      = (s.nav * (7 * s.mark + 13 * x)) / (s.shares * (20 * s.mark)) := by grind
  have e2 : ((s.nav + s.yieldTo x : Nat) : Rat) / s.shares + 1 / s.shares
      = (s.nav + s.yieldTo x + 1) / s.shares := by grind
  rw [State.claim, e1, e2, frac_le_frac (Rat.mul_pos hS (by grind)) hS]
  have := Rat.mul_le_mul_of_nonneg_right hfl (Rat.le_of_lt hS)
  grind

theorem payouts_settle_growth {c : Config} (hc : c.Valid) {s : State} (h : Inv c s) (d : Nat) :
    s.claim * ((7 * s.mark + 13 * (s.settle d).mark) / (20 * s.mark))
      ≤ (s.settle d).claim + 1 / c.lockedSenior := by
  have := payouts_yield_growth hc h (settle_mark_le h.mark_pos d)
  rwa [← (settle_pays_for_the_mark h.mark_pos d).1] at this

/-- What a redemption's rounding costs each share that remains. -/
theorem payouts_exit_claim {c : Config} (hc : c.Valid) {t : State} (h : Inv c t) {u k : Nat}
    (hu : u < c.users) (hk : k ≤ t.susd u) :
    t.claim ≤ ((t.nav - mulDivCeil t.nav k t.shares : Nat) : Rat) / (t.shares - k : Nat)
      + 1 / (t.shares - k : Nat) := by
  have hle := h.holder_le hu
  have hL := hc.lockedSenior_pos
  have hS := h.shares_pos hc
  have hpos : 0 < t.shares - k := by omega
  have hceil : mulDivCeil t.nav k t.shares ≤ t.nav := by
    rw [ceil_le_iff hS]; exact Nat.mul_le_mul_left _ (by omega)
  have hcost : (mulDivCeil t.nav k t.shares : Rat) * t.shares < t.nav * k + t.shares := by
    exact_mod_cast ceil_mul_lt (a := t.nav) (b := k) hS
  have e : ∀ a b : Rat, a / b + 1 / b = (a + 1) / b := fun a b => by grind
  rw [State.claim, e, frac_le_frac (cast_pos hS) (cast_pos hpos), cast_sub hceil,
    cast_sub (by omega)]
  grind

/-- Every operation pays for the rise in the mark that it records. A redemption's own rounding and
the payment's are the two in `2 / c.lockedSenior`. -/
theorem payouts_step_growth {c : Config} (hc : c.Valid) {s s' : State} {op : Op} (h : Inv c s)
    (hs : step c s op = some s') :
    s.mark ≤ s'.mark ∧
      s.claim * ((7 * s.mark + 13 * s'.mark) / (20 * s.mark)) ≤ s'.claim + 2 / c.lockedSenior := by
  have hLp := cast_pos hc.lockedSenior_pos
  have hL : 0 ≤ 1 / (c.lockedSenior : Rat) := frac_nonneg (by decide) hLp
  have e2 : 2 / (c.lockedSenior : Rat) = 1 / c.lockedSenior + 1 / c.lockedSenior := by grind
  have settled : ∀ (d : Nat) (s'' : State), s''.mark = (s.settle d).mark →
      (s.settle d).claim ≤ s''.claim + 1 / c.lockedSenior → s.mark ≤ s''.mark ∧
      s.claim * ((7 * s.mark + 13 * s''.mark) / (20 * s.mark)) ≤ s''.claim + 2 / c.lockedSenior :=
    fun d s'' hm hcl => by
      have := payouts_settle_growth hc h d
      rw [hm]
      exact ⟨settle_mark_le h.mark_pos d, by grind⟩
  have same : s'.mark = s.mark → s'.claim = s.claim → s.mark ≤ s'.mark ∧
      s.claim * ((7 * s.mark + 13 * s'.mark) / (20 * s.mark)) ≤ s'.claim + 2 / c.lockedSenior :=
    fun hm hcl => by
      have := cast_pos h.mark_pos
      have e1 : (7 * (s.mark : Rat) + 13 * s.mark) / (20 * s.mark) = 1 := by grind
      rw [hm, hcl, e1]
      exact ⟨Nat.le_refl _, by grind⟩
  cases op with
  | mintSenior u x =>
    simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, _, _, hnav, _⟩, rfl⟩ := hs
    refine settled 0 _ rfl ?_
    have hS := (h.settle 0).shares_pos hc
    generalize s.settle 0 = t at *
    have hpos : 0 < t.shares + mulDivFloor (t.usd x) t.shares t.nav := by omega
    have := floor_mul_le (t.usd x) t.shares t.nav
    have hN : t.nav * (t.shares + mulDivFloor (t.usd x) t.shares t.nav)
        ≤ (t.nav + t.usd x) * t.shares := by grind
    have : t.claim ≤ ((t.nav + t.usd x : Nat) : Rat)
        / (t.shares + mulDivFloor (t.usd x) t.shares t.nav : Nat) := by
      rw [State.claim, frac_le_frac (cast_pos hS) (cast_pos hpos)]
      exact_mod_cast hN
    simp only [State.claim] at *
    grind
  | redeemSenior u k to =>
    have hinv := step_inv h hs
    have hle : 1 / (s'.shares : Rat) ≤ 1 / c.lockedSenior :=
      payouts_share_le hc.lockedSenior_pos (by have := hinv.shares_sum; omega)
    simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨hu, _, _, hk, _⟩, rfl⟩ := hs
    have key := payouts_exit_claim hc h.settleIfLive hu hk
    rcases settleIfLive_cases s with e | e <;> rw [e] at key hle ⊢
    · refine ⟨Nat.le_refl _, ?_⟩
      have hm := cast_pos h.mark_pos
      have e1 : (7 * (s.mark : Rat) + 13 * s.mark) / (20 * s.mark) = 1 := by grind
      simp only [State.claim] at *
      rw [e1]; grind
    · refine settled 0 _ rfl ?_
      simp only [State.claim] at *
      grind
  | mintJunior u x =>
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact settled x _ rfl (by simp only [State.claim]; grind)
  | redeemJunior u k to =>
    simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact settled 0 _ rfl (by simp only [State.claim]; grind)
  | syncEpoch =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    rw [epoch_eq_settle h.mark_pos]
    exact settled 0 _ rfl (by grind)
  | transferSenior _ _ _ | transferJunior _ _ _ | send _ _ _ | donate _ _ | wrap _ _
  | unwrap _ _ | reprice _ _ _ =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact same rfl rfl

/-- Trades leave the price alone, and never move the mark above it. -/
theorem payouts_internal_step {c : Config} {s s' : State} {op : Op} (h : Inv c s)
    (hop : op.isInternal = true) (hle : s.mark ≤ s.rate) (hs : step c s op = some s') :
    s'.rate = s.rate ∧ s'.live = s.live ∧ s'.mark ≤ s.rate := by
  have settled : ∀ d, (s.settle d).mark ≤ s.rate := fun d => by
    rcases (settle_pays_for_the_mark h.mark_pos d).2.2 with e | e
    · rw [e]; exact hle
    · exact e
  cases op with
  | mintSenior u x =>
    simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨rfl, rfl, settled 0⟩
  | redeemSenior u k to =>
    simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    rcases settleIfLive_cases s with e | e <;> rw [e]
    · exact ⟨rfl, rfl, hle⟩
    · exact ⟨rfl, rfl, settled 0⟩
  | mintJunior u x =>
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨rfl, rfl, settled x⟩
  | redeemJunior u k to =>
    simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨rfl, rfl, settled 0⟩
  | syncEpoch =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    rw [epoch_eq_settle h.mark_pos]; exact ⟨rfl, rfl, settled 0⟩
  | transferSenior _ _ _ | transferJunior _ _ _ | send _ _ _ | donate _ _ =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨rfl, rfl, hle⟩
  | wrap _ _ | unwrap _ _ | reprice _ _ _ => simp [Op.isInternal] at hop

theorem payouts_mark_run {c : Config} (hc : c.Valid) {s s' : State} {ops : List Op}
    (h : Inv c s) (hr : run c s ops = some s') :
    s.mark ≤ s'.mark ∧ s.claim * (20 * s'.mark / (13 * s.mark + 7 * s'.mark))
      ≤ s'.claim + 2 * ops.length * (s'.mark / s.mark) / c.lockedSenior := by
  have hm := cast_pos h.mark_pos
  have hcl : 0 ≤ s.claim := frac_nonneg (cast_nonneg _) (cast_pos (h.shares_pos hc))
  refine (run_induct (ok := fun _ => True) (P := fun done t => Inv c t ∧ s.mark ≤ t.mark ∧
    s.claim * (20 * t.mark / (13 * s.mark + 7 * t.mark))
      ≤ t.claim + 2 * done.length * (t.mark / s.mark) / c.lockedSenior)
    ?_ ops [] s s' (fun _ _ => trivial) ⟨h, Nat.le_refl _, ?_⟩ hr).2
  · intro done t t' op _ ⟨hi, hle, hp⟩ hs
    obtain ⟨hle', hq⟩ := payouts_step_growth hc hi hs
    refine ⟨step_inv hi hs, Nat.le_trans hle hle', ?_⟩
    have := payouts_absorb hm (by exact_mod_cast hle) (by exact_mod_cast hle') hcl
      (cast_nonneg _) (cast_pos hc.lockedSenior_pos) hp hq
    simpa using this
  · have e : 20 * (s.mark : Rat) / (13 * s.mark + 7 * s.mark) = 1 := by grind
    rw [e]; simp only [List.length_nil]; grind

/-- **Splitting a payout costs sUSD little, for ordinary rises.** Once the mark has risen from `m`
to `m'`, sUSD's claim has grown by at least a factor `20 m' / (13 m + 7 m')`, however many payments
it took. Paid at once it would be `(7 m + 13 m') / (20 m)`. That is at least 6.28% against 6.5% for
a 10% rise, but 48% against 65% when the price doubles. The last term is rounding: at most two
stroops on the locked seed per call of any kind, times the rise. -/
theorem mark_never_outruns_payment {c : Config} (hc : c.Valid) {s s' : State} {ops : List Op}
    (h : Inv c s) (hr : run c s ops = some s') :
    s.claim * (20 * s'.mark / (13 * s.mark + 7 * s'.mark))
      ≤ s'.claim + 2 * ops.length * (s'.mark / s.mark) / c.lockedSenior := by
  exact (payouts_mark_run hc h hr).2

/-- **While eUSD is `Live`, anyone can collect a gain for sUSD** as soon as the collateral covers it
at 115%. -/
theorem anyone_can_collect {c : Config} {s : State} (hm : 0 < s.mark) (hlive : s.live = true)
    (howed : s.owed ≠ 0) (hroom : (s.nav + s.owed) * minCrBps ≤ s.total * bpsDenominator) :
    step c s .syncEpoch = some { s with nav := s.nav + s.owed, mark := s.rate } := by
  have hfl : s.nav + s.owed ≤ mulDivFloor s.total bpsDenominator minCrBps :=
    (le_floor_iff (by decide)).2 hroom
  have e : s.payable s.rate s.total = (s.owed, s.rate) := by
    have h1 : s.yieldTo s.rate = s.owed := rfl
    simp only [State.payable, h1]
    rw [ite_eq_right (by omega), ite_eq_left (by omega)]
  simp only [step, hlive, ite_true, epoch_eq_settle hm, State.settle, usd_zero, Nat.add_zero, e]

/-- **While the price stays the same, trades can delay a payout and shave a little off it, but not
cancel it** for the sUSD that stays. Let anyone trade in any way while eUSD is `Live`. Once the
collateral covers sUSD's claim and unpaid gain at 115%, one `sync_epoch` brings the claim
to at least what `mark_never_outruns_payment` says for the whole rise. If one weUSD cost at least
two stroops at launch and costs less than about a quarter of the sUSD seed,
`no_order_of_trades_holds_back_a_payout` says so for all but the last step of the rise, with no
condition on the collateral. -/
theorem no_order_of_trades_cancels_a_payout {c : Config} (hc : c.Valid) {s s' : State}
    {ops : List Op} (h : Inv c s) (hlive : s.live = true) (hrise : s.mark ≤ s.rate)
    (hops : ∀ op, op ∈ ops → op.isInternal = true) (hr : run c s ops = some s')
    (hroom : (s'.nav + s'.owed) * minCrBps ≤ s'.total * bpsDenominator) :
    ∃ s'', step c s' .syncEpoch = some s'' ∧
      s.claim * (20 * s.rate / (13 * s.mark + 7 * s.rate))
        ≤ s''.claim + 2 * (ops.length + 1) * (s.rate / s.mark) / c.lockedSenior := by
  have hi := run_inv h hr
  obtain ⟨hrate, hl, hle⟩ : s'.rate = s.rate ∧ s'.live = s.live ∧ s'.mark ≤ s.rate :=
    (run_induct (ok := fun op => op.isInternal = true) (P := fun _ t => Inv c t ∧
      t.rate = s.rate ∧ t.live = s.live ∧ t.mark ≤ s.rate)
      (fun _ t t' op hop ⟨hi, h1, h2, h3⟩ hs => by
        have := payouts_internal_step hi hop (by rw [h1]; exact h3) hs
        rw [h1, h2] at this
        exact ⟨step_inv hi hs, this⟩)
      ops [] s s' hops ⟨h, rfl, rfl, hrise⟩ hr).2
  obtain ⟨hle0, hp⟩ := payouts_mark_run hc h hr
  have hq := payouts_yield_growth hc hi (x := s.rate) hle
  have hy : s'.yieldTo s.rate = s'.owed := by rw [State.owed, hrate]
  have hL := cast_pos hc.lockedSenior_pos
  have hL1 : 0 ≤ 1 / (c.lockedSenior : Rat) := frac_nonneg (by decide) hL
  obtain ⟨s'', hs, hpaid⟩ : ∃ s'', step c s' .syncEpoch = some s'' ∧
      ((s'.nav + s'.owed : Nat) : Rat) / s'.shares ≤ s''.claim := by
    by_cases howed : s'.owed = 0
    · have hs : step c s' .syncEpoch = some s'.epoch.2 := by simp [step, hl, hlive]
      refine ⟨_, hs, ?_⟩
      have := step_claim hc hi hs
      simpa [howed, Op.isRedeemSenior, Rat.add_zero, State.claim] using this
    · exact ⟨_, anyone_can_collect hi.mark_pos (hl.trans hlive) howed hroom, Rat.le_refl⟩
  refine ⟨s'', hs, ?_⟩
  rw [hy] at hq
  refine payouts_absorb (cast_pos h.mark_pos) (by exact_mod_cast hle0) (by exact_mod_cast hle)
    (frac_nonneg (cast_nonneg _) (cast_pos (h.shares_pos hc))) (cast_nonneg _) hL hp ?_
  have e2 : 2 / (c.lockedSenior : Rat) = 1 / c.lockedSenior + 1 / c.lockedSenior := by grind
  rw [e2]; grind

end Elastic.Tranche

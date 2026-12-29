import Elastic.Tranche.Books
/-!
# Trades are fair to both sides

Each compares the pool right after gains are paid (`settle`) with the pool after the trade.
-/
namespace Elastic.Tranche

/-! ## Collateral after a trade -/

/-- Two amounts together are worth at least what they are worth apart. -/
theorem Trades.usd_add_le (s : State) (a b : Nat) : s.usd a + s.usd b ≤ s.usd (a + b) := by
  rcases Nat.eq_zero_or_pos s.eusdShares with h | h
  · simp [State.usd, mulDivFloor, h]
  · unfold State.usd
    rw [le_floor_iff h, Nat.add_mul, Nat.add_mul]
    exact Nat.add_le_add (floor_mul_le _ _ _) (floor_mul_le _ _ _)

theorem Trades.weusdFor_le {s : State} {v : Nat} (hv : v ≤ s.total) : s.weusdFor v ≤ s.weusd :=
  floor_le_self hv

/-- Paying out `v` of value takes at most `v` from the collateral. -/
theorem Trades.total_after_payout {s : State} (hp : 0 < s.eusdShares) {v : Nat}
    (hv : v ≤ s.total) : s.total ≤ s.usd (s.weusd - s.weusdFor v) + v := by
  rcases Nat.eq_zero_or_pos s.total with h0 | hA
  · omega
  have hout := Trades.weusdFor_le hv
  have h1 : s.weusdFor v * s.total ≤ s.weusd * v := floor_mul_le _ _ _
  have h2 : s.total * s.eusdShares ≤ s.weusd * s.eusdNav := floor_mul_le _ _ _
  suffices s.total - v ≤ s.usd (s.weusd - s.weusdFor v) by omega
  unfold State.usd
  rw [le_floor_iff hp]
  generalize s.weusdFor v = out at *
  generalize s.total = A at *
  generalize s.weusd = w at *
  generalize s.eusdNav = N at *
  generalize s.eusdShares = T at *
  obtain ⟨r, rfl⟩ := Nat.exists_eq_add_of_le hv
  obtain ⟨q, rfl⟩ := Nat.exists_eq_add_of_le hout
  rw [Nat.add_sub_cancel_left, Nat.add_sub_cancel_left]
  have h3 : (out + q) * r ≤ q * (v + r) := by grind
  refine Nat.le_of_mul_le_mul_right (c := v + r) ?_ hA
  calc r * T * (v + r) = r * ((v + r) * T) := by grind
    _ ≤ r * ((out + q) * N) := Nat.mul_le_mul_left _ h2
    _ = ((out + q) * r) * N := by grind
    _ ≤ (q * (v + r)) * N := Nat.mul_le_mul_right _ h3
    _ = q * N * (v + r) := by grind

/-- A deposit of `v` into a pot of `S` split in `n` parts is worth `v`, less at most one part. -/
theorem Trades.deposit_is_fair {S n v out W : Nat} (hS : 0 < S) (hn : 0 < n)
    (hout : out = mulDivFloor v n S) (hW : S + v ≤ W) :
    (v : Rat) ≤ out * ((W : Rat) / (n + out : Nat)) + (S : Rat) / n := by
  have h1 : v * n ≤ out * S + S := by rw [hout]; exact Nat.le_of_lt (lt_floor_mul hS)
  have h2 : v * ((n + out) * n) ≤ out * W * n + S * (n + out) := by
    have := Nat.mul_le_mul_left n h1
    have := Nat.mul_le_mul_left (out * n) hW
    have := Nat.zero_le (S * out)
    grind
  have hn' := cast_pos hn
  have hm : (0 : Rat) < (n + out : Nat) := cast_pos (by omega)
  have e : (out : Rat) * ((W : Rat) / (n + out : Nat)) + (S : Rat) / n
      = (out * W * n + S * (n + out : Nat)) / ((n + out : Nat) * n) := by
    have := Rat.ne_of_gt hn'
    have := Rat.ne_of_gt hm
    grind
  rw [e, le_frac (Rat.mul_pos hm hn')]
  exact_mod_cast h2

theorem Trades.junior_holder_le {c : Config} {s : State} (h : Inv c s) {u : Nat}
    (hu : u < c.users) : c.lockedJunior + s.xbasket u ≤ s.supply := by
  have := le_sumTo s.xbasket hu; have := h.supply_sum; omega

/-! ## Fairness -/

/-- **Leaving first is no advantage.** An sUSD redemption costs everyone who stays less than one
stroop in total, even in a shortfall. -/
theorem exits_do_not_hurt_those_who_stay {c : Config} (hc : c.Valid) {s s' : State}
    (h : Inv c s) {u k to : Nat} (hs : step c s (.redeemSenior u k to) = some s') :
    s'.shares * s.settleIfLive.susdPrice ≤ s'.shares * s'.susdPrice + 1 := by
  simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
  obtain ⟨⟨hu, _, _, hk, _⟩, rfl⟩ := hs
  have hle := h.settleIfLive.holder_le hu
  have hL := hc.lockedSenior_pos
  have hS := h.settleIfLive.shares_pos hc
  have hp := h.settleIfLive.price_pos
  generalize s.settleIfLive = t at *
  have hks : k ≤ t.shares := by omega
  have hshown : t.shown k ≤ t.worth := by
    unfold State.shown mulDivFloor
    rw [Nat.mul_comm]; exact floor_le_self hks
  have hv : t.shown k * t.shares ≤ k * t.worth := floor_mul_le _ _ _
  have htot := Trades.total_after_payout hp (Nat.le_trans hshown (Nat.min_le_right _ _))
  have hceil := ceil_mul_lt (a := t.nav) (b := k) hS
  have key : t.worth * (t.shares - k)
      ≤ (min (t.nav - mulDivCeil t.nav k t.shares) (t.usd (t.weusd - t.exitPays k)) + 1)
        * t.shares := by
    have hwn : t.worth ≤ t.nav := Nat.min_le_left _ _
    have hwt : t.worth ≤ t.total := Nat.min_le_right _ _
    unfold State.exitPays
    generalize t.usd (t.weusd - t.weusdFor (t.shown k)) = A' at *
    generalize t.shown k = v at *
    generalize mulDivCeil t.nav k t.shares = q at *
    generalize t.worth = W at *
    generalize t.total = A at *
    generalize t.nav = S at *
    obtain ⟨r, hr⟩ := Nat.exists_eq_add_of_le hks
    rw [hr] at hv hceil
    rw [hr, Nat.add_sub_cancel_left]
    have hnav : W * r ≤ (S - q + 1) * (k + r) := by
      have h1 : S * (k + r) ≤ (S - q + q) * (k + r) := Nat.mul_le_mul_right _ (by omega)
      have h2 : W * r ≤ S * r := Nat.mul_le_mul_right _ hwn
      grind
    have hcol : W * r ≤ (A' + 1) * (k + r) := by
      have h1 : W * (k + r) ≤ (A' + v) * (k + r) := Nat.mul_le_mul_right _ (by omega)
      grind
    rcases Nat.le_total (S - q) A' with hm | hm
    · rw [Nat.min_eq_left hm]; exact hnav
    · rw [Nat.min_eq_right hm]; exact hcol
  simp only [State.susdPrice]
  have hpos : 0 < t.shares - k := by omega
  have hS' := cast_pos hS
  have hpos' := cast_pos hpos
  change ((t.shares - k : Nat) : Rat) * ((t.worth : Rat) / t.shares) ≤ ((t.shares - k : Nat) : Rat)
    * (((min (t.nav - mulDivCeil t.nav k t.shares) (t.usd (t.weusd - t.exitPays k)) : Nat) : Rat)
      / ((t.shares - k : Nat) : Rat)) + 1
  generalize min (t.nav - mulDivCeil t.nav k t.shares) (t.usd (t.weusd - t.exitPays k)) = W' at *
  generalize t.shares - k = m at *
  have e1 : (m : Rat) * ((t.worth : Rat) / t.shares) = (t.worth * m) / t.shares := by grind
  have e2 : (m : Rat) * ((W' : Rat) / m) = W' := by
    have := Rat.ne_of_gt hpos'
    grind
  rw [e1, e2, frac_le hS']
  exact_mod_cast key

/-- **No trade lowers what an xBASKET is worth** once sUSD has been paid. -/
theorem trades_never_lower_xbasket {c : Config} (hc : c.Valid) {s s' : State} (h : Inv c s) :
    (∀ u x, step c s (.mintSenior u x) = some s' → (s.settle 0).xbasketPrice ≤ s'.xbasketPrice) ∧
    (∀ u k to, step c s (.redeemSenior u k to) = some s' →
      s.settleIfLive.xbasketPrice ≤ s'.xbasketPrice) ∧
    (∀ u x, step c s (.mintJunior u x) = some s' → (s.settle x).xbasketPrice ≤ s'.xbasketPrice) ∧
    (∀ u k to, step c s (.redeemJunior u k to) = some s' →
      (s.settle 0).xbasketPrice ≤ s'.xbasketPrice) := by
  refine ⟨fun u x hs => ?_, fun u k to hs => ?_, fun u x hs => ?_, fun u k to hs => ?_⟩
  · simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    have hJ := cast_pos ((h.settle 0).supply_pos hc)
    generalize s.settle 0 = t at *
    have h1 : t.total + t.usd x ≤ t.usd (t.weusd + x) := Trades.usd_add_le _ _ _
    have h2 : t.total - t.nav ≤ t.usd (t.weusd + x) - (t.nav + t.usd x) := by omega
    change ((t.total - t.nav : Nat) : Rat) / t.supply
      ≤ ((t.usd (t.weusd + x) - (t.nav + t.usd x) : Nat) : Rat) / t.supply
    rw [frac_le_frac hJ hJ]
    exact_mod_cast Nat.mul_le_mul_right _ h2
  · simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, _, _, hk, _⟩, rfl⟩ := hs
    have hJ := cast_pos (h.settleIfLive.supply_pos hc)
    have hS := h.settleIfLive.shares_pos hc
    have hp := h.settleIfLive.price_pos
    generalize s.settleIfLive = t at *
    have hwn : t.worth ≤ t.nav := Nat.min_le_left _ _
    have hwt : t.worth ≤ t.total := Nat.min_le_right _ _
    have hshown : t.shown k ≤ t.worth := by
      unfold State.shown mulDivFloor
      rw [Nat.mul_comm]; exact floor_le_self hk
    have hceil : t.shown k ≤ mulDivCeil t.nav k t.shares := by
      refine Nat.le_trans ?_ (floor_le_ceil _ _ _)
      unfold State.shown mulDivFloor
      rw [Nat.mul_comm]; exact floor_mono _ hwn (Nat.le_refl k)
    have hq : mulDivCeil t.nav k t.shares ≤ t.nav := by
      rw [ceil_le_iff hS]; exact Nat.mul_le_mul_left _ hk
    have h1 := Trades.total_after_payout hp (Nat.le_trans hshown hwt)
    have h2 : t.total - t.nav
        ≤ t.usd (t.weusd - t.exitPays k) - (t.nav - mulDivCeil t.nav k t.shares) := by
      unfold State.exitPays; omega
    change ((t.total - t.nav : Nat) : Rat) / t.supply
      ≤ ((t.usd (t.weusd - t.exitPays k) - (t.nav - mulDivCeil t.nav k t.shares) : Nat) : Rat)
        / t.supply
    rw [frac_le_frac hJ hJ]
    exact_mod_cast Nat.mul_le_mul_right _ h2
  · simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, _, _, hG, _⟩, rfl⟩ := hs
    have hJ := (h.settle x).supply_pos hc
    generalize s.settle x = t at *
    have h1 : t.total + t.usd x ≤ t.usd (t.weusd + x) := Trades.usd_add_le _ _ _
    have h2 := floor_mul_le (t.usd x) t.supply t.juniorNav
    have hG' : t.juniorNav = t.total - t.nav := rfl
    have h3 : t.juniorNav + t.usd x ≤ t.usd (t.weusd + x) - t.nav := by omega
    change ((t.juniorNav : Nat) : Rat) / t.supply
      ≤ ((t.usd (t.weusd + x) - t.nav : Nat) : Rat)
        / ((t.supply + mulDivFloor (t.usd x) t.supply t.juniorNav : Nat) : Rat)
    rw [frac_le_frac (cast_pos hJ) (cast_pos (by omega))]
    have h4 := Nat.mul_le_mul_right t.supply h3
    have : t.juniorNav * (t.supply + mulDivFloor (t.usd x) t.supply t.juniorNav)
        ≤ (t.usd (t.weusd + x) - t.nav) * t.supply := by grind
    exact_mod_cast this
  · simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hu, _, _, hk, hkJ, hclaim, _⟩, rfl⟩ := hs
    have hJ := (h.settle 0).supply_pos hc
    have hlt := Trades.junior_holder_le (h.settle 0) hu
    have hL := hc.lockedJunior_pos
    have hp := (h.settle 0).price_pos
    generalize s.settle 0 = t at *
    have hv : mulDivFloor (t.total - (t.nav + t.owed)) k t.supply ≤ t.total - (t.nav + t.owed) :=
      floor_le_self hkJ
    have h1 := Trades.total_after_payout (s := t) hp (Nat.le_trans hv (Nat.sub_le _ _))
    have h2 := floor_mul_le (t.total - (t.nav + t.owed)) k t.supply
    change ((t.total - t.nav : Nat) : Rat) / t.supply
      ≤ ((t.usd (t.weusd - t.weusdFor (mulDivFloor (t.total - (t.nav + t.owed)) k t.supply))
        - t.nav : Nat) : Rat) / ((t.supply - k : Nat) : Rat)
    rw [frac_le_frac (cast_pos hJ) (cast_pos (by omega))]
    generalize t.usd (t.weusd - t.weusdFor (mulDivFloor (t.total - (t.nav + t.owed)) k t.supply))
      = A' at *
    generalize mulDivFloor (t.total - (t.nav + t.owed)) k t.supply = v at *
    have h3 : (t.total - (t.nav + t.owed)) * k ≤ (t.total - t.nav) * k :=
      Nat.mul_le_mul_right _ (by omega)
    have h4 : t.total - t.nav ≤ A' - t.nav + v := by omega
    have h5 := Nat.mul_le_mul_right t.supply h4
    have : (t.total - t.nav) * (t.supply - k) ≤ (A' - t.nav) * t.supply := by
      obtain ⟨r, hr⟩ := Nat.exists_eq_add_of_le hkJ
      rw [hr, Nat.add_sub_cancel_left]
      rw [hr] at h2 h5
      grind
    exact_mod_cast this

/-- **An sUSD deposit buys what it pays for**, less at most the value of one raw share. -/
theorem senior_deposit_is_fair {c : Config} (hc : c.Valid) {s s' : State} (h : Inv c s) {u x : Nat}
    (hs : step c s (.mintSenior u x) = some s') :
    (s.usd x : Rat) ≤ (s'.susd u - s.susd u : Rat) * s'.susdPrice + (s.settle 0).susdPrice := by
  simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
  obtain ⟨⟨_, _, _, _, hnav, hsolv, _⟩, rfl⟩ := hs
  have hS := (h.settle 0).shares_pos hc
  change ((s.settle 0).usd x : Rat) ≤ (_ - (s.settle 0).susd u : Rat) * _ + _
  generalize s.settle 0 = t at *
  have h1 : t.total + t.usd x ≤ t.usd (t.weusd + x) := Trades.usd_add_le _ _ _
  have hw : t.worth = t.nav := Nat.min_eq_left hsolv
  have hfair := Trades.deposit_is_fair (Nat.pos_of_ne_zero hnav) hS
    (rfl : _ = mulDivFloor (t.usd x) t.shares t.nav)
    (Nat.le_min.2 ⟨Nat.le_refl _, by omega⟩ :
      t.nav + t.usd x ≤ min (t.nav + t.usd x) (t.usd (t.weusd + x)))
  simp only [State.susdPrice, hw, upd_same]
  have e : ((t.susd u + mulDivFloor (t.usd x) t.shares t.nav : Nat) : Rat) - t.susd u
      = mulDivFloor (t.usd x) t.shares t.nav := by
    rw [Rat.natCast_add]; grind
  rw [e]
  exact hfair

/-- **So does an xBASKET deposit**, less at most the value of one raw xBASKET. -/
theorem junior_deposit_is_fair {c : Config} (hc : c.Valid) {s s' : State} (h : Inv c s) {u x : Nat}
    (hs : step c s (.mintJunior u x) = some s') :
    (s.usd x : Rat)
      ≤ (s'.xbasket u - s.xbasket u : Rat) * s'.xbasketPrice + (s.settle x).xbasketPrice := by
  simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
  obtain ⟨⟨_, _, _, _, hG, _⟩, rfl⟩ := hs
  have hJ := (h.settle x).supply_pos hc
  change ((s.settle x).usd x : Rat) ≤ (_ - (s.settle x).xbasket u : Rat) * _ + _
  generalize s.settle x = t at *
  have h1 : t.total + t.usd x ≤ t.usd (t.weusd + x) := Trades.usd_add_le _ _ _
  have hG' : t.juniorNav = t.total - t.nav := rfl
  have hfair := Trades.deposit_is_fair (Nat.pos_of_ne_zero hG) hJ
    (rfl : _ = mulDivFloor (t.usd x) t.supply t.juniorNav)
    (by omega : t.juniorNav + t.usd x ≤ t.usd (t.weusd + x) - t.nav)
  simp only [State.xbasketPrice, upd_same]
  have e : ((t.xbasket u + mulDivFloor (t.usd x) t.supply t.juniorNav : Nat) : Rat) - t.xbasket u
      = mulDivFloor (t.usd x) t.supply t.juniorNav := by
    rw [Rat.natCast_add]; grind
  rw [e]
  exact hfair

/-- **xBASKET leaves at its value net of what sUSD is still owed**: `k` of them are paid that much,
less at most a stroop and the value of one raw weUSD. -/
theorem junior_exit_is_fair {c : Config} (hc : c.Valid) {s s' : State} (h : Inv c s) {u k to : Nat}
    (hs : step c s (.redeemJunior u k to) = some s') :
    let t := s.settle 0
    (k : Rat) * ((t.total : Rat) - t.nav - t.owed) / t.supply
      ≤ (s.weusd - s'.weusd : Rat) * s.weusdPrice + 1 + s.weusdPrice := by
  simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
  obtain ⟨⟨_, _, _, _, _, hkJ, hclaim, _⟩, rfl⟩ := hs
  have hJ := (h.settle 0).supply_pos hc
  have hp := (h.settle 0).price_pos
  intro t
  change (k : Rat) * ((t.total : Rat) - t.nav - t.owed) / t.supply
    ≤ (t.weusd - ((t.weusd - t.weusdFor (mulDivFloor (t.total - (t.nav + t.owed)) k t.supply)
      : Nat) : Rat)) * t.weusdPrice + 1 + t.weusdPrice
  change t.nav + t.owed < t.total at hclaim
  change k ≤ t.supply at hkJ
  change 0 < t.supply at hJ
  change 0 < t.eusdShares at hp
  generalize t = t at *
  have hv : mulDivFloor (t.total - (t.nav + t.owed)) k t.supply ≤ t.total - (t.nav + t.owed) :=
    floor_le_self hkJ
  have hout := Trades.weusdFor_le (s := t) (Nat.le_trans hv (Nat.sub_le _ _))
  have hA : 0 < t.total := by omega
  have h1 := lt_floor_mul (a := t.total - (t.nav + t.owed)) (b := k) hJ
  have hG : ((t.total - (t.nav + t.owed) : Nat) : Rat) = (t.total : Rat) - t.nav - t.owed := by
    rw [cast_sub (Nat.le_of_lt hclaim), Rat.natCast_add]; grind
  rw [cast_sub hout, ← hG]
  generalize mulDivFloor (t.total - (t.nav + t.owed)) k t.supply = v at *
  generalize t.total - (t.nav + t.owed) = G at *
  have h2 : t.weusd * v < t.weusdFor v * t.total + t.total := lt_floor_mul hA
  have h3 : t.total * t.eusdShares ≤ t.weusd * t.eusdNav := floor_mul_le _ _ _
  have h4 : v * t.eusdShares ≤ (t.weusdFor v + 1) * t.eusdNav := by
    refine Nat.le_of_mul_le_mul_right (c := t.total) ?_ hA
    calc v * t.eusdShares * t.total = v * (t.total * t.eusdShares) := by grind
      _ ≤ v * (t.weusd * t.eusdNav) := Nat.mul_le_mul_left _ h3
      _ = t.weusd * v * t.eusdNav := by grind
      _ ≤ (t.weusdFor v * t.total + t.total) * t.eusdNav :=
        Nat.mul_le_mul_right _ (Nat.le_of_lt h2)
      _ = (t.weusdFor v + 1) * t.eusdNav * t.total := by grind
  generalize t.weusdFor v = out at *
  have r1 : (k : Rat) * G / t.supply ≤ v + 1 := by
    rw [frac_le (cast_pos hJ)]
    have : k * G ≤ (v + 1) * t.supply := by grind
    exact_mod_cast this
  have r2 : (v : Rat) ≤ (out + 1) * t.weusdPrice := by
    have e : ((out : Rat) + 1) * t.weusdPrice = (out + 1) * t.eusdNav / t.eusdShares := by
      unfold State.weusdPrice; grind
    rw [e, le_frac (cast_pos hp)]
    exact_mod_cast h4
  grind

end Elastic.Tranche

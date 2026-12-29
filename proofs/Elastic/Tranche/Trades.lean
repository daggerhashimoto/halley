import Elastic.Tranche.Books
/-!
# Trades are fair at the last accepted price

Each compares the pool right after gains are paid (`settle`) with the pool after the trade. A trade
made before eUSD accepts a price move that is already known is another matter: see
`Elastic.Tranche.Limits`.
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

/-- An sUSD redemption takes no more from the collateral than from sUSD's claim. -/
theorem Trades.senior_payout {s : State} (hp : 0 < s.eusdShares) (hS : 0 < s.shares) {k : Nat}
    (hk : k ≤ s.shares) :
    s.total ≤ s.usd (s.weusd - s.exitPays k) + s.shown k ∧
      s.shown k ≤ mulDivCeil s.nav k s.shares ∧ mulDivCeil s.nav k s.shares ≤ s.nav := by
  have hwn : s.worth ≤ s.nav := Nat.min_le_left _ _
  have hwt : s.worth ≤ s.total := Nat.min_le_right _ _
  have hshown : s.shown k ≤ s.worth := by
    unfold State.shown mulDivFloor
    rw [Nat.mul_comm]; exact floor_le_self hk
  refine ⟨Trades.total_after_payout hp (Nat.le_trans hshown hwt), ?_, ?_⟩
  · refine Nat.le_trans ?_ (floor_le_ceil _ _ _)
    unfold State.shown mulDivFloor
    rw [Nat.mul_comm]; exact floor_mono _ hwn (Nat.le_refl k)
  · rw [ceil_le_iff hS]; exact Nat.mul_le_mul_left _ hk

/-- Taking `v`, at most `k` parts of a pot of `G` split in `J`, leaves each other part no less. -/
theorem Trades.parts_left {G G' v k J : Nat} (hk : k ≤ J) (hv : v * J ≤ G * k) (h : G ≤ G' + v) :
    G * (J - k) ≤ G' * J := by
  have h1 := Nat.mul_le_mul_right J h
  obtain ⟨r, rfl⟩ := Nat.exists_eq_add_of_le hk
  rw [Nat.add_sub_cancel_left]
  grind

/-- The less sUSD's claim, the smaller its part of a rise. -/
theorem Trades.yieldTo_mono {s t : State} (hm : 0 < s.mark) (hmark : t.mark = s.mark)
    (hnav : t.nav ≤ s.nav) (r : Nat) : t.yieldTo r ≤ s.yieldTo r := by
  unfold State.yieldTo
  rw [hmark]
  split
  · exact Nat.le_refl _
  · rw [mulBpsDivFloor_eq hm, mulBpsDivFloor_eq hm]
    exact Nat.div_le_div_right (Nat.mul_le_mul_right _ (Nat.mul_le_mul_right _ hnav))

/-- What xBASKET is worth is at most what it can be redeemed for plus its share of the unpaid
gain. -/
theorem Trades.price_le_exit_add_owed {s : State} (hJ : 0 < s.supply) {m : Rat} (hm : 0 ≤ m) :
    m * s.xbasketPrice ≤ m * s.xbasketExitPrice + m * s.owed / s.supply := by
  have hJ' := cast_pos hJ
  have h : s.total - s.nav ≤ s.total - (s.nav + s.owed) + s.owed := by omega
  have h : ((s.total - s.nav : Nat) : Rat) ≤ (s.total - (s.nav + s.owed) : Nat) + s.owed := by
    exact_mod_cast h
  have e : ∀ a b : Rat, a / s.supply + b / s.supply = (a + b) / s.supply := fun a b => by grind
  have h1 : s.xbasketPrice ≤ s.xbasketExitPrice + s.owed / s.supply := by
    rw [State.xbasketPrice, State.juniorNav, State.xbasketExitPrice, e, frac_le_frac hJ' hJ']
    exact Rat.mul_le_mul_of_nonneg_right h (Rat.le_of_lt hJ')
  have := Rat.mul_le_mul_of_nonneg_left h1 hm
  grind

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

/-- **At the accepted price, leaving first is no advantage.** An sUSD redemption costs the sUSD that
stays less than one stroop in total, even in a shortfall. -/
theorem exits_do_not_hurt_those_who_stay {c : Config} (hc : c.Valid) {s s' : State}
    (h : Inv c s) {u k to : Nat} (hs : step c s (.redeemSenior u k to) = some s') :
    s'.shares * s.settleIfLive.susdPrice < s'.shares * s'.susdPrice + 1 := by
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
      < (min (t.nav - mulDivCeil t.nav k t.shares) (t.usd (t.weusd - t.exitPays k)) + 1)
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
    have hnav : W * r < (S - q + 1) * (k + r) := by
      have h1 : S * (k + r) ≤ (S - q + q) * (k + r) := Nat.mul_le_mul_right _ (by omega)
      have h2 : W * r ≤ S * r := Nat.mul_le_mul_right _ hwn
      grind
    have hcol : W * r < (A' + 1) * (k + r) := by
      have h1 : W * (k + r) ≤ (A' + v) * (k + r) := Nat.mul_le_mul_right _ (by omega)
      grind
    rcases Nat.le_total (S - q) A' with hm | hm
    · rw [Nat.min_eq_left hm]; exact hnav
    · rw [Nat.min_eq_right hm]; exact hcol
  simp only [State.susdPrice]
  have hpos : 0 < t.shares - k := by omega
  have hS' := cast_pos hS
  have hpos' := cast_pos hpos
  change ((t.shares - k : Nat) : Rat) * ((t.worth : Rat) / t.shares) < ((t.shares - k : Nat) : Rat)
    * (((min (t.nav - mulDivCeil t.nav k t.shares) (t.usd (t.weusd - t.exitPays k)) : Nat) : Rat)
      / ((t.shares - k : Nat) : Rat)) + 1
  generalize min (t.nav - mulDivCeil t.nav k t.shares) (t.usd (t.weusd - t.exitPays k)) = W' at *
  generalize t.shares - k = m at *
  have e1 : (m : Rat) * ((t.worth : Rat) / t.shares) = (t.worth * m) / t.shares := by grind
  have e2 : (m : Rat) * ((W' : Rat) / m) = W' := by
    have := Rat.ne_of_gt hpos'
    grind
  rw [e1, e2, Rat.div_lt_iff hS']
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
    obtain ⟨h1, hceil, hq⟩ := Trades.senior_payout hp hS hk
    have h2 : t.total - t.nav
        ≤ t.usd (t.weusd - t.exitPays k) - (t.nav - mulDivCeil t.nav k t.shares) := by omega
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
    exact_mod_cast Trades.parts_left hkJ (Nat.le_trans h2 h3) h4

/-- **An sUSD deposit buys what it pays for**, less at most the value of one raw share. `usd` rounds
the deposit's own value down to a stroop first, here and below. -/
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

/-- **So does an xBASKET deposit, before deducting sUSD's unpaid gain**, less at most the value of
one raw xBASKET. `junior_deposit_shares_unpaid_gains` says what it can be redeemed for. -/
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

/-- **An xBASKET deposit takes on its share of the gain it leaves unpaid**, although the gain is
older than the deposit. What it buys can be redeemed for less than was paid, by that share and at
most the value of one raw xBASKET. `an_xbasket_round_trip_costs_only_rounding` says how little
can be left unpaid. -/
theorem junior_deposit_shares_unpaid_gains {c : Config} (hc : c.Valid) {s s' : State} (h : Inv c s)
    {u x : Nat} (hs : step c s (.mintJunior u x) = some s') :
    let minted : Rat := s'.xbasket u - s.xbasket u
    (s.usd x : Rat)
      ≤ minted * s'.xbasketExitPrice + minted * s'.owed / s'.supply + (s.settle x).xbasketPrice := by
  intro minted
  have h1 := junior_deposit_is_fair hc h hs
  have hminted : 0 ≤ minted := by
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    simp only [minted, upd_same, settle_xbasket, Rat.natCast_add]
    have := cast_nonneg
      (mulDivFloor ((s.settle x).usd x) (s.settle x).supply (s.settle x).juniorNav)
    grind
  exact Rat.le_trans h1
    (Rat.add_le_add_right.2 (Trades.price_le_exit_add_owed ((step_inv h hs).supply_pos hc) hminted))

/-- **xBASKET leaves at its value after deducting sUSD's unpaid gain**: `k` of them are paid that
much, less at most a stroop and the value of one raw weUSD. -/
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

/-- **Nobody's exit lowers what an xBASKET can be redeemed for.** -/
theorem exits_never_lower_the_xbasket_exit_price {c : Config} (hc : c.Valid) {s s' : State}
    (h : Inv c s) :
    (∀ u k to, step c s (.redeemSenior u k to) = some s' →
      s.settleIfLive.xbasketExitPrice ≤ s'.xbasketExitPrice) ∧
    (∀ u k to, step c s (.redeemJunior u k to) = some s' →
      (s.settle 0).xbasketExitPrice ≤ s'.xbasketExitPrice) := by
  refine ⟨fun u k to hs => ?_, fun u k to hs => ?_⟩
  · simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, _, _, hk, _⟩, hs⟩ := hs
    have ht := h.settleIfLive
    have hJ := cast_pos (ht.supply_pos hc)
    generalize s.settleIfLive = t at *
    obtain ⟨h1, hceil, hq⟩ := Trades.senior_payout ht.price_pos (ht.shares_pos hc) hk
    have hnav : s'.nav = t.nav - mulDivCeil t.nav k t.shares := by rw [← hs]
    have hrate : s'.rate = t.rate := by rw [← hs]; rfl
    have howed : s'.owed ≤ t.owed := by
      rw [State.owed, hrate]
      exact Trades.yieldTo_mono ht.mark_pos (by rw [← hs]) (by omega) t.rate
    have htotal : s'.total = t.usd (t.weusd - t.exitPays k) := by rw [← hs]; rfl
    have hsupply : s'.supply = t.supply := by rw [← hs]
    have h2 : t.total - (t.nav + t.owed) ≤ s'.total - (s'.nav + s'.owed) := by omega
    rw [State.xbasketExitPrice, State.xbasketExitPrice, hsupply, frac_le_frac hJ hJ]
    exact_mod_cast Nat.mul_le_mul_right _ h2
  · simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hu, _, _, hk, hkJ, _⟩, rfl⟩ := hs
    have ht := h.settle 0
    have hJ := ht.supply_pos hc
    have hlt := Trades.junior_holder_le ht hu
    have hL := hc.lockedJunior_pos
    generalize s.settle 0 = t at *
    have hv : mulDivFloor (t.total - (t.nav + t.owed)) k t.supply ≤ t.total - (t.nav + t.owed) :=
      floor_le_self hkJ
    have h1 := Trades.total_after_payout ht.price_pos (Nat.le_trans hv (Nat.sub_le _ _))
    have h2 := floor_mul_le (t.total - (t.nav + t.owed)) k t.supply
    change ((t.total - (t.nav + t.owed) : Nat) : Rat) / t.supply
      ≤ ((t.usd (t.weusd - t.weusdFor (mulDivFloor (t.total - (t.nav + t.owed)) k t.supply))
        - (t.nav + t.owed) : Nat) : Rat) / ((t.supply - k : Nat) : Rat)
    rw [frac_le_frac (cast_pos hJ) (cast_pos (by omega))]
    exact_mod_cast Trades.parts_left hkJ h2 (by omega)

/-- **Once due gains are paid, an sUSD exit never lowers the collateral ratio**, the collateral over
sUSD's claim, not even by rounding or in a shortfall. -/
theorem senior_exit_never_lowers_the_ratio {c : Config} {s s' : State} (h : Inv c s) {u k to : Nat}
    (hs : step c s (.redeemSenior u k to) = some s') :
    s.settleIfLive.total * s'.nav ≤ s'.total * s.settleIfLive.nav := by
  simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
  obtain ⟨⟨_, _, hk0, _, hk, _⟩, rfl⟩ := hs
  have hp := h.settleIfLive.price_pos
  generalize s.settleIfLive = t at *
  have hS : 0 < t.shares := by omega
  obtain ⟨h1, _, hq⟩ := Trades.senior_payout hp hS hk
  have h2 : t.shown k * t.shares ≤ k * t.worth := floor_mul_le _ _ _
  have h3 : t.worth ≤ t.total := Nat.min_le_right _ _
  have h4 : t.nav * k ≤ mulDivCeil t.nav k t.shares * t.shares := le_ceil_mul hS
  change t.total * (t.nav - mulDivCeil t.nav k t.shares)
    ≤ t.usd (t.weusd - t.exitPays k) * t.nav
  generalize t.usd (t.weusd - t.exitPays k) = A' at *
  generalize mulDivCeil t.nav k t.shares = q at *
  generalize t.shown k = v at *
  generalize t.total = A at *
  generalize t.nav = S at *
  have h5 : v * S ≤ A * q := by
    refine Nat.le_of_mul_le_mul_right (c := t.shares) ?_ hS
    calc v * S * t.shares = v * t.shares * S := by grind
      _ ≤ k * A * S :=
        Nat.mul_le_mul_right _ (Nat.le_trans h2 (Nat.mul_le_mul_left _ h3))
      _ = A * (S * k) := by grind
      _ ≤ A * (q * t.shares) := Nat.mul_le_mul_left _ h4
      _ = A * q * t.shares := by grind
  have h6 := Nat.mul_le_mul_right S h1
  rw [Nat.add_mul] at h6
  rw [Nat.mul_sub]
  omega

/-- **An xBASKET deposit only adds collateral.** Apart from gains it makes payable, sUSD's claim
stays the same. -/
theorem junior_deposit_only_adds_collateral {c : Config} {s s' : State} {u x : Nat}
    (hs : step c s (.mintJunior u x) = some s') :
    s'.nav = (s.settle x).nav ∧ s.total + s.usd x ≤ s'.total := by
  simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
  obtain ⟨_, rfl⟩ := hs
  exact ⟨rfl, Trades.usd_add_le s s.weusd x⟩

end Elastic.Tranche

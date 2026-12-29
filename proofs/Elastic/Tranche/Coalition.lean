import Elastic.Tranche.Accounts
import Elastic.Tranche.Trades
import Elastic.Tranche.Payouts
/-!
# Nobody can trade value out of the pool while the price stays the same

Not covered: trading ahead of a price that eUSD has yet to accept, which does pay
(`Elastic.Tranche.Limits`), trades by others in between, and markets outside the pool.
-/
namespace Elastic.Tranche

/-! ## Who holds what -/

/-- What the members and everyone else have adds up to the whole. -/
theorem Coalition.among_add_others (c : Config) (A : Nat → Bool) (f : Nat → Nat) :
    among c A f + sumTo c.users (fun u => if A u then 0 else f u) = sumTo c.users f :=
  sumTo_split c.users A f

/-- Nothing the members sign takes anything from the others, so whatever the members gain is new
shares, new xBASKET, or weUSD from the vault. -/
theorem Coalition.step_ledgers {c : Config} {s s' : State} {op : Op} {A : Nat → Bool}
    (h : Inv c s) (hop : op.isInternal = true) (hsig : op.signedBy A) (hs : step c s op = some s') :
    s.shares + among c A s'.susd ≤ s'.shares + among c A s.susd ∧
      s.supply + among c A s'.xbasket ≤ s'.supply + among c A s.xbasket ∧
      among c A s'.wallet + s'.weusd ≤ among c A s.wallet + s.weusd := by
  have others : ∀ f f' : Nat → Nat, (∀ u, op.actor ≠ some u → f u ≤ f' u) →
      sumTo c.users (fun u => if A u then 0 else f u)
        ≤ sumTo c.users (fun u => if A u then 0 else f' u) := fun f f' hf => by
    refine sumTo_le fun u _ => ?_
    cases hA : A u with
    | true => exact Nat.le_refl _
    | false => simpa using hf u fun e => by simp [hsig u e] at hA
  have h' := step_inv h hs
  have b1 := others s.susd s'.susd fun u hu => (Accounts.step_bystander hu hs).1
  have b2 := others s.xbasket s'.xbasket fun u hu => (Accounts.step_bystander hu hs).2.1
  have b3 := others s.wallet s'.wallet fun u hu => (Accounts.step_bystander hu hs).2.2
  have e1 := Coalition.among_add_others c A s.susd
  have e1' := Coalition.among_add_others c A s'.susd
  have e2 := Coalition.among_add_others c A s.xbasket
  have e2' := Coalition.among_add_others c A s'.xbasket
  have e3 := Coalition.among_add_others c A s.wallet
  have e3' := Coalition.among_add_others c A s'.wallet
  have := h.shares_sum; have := h'.shares_sum
  have := h.supply_sum; have := h'.supply_sum
  have := Accounts.step_weusd (.inl hop) hs
  omega

theorem Coalition.among_le {c : Config} {s : State} (h : Inv c s) (A : Nat → Bool) :
    among c A s.susd ≤ s.shares ∧ among c A s.xbasket ≤ s.supply := by
  have := Coalition.among_add_others c A s.susd
  have := Coalition.among_add_others c A s.xbasket
  have := h.shares_sum; have := h.supply_sum
  omega

/-! ## The price stays the same -/

theorem Coalition.step_price {c : Config} {s s' : State} {op : Op} (h : Inv c s)
    (hop : op.isInternal = true) (hs : step c s op = some s') :
    s'.eusdNav = s.eusdNav ∧ s'.eusdShares = s.eusdShares := by
  cases op with
  | mintSenior _ _ =>
    simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨rfl, rfl⟩
  | redeemSenior _ _ _ =>
    simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    rcases settleIfLive_cases s with e | e <;> rw [e] <;> exact ⟨rfl, rfl⟩
  | mintJunior _ _ =>
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨rfl, rfl⟩
  | redeemJunior _ _ _ =>
    simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨rfl, rfl⟩
  | syncEpoch =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    rw [epoch_eq_settle h.mark_pos]; exact ⟨rfl, rfl⟩
  | transferSenior _ _ _ | transferJunior _ _ _ | send _ _ _ | donate _ _ =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨rfl, rfl⟩
  | wrap _ _ | unwrap _ _ | reprice _ _ _ => simp [Op.isInternal] at hop

/-- An ordinary price stays ordinary, with one exit fewer to come after each exit. -/
theorem Coalition.step_ordinary {c : Config} (hc : c.Valid) {s s' : State} {op : Op} {n : Nat}
    (h : Inv c s) (hop : op.isInternal = true) (hs : step c s op = some s')
    (hprice : OrdinaryPrice c s (n + if op.isRedeemSenior then 1 else 0)) :
    OrdinaryPrice c s' n := by
  have hrate : s'.rate = s.rate := by
    obtain ⟨e1, e2⟩ := Coalition.step_price h hop hs
    simp only [State.rate, State.usd, e1, e2]
  rcases hprice with hle | hprice
  · left
    have := (payouts_step_growth hc h hs).1
    omega
  right
  have hL := cast_pos hc.lockedSenior_pos
  have h1 := Rat.mul_le_mul_of_nonneg_left (step_claim hc h hs) (Rat.le_of_lt hL)
  have h2 := payouts_share_le hc.lockedSenior_pos (S := s'.shares)
    (by have := (step_inv h hs).shares_sum; omega)
  have h3 := Rat.mul_le_mul_of_nonneg_left h2 (Rat.le_of_lt hL)
  have e : (c.lockedSenior : Rat) * (1 / c.lockedSenior) = 1 := by
    have := Rat.ne_of_gt hL
    grind
  rw [e] at h3
  rw [hrate]
  rw [Rat.natCast_add] at hprice
  split at h1 <;> simp_all <;> grind

/-! ## The potential

A group's holdings, its part of what sUSD is owed, and the fraction of a stroop that rounding hides
in the collateral. Settling never raises the sum, and a trade raises it only by the rounding of an
sUSD redemption. -/

theorem Coalition.owedExact_nonneg {s : State} (hm : 0 < s.mark) : 0 ≤ s.owedExact := by
  unfold State.owedExact
  split
  · exact Rat.le_refl
  · rename_i h
    have h : s.mark ≤ s.rate := by omega
    have : (s.mark : Rat) ≤ s.rate := by exact_mod_cast h
    exact Rat.mul_nonneg (frac_nonneg (Rat.mul_nonneg (cast_nonneg _) (by grind)) (cast_pos hm))
      (by grind)

/-- Paying sUSD at `x` for a rise from `h` to `r` gives it no more than paying at `r`. -/
theorem Coalition.pay_midway {S S' h x r : Rat} (hh : 0 < h) (h1 : h ≤ x) (h2 : x ≤ r) (hS : 0 ≤ S)
    (hpaid : S' * (20 * h) ≤ S * (7 * h + 13 * x)) :
    S' + S' * (r - x) / x * (13 / 20) ≤ S + S * (r - h) / h * (13 / 20) := by
  have hx : 0 < x := by grind
  have e1 : S' + S' * (r - x) / x * (13 / 20) = S' * (7 * x + 13 * r) / (20 * x) := by grind
  have e2 : S + S * (r - h) / h * (13 / 20) = S * (7 * h + 13 * r) / (20 * h) := by grind
  rw [e1, e2, frac_le_frac (by grind) (by grind)]
  have g1 := Rat.mul_le_mul_of_nonneg_right hpaid (c := 7 * x + 13 * r) (by grind)
  have g2 := Rat.mul_nonneg hS (Rat.mul_nonneg (a := x - h) (b := r - x) (by grind) (by grind))
  grind

theorem Coalition.settle_owed {s : State} (hm : 0 < s.mark) (d : Nat) :
    ((s.settle d).nav : Rat) + (s.settle d).owedExact ≤ s.nav + s.owedExact := by
  rcases settle_spec hm d with e | ⟨_, h1, h2, h3, _⟩
  · rw [e]; exact Rat.le_refl
  have hpaid : (s.settle d).nav * (20 * s.mark)
      ≤ s.nav * (7 * s.mark + 13 * (s.settle d).mark) := by
    rw [yieldTo_of_lt hm h1] at h3
    have := Nat.div_mul_le_self (s.nav * ((s.settle d).mark - s.mark) * yieldShareBps)
      (s.mark * bpsDenominator)
    simp only [yieldShareBps, bpsDenominator] at *
    obtain ⟨δ, hδ⟩ := Nat.exists_eq_add_of_le (Nat.le_of_lt h1)
    rw [hδ, Nat.add_sub_cancel_left] at h3 this
    rw [h3, hδ]
    grind
  have key := Coalition.pay_midway (S := s.nav) (S' := (s.settle d).nav) (h := s.mark)
    (x := (s.settle d).mark) (r := s.rate) (cast_pos hm)
    (by exact_mod_cast Nat.le_of_lt h1) (by exact_mod_cast h2) (cast_nonneg _)
    (by exact_mod_cast hpaid)
  have e1 : s.owedExact = s.nav * (s.rate - s.mark) / s.mark * (13 / 20) := by
    rw [State.owedExact, ite_eq_right (by omega)]
  have e2 : (s.settle d).owedExact
      = (s.settle d).nav * (s.rate - (s.settle d).mark) / (s.settle d).mark * (13 / 20) := by
    rw [State.owedExact, settle_rate]
    split
    · have : s.rate = (s.settle d).mark := by omega
      rw [this]; grind
    · rfl
  rw [e1, e2]; exact key

/-- **Settling** moves a gain from what sUSD is owed to what it has. -/
theorem Coalition.settle_potential {c : Config} (hc : c.Valid) {s : State} (h : Inv c s)
    (A : Nat → Bool) {d : Nat} (hsolv : s.settle d = s ∨ (s.settle d).nav ≤ s.total) :
    holdings c A (s.settle d)
        + among c A (s.settle d).susd * ((s.settle d).owedExact / (s.settle d).shares)
        + ((s.settle d).weusd * (s.settle d).weusdPrice - (s.settle d).total)
      ≤ holdings c A s + among c A s.susd * (s.owedExact / s.shares)
        + (s.weusd * s.weusdPrice - s.total) := by
  rcases hsolv with e | hsolv
  · rw [e]; exact Rat.le_refl
  have hS := cast_pos (h.shares_pos hc)
  have hJ := cast_pos (h.supply_pos hc)
  have hnav := settle_nav_le h.mark_pos d
  have howed := Coalition.settle_owed h.mark_pos d
  have hw : s.worth = s.nav := Nat.min_eq_left (Nat.le_trans hnav hsolv)
  have hw' : (s.settle d).worth = (s.settle d).nav := Nat.min_eq_left hsolv
  have hG : (s.settle d).juniorNav ≤ s.juniorNav := Nat.sub_le_sub_left hnav _
  have hx : (s.settle d).susdPrice + (s.settle d).owedExact / (s.settle d).shares
      ≤ s.susdPrice + s.owedExact / s.shares := by
    have e : ∀ a b : Rat, a / s.shares + b / s.shares = (a + b) / s.shares := fun a b => by grind
    rw [State.susdPrice, State.susdPrice, hw, hw', settle_shares, e, e, frac_le_frac hS hS]
    exact Rat.mul_le_mul_of_nonneg_right howed (Rat.le_of_lt hS)
  have hy : (s.settle d).xbasketPrice ≤ s.xbasketPrice := by
    rw [State.xbasketPrice, State.xbasketPrice, settle_supply, frac_le_frac hJ hJ]
    exact Rat.mul_le_mul_of_nonneg_right (by exact_mod_cast hG) (Rat.le_of_lt hJ)
  have hx := Rat.mul_le_mul_of_nonneg_left hx (cast_nonneg (among c A s.susd))
  have hy := Rat.mul_le_mul_of_nonneg_left hy (cast_nonneg (among c A s.xbasket))
  have hp : (s.settle d).weusdPrice = s.weusdPrice := rfl
  simp only [holdings, settle_weusd, settle_susd, settle_xbasket, settle_wallet, settle_total,
    hp] at *
  grind

/-- **Trading**: if nobody outside the group ends up with less, and no share outside it is worth
less, the group has no more. `e` is what rounding takes from the sUSD of the others. -/
theorem Coalition.trade_potential {c : Config} (hc : c.Valid) {t s' : State} (ht : Inv c t)
    (hi : Inv c s') {A : Nat → Bool} {e : Rat} (hp : s'.weusdPrice = t.weusdPrice)
    (hled : t.shares + among c A s'.susd ≤ s'.shares + among c A t.susd ∧
      t.supply + among c A s'.xbasket ≤ s'.supply + among c A t.xbasket ∧
      among c A s'.wallet + s'.weusd ≤ among c A t.wallet + t.weusd)
    (howed : among c A s'.susd * (s'.owedExact / s'.shares)
      ≤ among c A t.susd * (t.owedExact / t.shares))
    (hx : ((t.shares - among c A t.susd : Nat) : Rat) * t.susdPrice
      ≤ ((t.shares - among c A t.susd : Nat) : Rat) * s'.susdPrice + e)
    (hy : t.xbasketPrice ≤ s'.xbasketPrice) :
    holdings c A s' + among c A s'.susd * (s'.owedExact / s'.shares)
        + (s'.weusd * s'.weusdPrice - s'.total)
      ≤ holdings c A t + among c A t.susd * (t.owedExact / t.shares)
        + (t.weusd * t.weusdPrice - t.total) + e := by
  obtain ⟨hb, hj, hm⟩ := hled
  obtain ⟨a1, a2⟩ := Coalition.among_le ht A
  have whole : ∀ r : State, Inv c r →
      (r.total : Rat) = r.shares * r.susdPrice + r.supply * r.xbasketPrice := fun r hr => by
    have hS := Rat.ne_of_gt (cast_pos (hr.shares_pos hc))
    have hJ := Rat.ne_of_gt (cast_pos (hr.supply_pos hc))
    have e : r.total = r.worth + r.juniorNav := by
      unfold State.worth State.juniorNav; omega
    rw [e, Rat.natCast_add, State.susdPrice, State.xbasketPrice]
    grind
  have w1 := whole t ht
  have w2 := whole s' hi
  have hp0 : 0 ≤ t.weusdPrice := frac_nonneg (cast_nonneg _) (cast_pos ht.price_pos)
  have hx0 : 0 ≤ s'.susdPrice := frac_nonneg (cast_nonneg _) (cast_pos (hi.shares_pos hc))
  have hy0 : 0 ≤ s'.xbasketPrice := frac_nonneg (cast_nonneg _) (cast_pos (hi.supply_pos hc))
  have hb : (t.shares : Rat) + among c A s'.susd ≤ s'.shares + among c A t.susd := by
    exact_mod_cast hb
  have hj : (t.supply : Rat) + among c A s'.xbasket ≤ s'.supply + among c A t.xbasket := by
    exact_mod_cast hj
  have hm : (among c A s'.wallet : Rat) + s'.weusd ≤ among c A t.wallet + t.weusd := by
    exact_mod_cast hm
  have a2 : (among c A t.xbasket : Rat) ≤ t.supply := by exact_mod_cast a2
  rw [cast_sub a1] at hx
  have g1 := Rat.mul_le_mul_of_nonneg_right hm hp0
  have g2 := Rat.mul_le_mul_of_nonneg_right hb hx0
  have g3 := Rat.mul_le_mul_of_nonneg_right hj hy0
  have g4 := Rat.mul_le_mul_of_nonneg_left hy
    (show 0 ≤ (t.supply : Rat) - among c A t.xbasket by grind)
  simp only [holdings, w1, w2, hp]
  grind

/-- A trade after which no share of any kind is worth less. -/
theorem Coalition.fair_trade {c : Config} (hc : c.Valid) {t s' : State} (ht : Inv c t)
    (hi : Inv c s') {A : Nat → Bool} (hp : s'.weusdPrice = t.weusdPrice)
    (hled : t.shares + among c A s'.susd ≤ s'.shares + among c A t.susd ∧
      t.supply + among c A s'.xbasket ≤ s'.supply + among c A t.xbasket ∧
      among c A s'.wallet + s'.weusd ≤ among c A t.wallet + t.weusd)
    (howed : among c A s'.susd * (s'.owedExact / s'.shares)
      ≤ among c A t.susd * (t.owedExact / t.shares))
    (hx : t.susdPrice ≤ s'.susdPrice) (hy : t.xbasketPrice ≤ s'.xbasketPrice) :
    holdings c A s' + among c A s'.susd * (s'.owedExact / s'.shares)
        + (s'.weusd * s'.weusdPrice - s'.total)
      ≤ holdings c A t + among c A t.susd * (t.owedExact / t.shares)
        + (t.weusd * t.weusdPrice - t.total) + 0 :=
  Coalition.trade_potential hc ht hi hp hled howed
    (by rw [Rat.add_zero]; exact Rat.mul_le_mul_of_nonneg_left hx (cast_nonneg _)) hy

/-- What sUSD is owed on the group's shares falls when they have no more shares and each is owed
no more. -/
theorem Coalition.owed_part_le {a a' o o' : Rat} (ha : a' ≤ a) (ha' : 0 ≤ a') (ho : o' ≤ o)
    (h0 : 0 ≤ o) : a' * o' ≤ a * o :=
  Rat.le_trans (Rat.mul_le_mul_of_nonneg_left ho ha') (Rat.mul_le_mul_of_nonneg_right ha h0)

theorem Coalition.settle_zero_solvent {s : State} (hm : 0 < s.mark) :
    s.settle 0 = s ∨ (s.settle 0).nav ≤ s.total := by
  rcases settle_spec hm 0 with e | ⟨_, _, _, _, h⟩
  · exact .inl e
  · right
    rw [usd_zero, Nat.add_zero] at h
    simp only [minCrBps, bpsDenominator] at h
    omega

/-- At an ordinary price, a gain that sUSD is owed shows as at least a stroop. -/
theorem Coalition.no_hidden_gain {c : Config} (hc : c.Valid) {s : State} {n : Nat} (h : Inv c s)
    (hprice : OrdinaryPrice c s n) (howed : (s.settle 0).owed = 0) :
    s.rate ≤ (s.settle 0).mark := by
  have hmark := settle_mark_le h.mark_pos 0
  rcases hprice with hle | hbig
  · omega
  refine Nat.le_of_not_lt fun hlt => ?_
  have hS := cast_pos (h.shares_pos hc)
  have hLS : c.lockedSenior ≤ s.shares := by have := h.shares_sum; omega
  have hseed : c.lockedSenior * s.claim ≤ s.nav := by
    have e : (c.lockedSenior : Rat) * s.claim = c.lockedSenior * s.nav / s.shares := by
      rw [State.claim]; grind
    rw [e, frac_le hS]
    exact_mod_cast (Nat.mul_comm s.nav s.shares ▸ Nat.mul_le_mul_right s.nav hLS)
  have hn := cast_nonneg n
  have hnav : s.rate * 10000 ≤ s.nav * 6500 := by
    have : (s.rate : Rat) * 10000 ≤ s.nav * 6500 := by grind
    exact_mod_cast this
  have hnav' := settle_nav_le h.mark_pos 0
  have hm' := (h.settle 0).mark_pos
  rw [State.owed, yieldTo_of_lt hm' (by simpa using hlt), settle_rate,
    Nat.div_eq_zero_iff] at howed
  simp only [yieldShareBps, bpsDenominator] at howed
  have : (s.settle 0).nav * 1 ≤ (s.settle 0).nav * (s.rate - (s.settle 0).mark) :=
    Nat.mul_le_mul_left _ (by omega)
  omega

/-- **One operation signed by the group** raises the potential by nothing, or by the rounding of
one sUSD redemption. -/
theorem Coalition.step_potential {c : Config} (hc : c.Valid) {s s' : State} {op : Op}
    {A : Nat → Bool} {n : Nat} (h : Inv c s) (hprice : OrdinaryPrice c s n)
    (hop : op.isInternal = true) (hsig : op.signedBy A) (hs : step c s op = some s') :
    holdings c A s' + among c A s'.susd * (s'.owedExact / s'.shares)
        + (s'.weusd * s'.weusdPrice - s'.total)
      ≤ holdings c A s + among c A s.susd * (s.owedExact / s.shares)
        + (s.weusd * s.weusdPrice - s.total) + (if op.isRedeemSenior then 1 else 0) := by
  have hi := step_inv h hs
  have hled := Coalition.step_ledgers h hop hsig hs
  have hset0 := Coalition.settle_potential hc h A (Coalition.settle_zero_solvent h.mark_pos)
  have hx0 := trades_never_lower_xbasket hc (s' := s') h
  have more : ∀ {f g : Nat → Nat} {a b : Nat}, a + among c A g ≤ b + among c A f → b ≤ a →
      (among c A g : Rat) ≤ among c A f := fun h1 h2 => by
    exact_mod_cast (by omega : _ ≤ _)
  cases op with
  | mintSenior u x =>
    have hy := hx0.1 u x hs
    simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, _, _, hnav, hsolv, _, howed, _⟩, rfl⟩ := hs
    have hr := Coalition.no_hidden_gain hc h hprice howed
    have ht := h.settle 0
    have hS := ht.shares_pos hc
    refine Rat.le_trans (Coalition.fair_trade hc ht hi rfl hled ?_ ?_ hy)
      (Rat.add_le_add_right.2 hset0)
    · have e1 : (s.settle 0).owedExact = 0 := by
        rw [State.owedExact, settle_rate, ite_eq_left hr]
      have e2 : ∀ (w v S : Nat) (f g : Nat → Nat), State.owedExact { s.settle 0 with
          weusd := w, nav := v, shares := S, susd := f, wallet := g } = 0 := fun w v S f g => by
        rw [State.owedExact]; exact ite_eq_left hr
      rw [e1, e2]; grind
    · generalize s.settle 0 = t at *
      have h1 : t.total + t.usd x ≤ t.usd (t.weusd + x) := Trades.usd_add_le _ _ _
      have hw : t.worth = t.nav := Nat.min_eq_left hsolv
      have hw' : min (t.nav + t.usd x) (t.usd (t.weusd + x)) = t.nav + t.usd x :=
        Nat.min_eq_left (by omega)
      have hpos : 0 < t.shares + mulDivFloor (t.usd x) t.shares t.nav := by omega
      change (t.worth : Rat) / t.shares
        ≤ ((min (t.nav + t.usd x) (t.usd (t.weusd + x)) : Nat) : Rat)
        / ((t.shares + mulDivFloor (t.usd x) t.shares t.nav : Nat) : Rat)
      rw [hw, hw', frac_le_frac (cast_pos hS) (cast_pos hpos)]
      have := floor_mul_le (t.usd x) t.shares t.nav
      have : t.nav * (t.shares + mulDivFloor (t.usd x) t.shares t.nav)
          ≤ (t.nav + t.usd x) * t.shares := by grind
      exact_mod_cast this
  | redeemSenior u k to =>
    have hy := hx0.2.1 u k to hs
    have hstay := exits_do_not_hurt_those_who_stay hc h hs
    simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨hu, _, _, hk, hkS, _⟩, hs⟩ := hs
    have ht := h.settleIfLive
    have hset : holdings c A s.settleIfLive
          + among c A s.settleIfLive.susd * (s.settleIfLive.owedExact / s.settleIfLive.shares)
          + (s.settleIfLive.weusd * s.settleIfLive.weusdPrice - s.settleIfLive.total)
        ≤ holdings c A s + among c A s.susd * (s.owedExact / s.shares)
          + (s.weusd * s.weusdPrice - s.total) := by
      rcases settleIfLive_cases s with e | e <;> rw [e]
      · exact Rat.le_refl
      · exact hset0
    have hled' : s.settleIfLive.shares + among c A s'.susd
          ≤ s'.shares + among c A s.settleIfLive.susd ∧
        s.settleIfLive.supply + among c A s'.xbasket
          ≤ s'.supply + among c A s.settleIfLive.xbasket ∧
        among c A s'.wallet + s'.weusd
          ≤ among c A s.settleIfLive.wallet + s.settleIfLive.weusd := by
      rcases settleIfLive_cases s with e | e <;> rw [e] <;> exact hled
    generalize s.settleIfLive = t at *
    have hS := ht.shares_pos hc
    have hS' := hi.shares_pos hc
    refine Rat.le_trans (Coalition.trade_potential hc ht hi (by rw [← hs]; rfl) hled' ?_ ?_ hy)
      (Rat.add_le_add_right.2 hset)
    · have hle : s'.shares ≤ t.shares := by rw [← hs]; exact Nat.sub_le _ _
      refine Coalition.owed_part_le (more hled'.1 hle) (cast_nonneg _) ?_
        (frac_nonneg (Coalition.owedExact_nonneg ht.mark_pos) (cast_pos hS))
      have hclaim : s'.nav * t.shares ≤ t.nav * s'.shares := by
        rw [← hs]
        have h1 := le_ceil_mul (a := t.nav) (b := k) hS
        change (t.nav - mulDivCeil t.nav k t.shares) * t.shares ≤ t.nav * (t.shares - k)
        rw [Nat.sub_mul, Nat.mul_sub]
        exact Nat.sub_le_sub_left h1 _
      have hrate : s'.rate = t.rate := by rw [← hs]; rfl
      have hmark : s'.mark = t.mark := by rw [← hs]
      have hm := cast_pos ht.mark_pos
      rw [frac_le_frac (cast_pos hS') (cast_pos hS), State.owedExact, State.owedExact, hrate, hmark]
      split
      · grind
      · rename_i hr
        have hκ : 0 ≤ ((t.rate : Rat) - t.mark) / t.mark * (13 / 20) := by
          have hr : t.mark ≤ t.rate := by omega
          have : (t.mark : Rat) ≤ t.rate := by exact_mod_cast hr
          exact Rat.mul_nonneg (frac_nonneg (by grind) hm) (by grind)
        have hclaim : (s'.nav : Rat) * t.shares ≤ t.nav * s'.shares := by exact_mod_cast hclaim
        have := Rat.mul_le_mul_of_nonneg_right hclaim hκ
        grind
    · have a1 := (Coalition.among_le hi A).1
      have hb : t.shares - among c A t.susd ≤ s'.shares := by omega
      have hb : ((t.shares - among c A t.susd : Nat) : Rat) ≤ s'.shares := by exact_mod_cast hb
      have hb0 := cast_nonneg (t.shares - among c A t.susd)
      generalize ((t.shares - among c A t.susd : Nat) : Rat) = b at *
      simp only [Op.isRedeemSenior, ite_true]
      rcases Rat.le_total (a := t.susdPrice) (b := s'.susdPrice) with hle | hle
      · have := Rat.mul_le_mul_of_nonneg_left hle hb0
        grind
      · have := Rat.mul_le_mul_of_nonneg_right hb
          (show 0 ≤ t.susdPrice - s'.susdPrice by grind)
        grind
  | mintJunior u x =>
    have hy := hx0.2.2.1 u x hs
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, _, _, hG, _⟩, rfl⟩ := hs
    have ht := h.settle x
    have hsolv : (s.settle x).nav ≤ s.total := by
      have : (s.settle x).juniorNav = s.total - (s.settle x).nav := rfl
      omega
    refine Rat.le_trans (Coalition.fair_trade hc ht hi rfl hled ?_ ?_ hy)
      (Rat.add_le_add_right.2 (Coalition.settle_potential hc h A (.inr hsolv)))
    · exact Rat.le_refl
    · have hS := cast_pos (ht.shares_pos hc)
      have h1 : s.total + s.usd x ≤ s.usd (s.weusd + x) := Trades.usd_add_le _ _ _
      have hle : (s.settle x).worth ≤ min (s.settle x).nav (s.usd (s.weusd + x)) :=
        Nat.le_min.2 ⟨Nat.min_le_left _ _, by
          have : (s.settle x).worth ≤ s.total := Nat.min_le_right _ _
          omega⟩
      change ((s.settle x).worth : Rat) / (s.settle x).shares
        ≤ ((min (s.settle x).nav (s.usd (s.weusd + x)) : Nat) : Rat) / (s.settle x).shares
      rw [frac_le_frac hS hS]
      exact Rat.mul_le_mul_of_nonneg_right (by exact_mod_cast hle) (Rat.le_of_lt hS)
  | redeemJunior u k to =>
    have hy := hx0.2.2.2 u k to hs
    simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, _, _, _, _, _, _, hcov⟩, rfl⟩ := hs
    have ht := h.settle 0
    refine Rat.le_trans (Coalition.fair_trade hc ht hi rfl hled ?_ ?_ hy)
      (Rat.add_le_add_right.2 hset0)
    · exact Rat.le_refl
    · have hS := cast_pos (ht.shares_pos hc)
      generalize s.settle 0 = t at *
      generalize t.weusdFor (mulDivFloor (t.total - (t.nav + t.owed)) k t.supply) = out at *
      simp only [minCrBps, bpsDenominator] at hcov
      have hle : t.worth ≤ min t.nav (t.usd (t.weusd - out)) :=
        Nat.le_min.2 ⟨Nat.min_le_left _ _, by
          have : t.worth ≤ t.nav := Nat.min_le_left _ _
          omega⟩
      change (t.worth : Rat) / t.shares
        ≤ ((min t.nav (t.usd (t.weusd - out)) : Nat) : Rat) / t.shares
      rw [frac_le_frac hS hS]
      exact Rat.mul_le_mul_of_nonneg_right (by exact_mod_cast hle) (Rat.le_of_lt hS)
  | syncEpoch =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    rw [epoch_eq_settle h.mark_pos]
    simpa [Op.isRedeemSenior, Rat.add_zero] using hset0
  | transferSenior u to k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    refine Coalition.fair_trade hc h hi rfl hled ?_ Rat.le_refl Rat.le_refl
    exact Coalition.owed_part_le (more hled.1 (Nat.le_refl _)) (cast_nonneg _) Rat.le_refl
      (frac_nonneg (Coalition.owedExact_nonneg h.mark_pos) (cast_pos (h.shares_pos hc)))
  | transferJunior _ _ _ | send _ _ _ =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact Coalition.fair_trade hc h hi rfl hled Rat.le_refl Rat.le_refl Rat.le_refl
  | donate u x =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    have hS := cast_pos (h.shares_pos hc)
    have hJ := cast_pos (h.supply_pos hc)
    have h1 : s.total ≤ s.usd (s.weusd + x) :=
      Nat.le_trans (Nat.le_add_right _ _) (Trades.usd_add_le s s.weusd x)
    refine Coalition.fair_trade hc h hi rfl hled Rat.le_refl ?_ ?_
    · have hle : s.worth ≤ min s.nav (s.usd (s.weusd + x)) :=
        Nat.le_min.2 ⟨Nat.min_le_left _ _, Nat.le_trans (Nat.min_le_right _ _) h1⟩
      change (s.worth : Rat) / s.shares
        ≤ ((min s.nav (s.usd (s.weusd + x)) : Nat) : Rat) / s.shares
      rw [frac_le_frac hS hS]
      exact Rat.mul_le_mul_of_nonneg_right (by exact_mod_cast hle) (Rat.le_of_lt hS)
    · have hle : s.juniorNav ≤ s.usd (s.weusd + x) - s.nav := Nat.sub_le_sub_right h1 _
      change (s.juniorNav : Rat) / s.supply
        ≤ ((s.usd (s.weusd + x) - s.nav : Nat) : Rat) / s.supply
      rw [frac_le_frac hJ hJ]
      exact Rat.mul_le_mul_of_nonneg_right (by exact_mod_cast hle) (Rat.le_of_lt hJ)
  | wrap _ _ | unwrap _ _ | reprice _ _ _ => simp [Op.isInternal] at hop

/-- **A whole run** raises the potential by at most one stroop per sUSD redemption. -/
theorem Coalition.run_potential {c : Config} (hc : c.Valid) {A : Nat → Bool} {s' : State} :
    ∀ (ops : List Op) (s : State), Inv c s → OrdinaryPrice c s (redemptions ops) →
      (∀ op, op ∈ ops → op.isInternal = true ∧ op.signedBy A) → run c s ops = some s' →
      holdings c A s' + among c A s'.susd * (s'.owedExact / s'.shares)
          + (s'.weusd * s'.weusdPrice - s'.total)
        ≤ holdings c A s + among c A s.susd * (s.owedExact / s.shares)
          + (s.weusd * s.weusdPrice - s.total) + redemptions ops
  | [], s, _, _, _, hr => by
    simp only [run, Option.some.injEq] at hr
    subst hr
    simp only [redemptions, List.countP_nil]; grind
  | op :: ops, s, h, hprice, hops, hr => by
    simp only [run, Option.bind_eq_some_iff] at hr
    obtain ⟨t, hs, hr⟩ := hr
    obtain ⟨hop, hsig⟩ := hops op (.head _)
    have hcount : redemptions (op :: ops)
        = redemptions ops + if op.isRedeemSenior then 1 else 0 := by
      simp [redemptions, List.countP_cons]
    have h1 := Coalition.step_potential hc h hprice hop hsig hs
    rw [hcount] at hprice
    have h2 := Coalition.run_potential hc ops t (step_inv h hs)
      (Coalition.step_ordinary hc h hop hs hprice) (fun o ho => hops o (.tail _ ho)) hr
    rw [hcount, Rat.natCast_add]
    split at h1 <;> simp_all <;> grind

/-- **`OrdinaryPrice` holds in practice.** From launch it is enough that the price and 0.65 stroops
per sUSD redemption, past and to come, stay below $32.50 together: a price of $31 leaves room for
23 million redemptions. -/
theorem ordinary_price_from_launch {c : Config} {s₀ s : State} {before : List Op} {exits : Nat}
    (h : Initial c s₀) (hr : run c s₀ before = some s)
    (hcheap : s.rate * 10000 + (redemptions before + exits) * 6500 ≤ minSeedUsd * 6500) :
    OrdinaryPrice c s exits := by
  right
  obtain ⟨hc, hi⟩ := h.inv
  have hL := cast_pos hc.lockedSenior_pos
  have h1 := Rat.mul_le_mul_of_nonneg_left (claim_never_falls hc hi hr) (Rat.le_of_lt hL)
  have hseed : (c.lockedSenior : Rat) * s₀.claim = s₀.nav := by
    have := Rat.ne_of_gt hL
    rw [State.claim, ← h.lockedSenior]; grind
  have hlost : (c.lockedSenior : Rat) * (s.claim + redemptions before / c.lockedSenior)
      = c.lockedSenior * s.claim + redemptions before := by
    have := Rat.ne_of_gt hL
    grind
  rw [hseed, hlost] at h1
  have h2 : (minSeedUsd : Rat) ≤ s₀.nav := by exact_mod_cast h.seed_size
  have h3 : (s.rate : Rat) * 10000 + (redemptions before + exits) * 6500 ≤ minSeedUsd * 6500 := by
    exact_mod_cast hcheap
  grind

/-- **No coalition profits while the price stays the same.** Take any group of accounts, and let
them do anything they like in the pool, in any order and at any size, with nobody else trading in
between. Everything they hold, unpaid gains on their sUSD included, is worth no more at the end than
at the start. Rounding can add one stroop, and one more per sUSD redemption: ten million redemptions
to move a dollar. The price must be ordinary (`ordinary_price_from_launch`). xBASKET is counted at
`xbasketPrice`, before deducting sUSD's unpaid gain. -/
theorem no_coalition_profits {c : Config} (hc : c.Valid) {s s' : State} {ops : List Op}
    {A : Nat → Bool} (h : Inv c s) (hprice : OrdinaryPrice c s (redemptions ops))
    (hops : ∀ op, op ∈ ops → op.isInternal = true ∧ op.signedBy A)
    (hr : run c s ops = some s') :
    holdings c A s' + unpaid c A s' ≤ holdings c A s + unpaid c A s + redemptions ops + 1 := by
  have h1 := Coalition.run_potential hc ops s h hprice hops hr
  have hi := run_inv h hr
  have exact_value : ∀ t : State, (t.weusd : Rat) * t.weusdPrice
      = (t.weusd * t.eusdNav : Rat) / t.eusdShares := fun t => by
    rw [State.weusdPrice]; grind
  have h2 : (s'.total : Rat) ≤ s'.weusd * s'.weusdPrice := by
    rw [exact_value]; exact floor_le_frac hi.price_pos
  have h3 : (s.weusd : Rat) * s.weusdPrice < s.total + 1 := by
    rw [exact_value]; exact frac_lt_floor h.price_pos
  have e : ∀ t : State, unpaid c A t = among c A t.susd * (t.owedExact / t.shares) := fun t => by
    rw [unpaid]; grind
  rw [e, e]
  grind

/-- **Late money earns nothing from an earlier gain.** The same for a group that holds no sUSD when
the price has already risen: it cannot take any of the unpaid gain. -/
theorem late_money_earns_nothing {c : Config} (hc : c.Valid) {s s' : State} {ops : List Op}
    {A : Nat → Bool} (h : Inv c s) (hprice : OrdinaryPrice c s (redemptions ops))
    (hnone : among c A s.susd = 0) (hops : ∀ op, op ∈ ops → op.isInternal = true ∧ op.signedBy A)
    (hr : run c s ops = some s') :
    holdings c A s' + unpaid c A s' ≤ holdings c A s + redemptions ops + 1 := by
  have h1 := no_coalition_profits hc h hprice hops hr
  have e : unpaid c A s = 0 := by
    rw [unpaid, hnone]; grind
  rw [e, Rat.add_zero] at h1
  exact h1

end Elastic.Tranche

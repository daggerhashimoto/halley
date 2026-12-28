import Elastic.Tranche.Spec
import Elastic.Tranche.Frac
/-!
# The books always balance

Facts about single operations that the other files build on, and the ledgers over whole runs.
-/
namespace Elastic.Tranche

/-! ## Rounded arithmetic -/

theorem mulBpsDivFloor_eq {a b bps d : Nat} (hd : 0 < d) :
    mulBpsDivFloor a b bps d = a * b * bps / (d * bpsDenominator) := by
  unfold mulBpsDivFloor mulDivFloor
  rw [← Nat.div_div_eq_div_mul]
  congr 1
  have h : a * b * bps = (a * b / d * bps) * d + a * b % d * bps := by
    have := Nat.div_add_mod (a * b) d
    calc a * b * bps = (d * (a * b / d) + a * b % d) * bps := by rw [this]
      _ = _ := by grind
  rw [h, Nat.mul_comm _ d, Nat.mul_add_div hd]

/-! ## What `settle` does -/

section
variable (s : State) (d : Nat)

@[simp] theorem settle_weusd : (s.settle d).weusd = s.weusd := rfl
@[simp] theorem settle_eusdNav : (s.settle d).eusdNav = s.eusdNav := rfl
@[simp] theorem settle_eusdShares : (s.settle d).eusdShares = s.eusdShares := rfl
@[simp] theorem settle_live : (s.settle d).live = s.live := rfl
@[simp] theorem settle_shares : (s.settle d).shares = s.shares := rfl
@[simp] theorem settle_susd : (s.settle d).susd = s.susd := rfl
@[simp] theorem settle_supply : (s.settle d).supply = s.supply := rfl
@[simp] theorem settle_xbasket : (s.settle d).xbasket = s.xbasket := rfl
@[simp] theorem settle_wallet : (s.settle d).wallet = s.wallet := rfl
@[simp] theorem settle_usd (x : Nat) : (s.settle d).usd x = s.usd x := rfl
@[simp] theorem settle_total : (s.settle d).total = s.total := rfl
@[simp] theorem settle_rate : (s.settle d).rate = s.rate := rfl

end

theorem usd_zero (s : State) : s.usd 0 = 0 := by simp [State.usd, mulDivFloor]

theorem yieldTo_mark (s : State) : s.yieldTo s.mark = 0 := by simp [State.yieldTo]

theorem yieldTo_of_lt {s : State} {r : Nat} (hm : 0 < s.mark) (hr : s.mark < r) :
    s.yieldTo r = s.nav * (r - s.mark) * yieldShareBps / (s.mark * bpsDenominator) := by
  rw [State.yieldTo, ite_eq_right (by omega), mulBpsDivFloor_eq hm]

/-- A payment that is cut short never exceeds the room for it. -/
theorem cut_yield_le_room {s : State} {rate room : Nat} (hm : 0 < s.mark)
    (hroom : room < s.yieldTo rate) :
    s.yieldTo (s.mark + mulDivFloor (rate - s.mark) room (s.yieldTo rate)) ≤ room := by
  have hlt : s.mark < rate := by
    refine Nat.lt_of_not_le fun h => ?_
    simp [State.yieldTo, h] at hroom
  generalize hy : s.yieldTo rate = owed at *
  rw [yieldTo_of_lt hm hlt] at hy
  by_cases hδ : mulDivFloor (rate - s.mark) room owed = 0
  · rw [hδ, Nat.add_zero, yieldTo_mark]; exact Nat.zero_le _
  rw [yieldTo_of_lt hm (by omega), Nat.add_sub_cancel_left]
  have hb : 0 < s.mark * bpsDenominator := Nat.mul_pos hm (by decide)
  have howed : 0 < owed := by omega
  have h1 : mulDivFloor (rate - s.mark) room owed * owed ≤ (rate - s.mark) * room :=
    floor_mul_le _ _ _
  have h2 : s.nav * (rate - s.mark) * yieldShareBps < (owed + 1) * (s.mark * bpsDenominator) := by
    rw [← hy]; exact Nat.lt_mul_of_div_lt (Nat.lt_succ_self _) hb |> fun h => by
      simpa [Nat.mul_comm] using h
  refine Nat.le_of_lt_succ ((Nat.div_lt_iff_lt_mul hb).2 ?_)
  refine Nat.lt_of_mul_lt_mul_right (a := owed) ?_
  generalize mulDivFloor (rate - s.mark) room owed = δ at *
  generalize rate - s.mark = D at *
  generalize s.mark * bpsDenominator = m at *
  calc s.nav * δ * yieldShareBps * owed = s.nav * yieldShareBps * (δ * owed) := by grind
    _ ≤ s.nav * yieldShareBps * (D * room) := Nat.mul_le_mul_left _ h1
    _ = s.nav * D * yieldShareBps * room := by grind
    _ ≤ (owed + 1) * m * room := Nat.mul_le_mul_right _ (Nat.le_of_lt h2)
    _ = m * (owed * room + room) := by grind
    _ < m * (owed * room + owed) := (Nat.mul_lt_mul_left hb).2 (by omega)
    _ = (room + 1) * m * owed := by grind

/-- What `payable` can return: nothing, or the exact yield up to a new mark, within the room. -/
theorem payable_spec {s : State} (hm : 0 < s.mark) (rate backing : Nat) :
    s.payable rate backing = (0, s.mark) ∨
      ∃ mark, s.payable rate backing = (s.yieldTo mark, mark) ∧ 0 < s.yieldTo mark ∧
        s.mark < mark ∧ mark ≤ rate ∧
        s.nav + s.yieldTo mark ≤ mulDivFloor backing bpsDenominator rebaseCrBps := by
  have marked : ∀ r, 0 < s.yieldTo r → s.mark < r := fun r h => by
    refine Nat.lt_of_not_le fun hr => ?_
    simp [State.yieldTo, hr] at h
  simp only [State.payable]
  split
  · exact .inl rfl
  rename_i h0
  split
  · exact .inr ⟨rate, rfl, by omega, marked _ (by omega), Nat.le_refl _, by omega⟩
  split
  · exact .inl rfl
  rename_i hroom hpaid
  have hle := cut_yield_le_room hm (Nat.lt_of_not_le hroom)
  refine .inr ⟨_, rfl, by omega, marked _ (by omega), ?_, by omega⟩
  have hrate := marked rate (by omega)
  have : mulDivFloor (rate - s.mark) (mulDivFloor backing bpsDenominator rebaseCrBps - s.nav)
      (s.yieldTo rate) ≤ rate - s.mark := floor_le_self (by omega)
  omega

/-- `settle` either changes nothing, or raises the mark and pays exactly what that rise earns. -/
theorem settle_spec {s : State} (hm : 0 < s.mark) (d : Nat) :
    s.settle d = s ∨
      (s.nav < (s.settle d).nav ∧ s.mark < (s.settle d).mark ∧ (s.settle d).mark ≤ s.rate ∧
        (s.settle d).nav = s.nav + s.yieldTo (s.settle d).mark ∧
        (s.settle d).nav * rebaseCrBps ≤ (s.total + s.usd d) * bpsDenominator) := by
  simp only [State.settle]
  rcases payable_spec hm s.rate (s.total + s.usd d) with h | ⟨mark, h, hpos, hlt, hle, hroom⟩
  · exact .inl (by rw [h]; rfl)
  · refine .inr ?_
    rw [h]
    refine ⟨by simpa using hpos, hlt, hle, rfl, ?_⟩
    exact Nat.le_trans (Nat.mul_le_mul_right _ hroom) (floor_mul_le _ _ _)

theorem settle_mark_le {s : State} (hm : 0 < s.mark) (d : Nat) : s.mark ≤ (s.settle d).mark := by
  rcases settle_spec hm d with h | h
  · rw [h]; exact Nat.le_refl _
  · omega

theorem settle_nav_le {s : State} (hm : 0 < s.mark) (d : Nat) : s.nav ≤ (s.settle d).nav := by
  rcases settle_spec hm d with h | h
  · rw [h]; exact Nat.le_refl _
  · omega

/-- sUSD redemptions settle first, unless eUSD's valuation is not `Live`. -/
theorem settleIfLive_cases (s : State) : s.settleIfLive = s ∨ s.settleIfLive = s.settle 0 := by
  unfold State.settleIfLive; split
  · exact .inr rfl
  · exact .inl rfl

/-- An epoch does what every trade does first. -/
theorem epoch_eq_settle {s : State} (hm : 0 < s.mark) : s.epoch.2 = s.settle 0 := by
  unfold State.epoch
  split
  · rename_i h
    rcases settle_spec hm 0 with hs | ⟨h1, _, _, _, h2⟩
    · exact hs.symm
    · rw [usd_zero, Nat.add_zero] at h2
      simp only [rebaseCrBps, bpsDenominator] at h2
      omega
  · simp only [State.settle, usd_zero, Nat.add_zero]

/-! ## Ledgers -/

theorem le_moveOf {f : Nat → Nat} {a b k x : Nat} (ha : x ≠ a) : f x ≤ moveOf f a b k x := by
  simp only [moveOf, upd]; split <;> simp_all

theorem sumTo_moveOf {n a b k : Nat} {f : Nat → Nat} (ha : a < n) (hb : b < n) (hk : k ≤ f a) :
    sumTo n (moveOf f a b k) = sumTo n f := sumTo_move f ha hb hk

theorem Inv.shares_pos {c : Config} {s : State} (hc : c.Valid) (h : Inv c s) : 0 < s.shares := by
  have := h.shares_sum; have := hc.lockedSenior_pos; omega

theorem Inv.supply_pos {c : Config} {s : State} (hc : c.Valid) (h : Inv c s) : 0 < s.supply := by
  have := h.supply_sum; have := hc.lockedJunior_pos; omega

theorem Inv.holder_le {c : Config} {s : State} (h : Inv c s) {u : Nat} (hu : u < c.users) :
    c.lockedSenior + s.susd u ≤ s.shares := by
  have := le_sumTo s.susd hu; have := h.shares_sum; omega

theorem Inv.settle {c : Config} {s : State} (h : Inv c s) (d : Nat) : Inv c (s.settle d) where
  shares_sum := h.shares_sum
  supply_sum := h.supply_sum
  mark_pos := Nat.lt_of_lt_of_le h.mark_pos (settle_mark_le h.mark_pos d)
  price_pos := h.price_pos

theorem Inv.settleIfLive {c : Config} {s : State} (h : Inv c s) : Inv c s.settleIfLive := by
  rcases settleIfLive_cases s with e | e <;> rw [e]
  · exact h
  · exact h.settle 0

/-- **Every operation keeps the books balanced.** -/
theorem step_inv {c : Config} {s s' : State} {op : Op} (h : Inv c s)
    (hs : step c s op = some s') : Inv c s' := by
  cases op with
  | mintSenior u x =>
    simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hu, _⟩, rfl⟩ := hs
    have h := h.settle 0
    refine ⟨?_, h.supply_sum, h.mark_pos, h.price_pos⟩
    have := sumTo_upd (s.settle 0).susd ((s.settle 0).susd u
      + mulDivFloor ((s.settle 0).usd x) (s.settle 0).shares (s.settle 0).nav) hu
    have := h.shares_sum
    simp only at *; omega
  | redeemSenior u k to =>
    simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨hu, _, _, hk, _⟩, rfl⟩ := hs
    have h := h.settleIfLive
    refine ⟨?_, h.supply_sum, h.mark_pos, h.price_pos⟩
    have := sumTo_upd s.settleIfLive.susd (s.settleIfLive.susd u - k) hu
    have := h.shares_sum
    simp only at *; omega
  | mintJunior u x =>
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hu, _⟩, rfl⟩ := hs
    have h := h.settle x
    refine ⟨h.shares_sum, ?_, h.mark_pos, h.price_pos⟩
    have := sumTo_upd (s.settle x).xbasket ((s.settle x).xbasket u
      + mulDivFloor ((s.settle x).usd x) (s.settle x).supply (s.settle x).juniorNav) hu
    have := h.supply_sum
    simp only at *; omega
  | redeemJunior u k to =>
    simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hu, _, _, hk, _⟩, rfl⟩ := hs
    have h := h.settle 0
    refine ⟨h.shares_sum, ?_, h.mark_pos, h.price_pos⟩
    have := sumTo_upd (s.settle 0).xbasket ((s.settle 0).xbasket u - k) hu
    have := h.supply_sum
    simp only at *; omega
  | syncEpoch =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    rw [epoch_eq_settle h.mark_pos]; exact h.settle 0
  | transferSenior u to k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hk, hu, ht⟩, rfl⟩ := hs
    exact ⟨by simpa [sumTo_moveOf hu ht hk] using h.shares_sum, h.supply_sum, h.mark_pos,
      h.price_pos⟩
  | transferJunior u to k =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨hk, hu, ht⟩, rfl⟩ := hs
    exact ⟨h.shares_sum, by simpa [sumTo_moveOf hu ht hk] using h.supply_sum, h.mark_pos,
      h.price_pos⟩
  | send u to x =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨h.shares_sum, h.supply_sum, h.mark_pos, h.price_pos⟩
  | donate u x =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨h.shares_sum, h.supply_sum, h.mark_pos, h.price_pos⟩
  | wrap u x =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨h.shares_sum, h.supply_sum, h.mark_pos, h.price_pos⟩
  | unwrap u x =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨h.shares_sum, h.supply_sum, h.mark_pos, h.price_pos⟩
  | reprice n t l =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨ht, rfl⟩ := hs; exact ⟨h.shares_sum, h.supply_sum, h.mark_pos, ht⟩

/-- **What one sUSD share is owed** falls only when somebody redeems sUSD, and then by less than
a stroop spread over all the shares that remain. -/
theorem step_claim {c : Config} (hc : c.Valid) {s s' : State} {op : Op} (h : Inv c s)
    (hs : step c s op = some s') :
    s.claim ≤ s'.claim + (if op.isRedeemSenior then 1 / (s'.shares : Rat) else 0) := by
  have settled : ∀ d, s.claim ≤ (s.settle d).claim := fun d => by
    have hS := cast_pos (h.shares_pos hc)
    have : (s.nav : Rat) ≤ (s.settle d).nav := by exact_mod_cast settle_nav_le h.mark_pos d
    simp only [State.claim, settle_shares]
    rw [frac_le_frac hS hS]
    exact Rat.mul_le_mul_of_nonneg_right this (Rat.le_of_lt hS)
  cases op with
  | mintSenior u x =>
    simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, _, _, hnav, _⟩, rfl⟩ := hs
    refine Rat.le_trans (settled 0) ?_
    have hS := (h.settle 0).shares_pos hc
    generalize s.settle 0 = t at *
    simp only [State.claim, Op.isRedeemSenior, Bool.false_eq_true, ite_false, Rat.add_zero]
    have hpos : 0 < t.shares + mulDivFloor (t.usd x) t.shares t.nav := by omega
    rw [frac_le_frac (cast_pos hS) (cast_pos hpos)]
    have := floor_mul_le (t.usd x) t.shares t.nav
    have : t.nav * (t.shares + mulDivFloor (t.usd x) t.shares t.nav)
        ≤ (t.nav + t.usd x) * t.shares := by grind
    exact_mod_cast this
  | redeemSenior u k to =>
    simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨hu, _, _, hk, _⟩, rfl⟩ := hs
    have hle := h.settleIfLive.holder_le hu
    have hL := hc.lockedSenior_pos
    have hS := h.settleIfLive.shares_pos hc
    have hset : s.claim ≤ s.settleIfLive.claim := by
      rcases settleIfLive_cases s with e | e <;> rw [e]
      · exact Rat.le_refl
      · exact settled 0
    refine Rat.le_trans hset ?_
    generalize s.settleIfLive = t at *
    simp only [State.claim, Op.isRedeemSenior, ite_true]
    have hpos : 0 < t.shares - k := by omega
    have hceil : mulDivCeil t.nav k t.shares ≤ t.nav := by
      rw [ceil_le_iff hS]; exact Nat.mul_le_mul_left _ (by omega)
    have hcost := ceil_mul_lt (a := t.nav) (b := k) hS
    have e : ∀ a b : Rat, a / b + 1 / b = (a + 1) / b := fun a b => by grind
    rw [e, frac_le_frac (cast_pos hS) (cast_pos hpos), cast_sub hceil, cast_sub (by omega)]
    have hcost' : (mulDivCeil t.nav k t.shares : Rat) * t.shares < t.nav * k + t.shares := by
      exact_mod_cast hcost
    grind
  | mintJunior u x =>
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; simpa [Op.isRedeemSenior, State.claim, Rat.add_zero] using settled x
  | redeemJunior u k to =>
    simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; simpa [Op.isRedeemSenior, State.claim, Rat.add_zero] using settled 0
  | syncEpoch =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    rw [epoch_eq_settle h.mark_pos]; simpa [Op.isRedeemSenior, Rat.add_zero] using settled 0
  | transferSenior _ _ _ | transferJunior _ _ _ | send _ _ _ | donate _ _ | wrap _ _
  | unwrap _ _ | reprice _ _ _ =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; simp [Op.isRedeemSenior, State.claim, Rat.add_zero]

/-- Whatever holds at the start and survives each allowed operation holds at the end. The property
may count the operations done so far. -/
theorem run_induct {c : Config} {P : List Op → State → Prop} {ok : Op → Prop}
    (hstep : ∀ done s s' op, ok op → P done s → step c s op = some s' → P (done ++ [op]) s') :
    ∀ (ops done : List Op) (s s' : State), (∀ op, op ∈ ops → ok op) → P done s →
      run c s ops = some s' → P (done ++ ops) s'
  | [], done, s, s', _, hp, hr => by
    simp only [run, Option.some.injEq] at hr; simpa using hr ▸ hp
  | op :: ops, done, s, s', hok, hp, hr => by
    simp only [run, Option.bind_eq_some_iff] at hr
    obtain ⟨t, ht, hr⟩ := hr
    have := run_induct hstep ops (done ++ [op]) t s' (fun o ho => hok o (.tail _ ho))
      (hstep done s t op (hok op (.head _)) hp ht) hr
    simpa using this

theorem run_inv {c : Config} {s s' : State} {ops : List Op} (h : Inv c s)
    (hr : run c s ops = some s') : Inv c s' :=
  run_induct (P := fun _ t => Inv c t) (ok := fun _ => True)
    (fun _ _ _ _ _ hp hs => step_inv hp hs) ops [] s s' (fun _ _ => trivial) h hr

/-- `initialize` leaves balanced books and two seeds that are not empty. -/
theorem Initial.inv {c : Config} {s : State} (h : Initial c s) : c.Valid ∧ Inv c s := by
  have h1 := h.seed_size; have h2 := h.covered
  simp only [minSeedUsd, minCrBps, bpsDenominator] at h1 h2
  have e1 := h.shares; have e2 := h.supply; have e3 := h.lockedSenior; have e4 := h.lockedJunior
  simp only [sharesPerStroop] at e1 e2
  refine ⟨⟨by omega, by omega⟩, ⟨?_, ?_, ?_, h.priced⟩⟩
  · rw [h.susd, sumTo_const]; omega
  · rw [h.xbasket, sumTo_const]; omega
  · have := h.mark; have := h.mark_pos; omega

end Elastic.Tranche

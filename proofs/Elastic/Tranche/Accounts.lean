import Elastic.Tranche.Books
/-! # Nothing is created, and nobody else can touch your balance -/
namespace Elastic.Tranche

/-! ## What settling leaves alone -/

theorem Accounts.settleIfLive_ledgers (s : State) :
    s.settleIfLive.weusd = s.weusd ∧ s.settleIfLive.susd = s.susd ∧
      s.settleIfLive.xbasket = s.xbasket ∧ s.settleIfLive.wallet = s.wallet := by
  rcases settleIfLive_cases s with e | e <;> rw [e] <;> exact ⟨rfl, rfl, rfl, rfl⟩

theorem Accounts.epoch_ledgers (s : State) :
    s.epoch.2.weusd = s.weusd ∧ s.epoch.2.susd = s.susd ∧
      s.epoch.2.xbasket = s.xbasket ∧ s.epoch.2.wallet = s.wallet := by
  unfold State.epoch; split <;> exact ⟨rfl, rfl, rfl, rfl⟩

/-! ## Payouts come out of the vault -/

theorem Accounts.weusdFor_le {s : State} {usd : Nat} (h : usd ≤ s.total) :
    s.weusdFor usd ≤ s.weusd :=
  floor_le_self h

theorem Accounts.exitPays_le {s : State} {k : Nat} (h : k ≤ s.shares) : s.exitPays k ≤ s.weusd := by
  refine Accounts.weusdFor_le (Nat.le_trans ?_ (Nat.min_le_right s.nav s.total))
  rw [State.shown, mulDivFloor, Nat.mul_comm]; exact floor_le_self h

/-- One operation moves weUSD between the vault and the accounts, or not at all. -/
theorem Accounts.step_weusd {c : Config} {s s' : State} {op : Op}
    (hop : op.isInternal = true ∨ ∃ n t l, op = .reprice n t l) (hs : step c s op = some s') :
    s'.weusd + sumTo c.users s'.wallet = s.weusd + sumTo c.users s.wallet := by
  cases op with
  | mintSenior u x =>
    simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hu, _, hx, _⟩, rfl⟩ := hs
    have := sumTo_upd s.wallet (s.wallet u - x) hu
    simp only [settle_weusd, settle_wallet] at *; omega
  | redeemSenior u k to =>
    simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, ht, _, _, hk, _⟩, rfl⟩ := hs
    have hout := Accounts.exitPays_le hk
    obtain ⟨hw, _, _, hwal⟩ := Accounts.settleIfLive_ledgers s
    have := sumTo_upd s.wallet (s.wallet to + s.settleIfLive.exitPays k) ht
    simp only [hw, hwal] at *; omega
  | mintJunior u x =>
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, hu, _, hx, _⟩, rfl⟩ := hs
    have := sumTo_upd s.wallet (s.wallet u - x) hu
    simp only [settle_weusd, settle_wallet] at *; omega
  | redeemJunior u k to =>
    simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, ht, _, _, hk, _⟩, rfl⟩ := hs
    have hout := Accounts.weusdFor_le (Nat.le_trans
      (floor_le_self (a := (s.settle 0).total - ((s.settle 0).nav + (s.settle 0).owed)) hk)
      (Nat.sub_le _ _))
    generalize (s.settle 0).weusdFor _ = out at *
    have := sumTo_upd s.wallet (s.wallet to + out) ht
    simp only [settle_weusd, settle_wallet] at *; omega
  | syncEpoch =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    obtain ⟨hw, _, _, hwal⟩ := Accounts.epoch_ledgers s
    rw [hw, hwal]
  | send u to x =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨hx, hu, ht⟩, rfl⟩ := hs
    simp only [sumTo_moveOf hu ht hx]
  | donate u x =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨hx, hu⟩, rfl⟩ := hs
    have := sumTo_upd s.wallet (s.wallet u - x) hu
    simp only at *; omega
  | wrap _ _ | unwrap _ _ => simp [Op.isInternal] at hop
  | transferSenior _ _ _ | transferJunior _ _ _ | reprice _ _ _ =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; rfl

/-- **weUSD is only ever moved.** Whatever people do in the pool and whatever happens to prices, the
vault and the accounts together hold the same weUSD as before. -/
theorem weusd_is_conserved {c : Config} {s s' : State} {ops : List Op}
    (hops : ∀ op, op ∈ ops → op.isInternal = true ∨ ∃ n t l, op = .reprice n t l)
    (hr : run c s ops = some s') :
    s'.weusd + sumTo c.users s'.wallet = s.weusd + sumTo c.users s.wallet := by
  exact run_induct
    (P := fun _ t => t.weusd + sumTo c.users t.wallet = s.weusd + sumTo c.users s.wallet)
    (fun _ _ _ _ hok hp hs => (Accounts.step_weusd hok hs).trans hp) ops [] s s' hops rfl hr

/-- One operation that `u` does not sign takes nothing from `u`. -/
theorem Accounts.step_bystander {c : Config} {s s' : State} {op : Op} {u : Nat}
    (hop : op.actor ≠ some u) (hs : step c s op = some s') :
    s.susd u ≤ s'.susd u ∧ s.xbasket u ≤ s'.xbasket u ∧ s.wallet u ≤ s'.wallet u := by
  have adds : ∀ (f : Nat → Nat) (a x : Nat), f u ≤ upd f a (f a + x) u := fun f a x => by
    simp only [upd]; split
    · rename_i e; rw [e]; exact Nat.le_add_right _ _
    · exact Nat.le_refl _
  cases op with
  | mintSenior v x =>
    have hv : u ≠ v := fun e => hop (e ▸ rfl)
    simp only [step, State.mintSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact ⟨adds _ _ _, Nat.le_refl _, Nat.le_of_eq (upd_other hv).symm⟩
  | redeemSenior v k to =>
    have hv : u ≠ v := fun e => hop (e ▸ rfl)
    simp only [step, State.redeemSenior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    obtain ⟨_, hsusd, hx, hwal⟩ := Accounts.settleIfLive_ledgers s
    simp only [hsusd, hx, hwal]
    exact ⟨Nat.le_of_eq (upd_other hv).symm, Nat.le_refl _, adds _ _ _⟩
  | mintJunior v x =>
    have hv : u ≠ v := fun e => hop (e ▸ rfl)
    simp only [step, State.mintJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact ⟨Nat.le_refl _, adds _ _ _, Nat.le_of_eq (upd_other hv).symm⟩
  | redeemJunior v k to =>
    have hv : u ≠ v := fun e => hop (e ▸ rfl)
    simp only [step, State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact ⟨Nat.le_refl _, Nat.le_of_eq (upd_other hv).symm, adds _ _ _⟩
  | syncEpoch =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    obtain ⟨_, hsusd, hx, hwal⟩ := Accounts.epoch_ledgers s
    rw [hsusd, hx, hwal]
    exact ⟨Nat.le_refl _, Nat.le_refl _, Nat.le_refl _⟩
  | transferSenior v to k =>
    have hv : u ≠ v := fun e => hop (e ▸ rfl)
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact ⟨le_moveOf hv, Nat.le_refl _, Nat.le_refl _⟩
  | transferJunior v to k =>
    have hv : u ≠ v := fun e => hop (e ▸ rfl)
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact ⟨Nat.le_refl _, le_moveOf hv, Nat.le_refl _⟩
  | send v to x =>
    have hv : u ≠ v := fun e => hop (e ▸ rfl)
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact ⟨Nat.le_refl _, Nat.le_refl _, le_moveOf hv⟩
  | donate v x | unwrap v x =>
    have hv : u ≠ v := fun e => hop (e ▸ rfl)
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact ⟨Nat.le_refl _, Nat.le_refl _, Nat.le_of_eq (upd_other hv).symm⟩
  | wrap v x =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact ⟨Nat.le_refl _, Nat.le_refl _, adds _ _ _⟩
  | reprice n t l =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs
    exact ⟨Nat.le_refl _, Nat.le_refl _, Nat.le_refl _⟩

/-- **An account that signs nothing and has approved nobody loses no tokens**: no sUSD shares, no
xBASKET, no weUSD. -/
theorem bystander_loses_nothing {c : Config} {s s' : State} {ops : List Op} {u : Nat}
    (hops : ∀ op, op ∈ ops → op.actor ≠ some u) (hr : run c s ops = some s') :
    s.susd u ≤ s'.susd u ∧ s.xbasket u ≤ s'.xbasket u ∧ s.wallet u ≤ s'.wallet u := by
  refine run_induct
    (P := fun _ t => s.susd u ≤ t.susd u ∧ s.xbasket u ≤ t.xbasket u ∧ s.wallet u ≤ t.wallet u)
    (fun _ _ _ _ hok hp hs => ?_) ops [] s s' hops
    ⟨Nat.le_refl _, Nat.le_refl _, Nat.le_refl _⟩ hr
  have h := Accounts.step_bystander hok hs
  exact ⟨Nat.le_trans hp.1 h.1, Nat.le_trans hp.2.1 h.2.1, Nat.le_trans hp.2.2 h.2.2⟩

end Elastic.Tranche

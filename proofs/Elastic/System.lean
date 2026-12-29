import Elastic.Status
import Elastic.Tranche.Overflow
/-!
# The whole system

The pool's proofs let eUSD change in any way and take weUSD for granted. Here the two are put
together: one state holds eUSD, weUSD, the tranche vault and xBASKET, and the pool reads its prices
and keeps its collateral where the contracts do. Every history of the whole is then a history of
each part, so the theorems about eUSD and about the pool hold for it, and what the pool assumed
about eUSD and weUSD is proved.

The tranche vault is an account of eUSD and weUSD like any other, except that its own code is all
that can act for it: it sends weUSD and does nothing else.
-/
namespace Elastic.System

/-! ## The model -/

structure Config where
  eusd : Elastic.Config
  pool : Tranche.Config

/-- The tranche vault's account. The pool's accounts are all the others, under the same numbers. -/
def Config.vault (c : Config) : Nat := c.pool.users

/-- `MIN_SEED_USD` times `SHARES_PER_SEED_STROOP`: the fewest shares `initialize` can lock. -/
def minSeedShares : Nat := 1000000000 * 1000000

structure Config.Valid (c : Config) : Prop where
  eusd : c.eusd.Valid
  accounts : c.eusd.users = c.pool.users + 1
  /-- The weUSD contract is not the tranche vault. -/
  wrapper : c.eusd.wrapper < c.pool.users
  seed : minSeedShares ≤ c.eusd.seed

structure State where
  /-- eUSD and weUSD. -/
  eusd : Vault
  /-- `Senior` and `SeniorShares`. -/
  nav : Nat
  shares : Nat
  mark : Nat
  susd : Nat → Nat
  /-- xBASKET. -/
  supply : Nat
  xbasket : Nat → Nat

/-- What the pool sees: `Pool::load` and `require_live`. `weUSD.convert_to_assets` is eUSD's
`assets_from_shares`. -/
def State.view (c : Config) (s : State) : Tranche.State where
  weusd := s.eusd.books.weusd c.vault
  eusdNav := s.eusd.books.nav
  eusdShares := s.eusd.books.total
  live := decide (s.eusd.status = .live)
  nav := s.nav
  shares := s.shares
  mark := s.mark
  susd := s.susd
  supply := s.supply
  xbasket := s.xbasket
  wallet u := if u = c.vault then 0 else s.eusd.books.weusd u

/-- The pool stores its own part of `t`, and eUSD and weUSD are left as `v`. -/
def State.store (v : Vault) (t : Tranche.State) : State where
  eusd := v
  nav := t.nav
  shares := t.shares
  mark := t.mark
  susd := t.susd
  supply := t.supply
  xbasket := t.xbasket

def _root_.Elastic.Act.actor : Act → Option Nat
  | .trade op => op.actor
  | _ => none

inductive Call where
  /-- A call to eUSD or weUSD, by anyone but the tranche vault. -/
  | eusd (a : Act)
  /-- A call to the tranche vault or xBASKET. -/
  | pool (op : Tranche.Op)

def Call.actor : Call → Option Nat
  | .eusd a => a.actor
  | .pool op => op.actor

/-- One successful call. The tranche vault takes and pays weUSD with a `weusd.transfer`, which has
to succeed too. -/
def step (c : Config) (s : State) : Call → Option State
  | .eusd a =>
    if a.actor = some c.vault then none else (s.eusd.act c.eusd a).map fun v => { s with eusd := v }
  | .pool op => (Tranche.step c.pool (s.view c) op).bind fun t =>
    let move := fun a b k =>
      (s.eusd.act c.eusd (.trade (.weusdTransfer a b k))).map fun v => State.store v t
    match op with
    | .mintSenior u x | .mintJunior u x => move u c.vault x
    | .redeemSenior _ _ to | .redeemJunior _ _ to => move c.vault to ((s.view c).weusd - t.weusd)
    | .syncEpoch | .transferSenior _ _ _ | .transferJunior _ _ _ => some (State.store s.eusd t)
    -- These are calls to weUSD or eUSD.
    | .send _ _ _ | .donate _ _ | .wrap _ _ | .unwrap _ _ | .reprice _ _ _ => none

def run (c : Config) (s : State) : List Call → Option State
  | [] => some s
  | call :: calls => (step c s call).bind fun s' => run c s' calls

/-- `initialize` of the tranche vault has just run, on an eUSD with any history. -/
structure Launch (c : Config) (v₀ : Vault) (before : List Act) (s : State) : Prop where
  eusd : v₀.Initial c.eusd
  history : v₀.play c.eusd before = some s.eusd
  pool : Tranche.Initial c.pool (s.view c)

/-! ## One history, seen from each side -/

/-- What a call is to the pool. `s'` is the state it leaves. -/
def Call.asPool (c : Config) (s' : State) : Call → Tranche.Op
  | .pool op => op
  | .eusd (.trade (.wrap u k)) => .wrap u k
  | .eusd (.trade (.unwrap u k)) => .unwrap u k
  | .eusd (.trade (.weusdTransfer u to k)) => if to = c.vault then .donate u k else .send u to k
  | .eusd _ => .reprice s'.eusd.books.nav s'.eusd.books.total (decide (s'.eusd.status = .live))

variable {c : Config}

theorem view_store {v : Vault} {t : Tranche.State} (h1 : v.books.weusd c.vault = t.weusd)
    (h2 : v.books.nav = t.eusdNav) (h3 : v.books.total = t.eusdShares)
    (h4 : decide (v.status = .live) = t.live)
    (h5 : ∀ u, (if u = c.vault then 0 else v.books.weusd u) = t.wallet u) :
    (State.store v t).view c = t := by
  cases t
  simp only [State.view, State.store, Tranche.State.mk.injEq]
  exact ⟨h1, h2, h3, h4, trivial, trivial, trivial, trivial, trivial, trivial, funext h5⟩

/-- `weusd.transfer` moves weUSD and nothing else. -/
theorem move_spec {v v' : Vault} {a b k : Nat}
    (h : v.act c.eusd (.trade (.weusdTransfer a b k)) = some v') :
    v' = { v with books := { v.books with weusd := Elastic.moveOf v.books.weusd a b k } } ∧
      k ≤ v.books.weusd a ∧ a < c.eusd.users ∧ a ≠ c.eusd.wrapper ∧ b < c.eusd.users := by
  simp only [Vault.act, Vault.trade, Elastic.step, Option.bind_eq_some_iff,
    Option.ite_none_right_eq_some, Option.some.injEq] at h
  obtain ⟨_, ⟨hg, rfl⟩, rfl⟩ := h
  exact ⟨rfl, hg⟩

/-- Which parts of the pool's state a call leaves alone: eUSD always, and weUSD in some. -/
theorem pool_step_eusd {t t' : Tranche.State} {pc : Tranche.Config} {op : Tranche.Op}
    (h : Tranche.step pc t op = some t') (hop : ∀ n k l, op ≠ .reprice n k l) :
    t'.eusdNav = t.eusdNav ∧ t'.eusdShares = t.eusdShares ∧ t'.live = t.live := by
  have hs := Tranche.settleIfLive_cases t
  cases op with
  | reprice n k l => exact absurd rfl (hop n k l)
  | redeemSenior u k to =>
    simp only [Tranche.step, Tranche.State.redeemSenior, Option.ite_none_right_eq_some,
      Option.some.injEq] at h
    obtain ⟨_, rfl⟩ := h
    rcases hs with e | e <;> simp [e]
  | syncEpoch =>
    simp only [Tranche.step, Option.ite_none_right_eq_some, Option.some.injEq] at h
    obtain ⟨_, rfl⟩ := h
    simp only [Tranche.State.epoch]; split <;> exact ⟨rfl, rfl, rfl⟩
  | mintSenior | mintJunior | redeemJunior =>
    simp only [Tranche.step, Tranche.State.mintSenior, Tranche.State.mintJunior,
      Tranche.State.redeemJunior, Option.ite_none_right_eq_some, Option.some.injEq] at h
    obtain ⟨_, rfl⟩ := h; exact ⟨rfl, rfl, rfl⟩
  | transferSenior | transferJunior | send | donate | wrap | unwrap =>
    simp only [Tranche.step, Option.ite_none_right_eq_some, Option.some.injEq] at h
    obtain ⟨_, rfl⟩ := h; exact ⟨rfl, rfl, rfl⟩

/-- A deposit takes exactly its amount of weUSD from the depositor. -/
theorem deposit_moves {t t' : Tranche.State} {pc : Tranche.Config} {u x : Nat}
    (h : Tranche.step pc t (.mintSenior u x) = some t' ∨
      Tranche.step pc t (.mintJunior u x) = some t') :
    t'.weusd = t.weusd + x ∧ t'.wallet = upd t.wallet u (t.wallet u - x) ∧ u < pc.users := by
  rcases h with h | h <;>
  · simp only [Tranche.step, Tranche.State.mintSenior, Tranche.State.mintJunior,
      Option.ite_none_right_eq_some, Option.some.injEq] at h
    obtain ⟨⟨_, hu, _⟩, rfl⟩ := h
    exact ⟨rfl, rfl, hu⟩

/-- A redemption pays the recipient exactly what leaves the vault. -/
theorem redemption_moves {t t' : Tranche.State} {pc : Tranche.Config} {u k to : Nat}
    (h : Tranche.step pc t (.redeemSenior u k to) = some t' ∨
      Tranche.step pc t (.redeemJunior u k to) = some t') :
    t'.weusd ≤ t.weusd ∧ t'.wallet = upd t.wallet to (t.wallet to + (t.weusd - t'.weusd)) ∧
      to < pc.users := by
  rcases h with h | h
  · simp only [Tranche.step, Tranche.State.redeemSenior, Option.ite_none_right_eq_some,
      Option.some.injEq] at h
    obtain ⟨⟨_, hto, _, _, hk, _, _⟩, rfl⟩ := h
    have hout := Tranche.exitPays_le_weusd hk
    have e : t.settleIfLive.weusd = t.weusd ∧ t.settleIfLive.wallet = t.wallet := by
      rcases Tranche.settleIfLive_cases t with e | e <;> simp [e]
    rw [e.1] at hout
    refine ⟨?_, ?_, hto⟩
    · show t.settleIfLive.weusd - _ ≤ _; omega
    · show upd _ _ _ = upd _ _ (_ + (_ - (t.settleIfLive.weusd - _)))
      rw [e.1, e.2, Nat.sub_sub_self hout]
  · simp only [Tranche.step, Tranche.State.redeemJunior, Option.ite_none_right_eq_some,
      Option.some.injEq] at h
    obtain ⟨⟨_, _, hto, _, _, hk, hcl, _⟩, rfl⟩ := h
    generalize hout : (t.settle 0).weusdFor _ = out
    have hle : out ≤ t.weusd := by
      rw [← hout]
      refine floor_le_self (Nat.le_trans (floor_le_self hk) ?_)
      simp only [Tranche.settle_total]; omega
    refine ⟨Nat.sub_le _ _, ?_, hto⟩
    show upd _ _ _ = upd _ _ (_ + (t.weusd - (t.weusd - out)))
    rw [Nat.sub_sub_self hle]; rfl

/-- **To the pool, every call is one of the operations its theorems are about**, and leaves it in
the state its model says: a call to the pool is itself, wrapping, unwrapping and sending weUSD are
what they are, and any other call to eUSD is a change of its price or status. -/
theorem step_is_a_pool_step (hc : c.Valid) {s s' : State} {call : Call}
    (h : Inv c.eusd s.eusd.books) (hs : step c s call = some s') :
    Tranche.step c.pool (s.view c) (call.asPool c s') = some (s'.view c) := by
  have hv : c.vault = c.pool.users := rfl
  cases call with
  | pool op =>
    simp only [step, Option.bind_eq_some_iff] at hs
    obtain ⟨t, ht, hs⟩ := hs
    show Tranche.step c.pool (s.view c) op = _
    rw [ht]
    have deposit : ∀ u x, (Tranche.step c.pool (s.view c) (.mintSenior u x) = some t ∨
        Tranche.step c.pool (s.view c) (.mintJunior u x) = some t) →
        (t.eusdNav = (s.view c).eusdNav ∧ t.eusdShares = (s.view c).eusdShares ∧
          t.live = (s.view c).live) →
        ((s.eusd.act c.eusd (.trade (.weusdTransfer u c.vault x))).map
          fun v => State.store v t) = some s' → some t = some (s'.view c) := fun u x hop he hm => by
      simp only [Option.map_eq_some_iff] at hm
      obtain ⟨v, hv', rfl⟩ := hm
      obtain ⟨rfl, _⟩ := move_spec hv'
      obtain ⟨e1, e2, hu⟩ := deposit_moves hop
      have hne : c.vault ≠ u := by omega
      refine congrArg some (Eq.symm ?_)
      refine view_store ?_ he.1.symm he.2.1.symm he.2.2.symm fun w => ?_
      · rw [e1]; exact moveOf_to hne
      · rw [e2]
        by_cases hw : w = c.vault
        · subst hw; simp [upd_other hne, State.view]
        · rw [ite_eq_right hw]
          by_cases hwu : w = u
          · subst hwu; rw [upd_same]; simp only [moveOf_from hne, State.view, hw, ite_false]
          · rw [upd_other hwu]; simp only [moveOf_other hwu hw, State.view, hw, ite_false]
    have redeem : ∀ u k to, (Tranche.step c.pool (s.view c) (.redeemSenior u k to) = some t ∨
        Tranche.step c.pool (s.view c) (.redeemJunior u k to) = some t) →
        (t.eusdNav = (s.view c).eusdNav ∧ t.eusdShares = (s.view c).eusdShares ∧
          t.live = (s.view c).live) →
        ((s.eusd.act c.eusd (.trade (.weusdTransfer c.vault to ((s.view c).weusd - t.weusd)))).map
          fun v => State.store v t) = some s' → some t = some (s'.view c) :=
        fun u k to hop he hm => by
      simp only [Option.map_eq_some_iff] at hm
      obtain ⟨v, hv', rfl⟩ := hm
      obtain ⟨rfl, _⟩ := move_spec hv'
      obtain ⟨e1, e2, hto⟩ := redemption_moves hop
      have hne : to ≠ c.vault := by omega
      refine congrArg some (Eq.symm ?_)
      refine view_store ?_ he.1.symm he.2.1.symm he.2.2.symm fun w => ?_
      · refine (moveOf_from hne).trans ?_
        show (s.view c).weusd - _ = _; omega
      · rw [e2]
        by_cases hw : w = c.vault
        · subst hw; simp [upd_other (Ne.symm hne), State.view]
        · rw [ite_eq_right hw]
          by_cases hwt : w = to
          · subst hwt; rw [upd_same]; simp only [moveOf_to hne, State.view, hw, ite_false]
          · rw [upd_other hwt]; simp only [moveOf_other hw hwt, State.view, hw, ite_false]
    have still : (t.eusdNav = (s.view c).eusdNav ∧ t.eusdShares = (s.view c).eusdShares ∧
          t.live = (s.view c).live) → t.weusd = (s.view c).weusd → t.wallet = (s.view c).wallet →
        some (State.store s.eusd t) = some s' → some t = some (s'.view c) :=
        fun he e1 e2 hm => by
      simp only [Option.some.injEq] at hm
      subst hm
      exact congrArg some (view_store e1.symm he.1.symm he.2.1.symm he.2.2.symm fun w => by
        rw [e2]; rfl).symm
    cases op with
    | mintSenior u x => exact deposit u x (.inl ht) (pool_step_eusd ht nofun) hs
    | mintJunior u x => exact deposit u x (.inr ht) (pool_step_eusd ht nofun) hs
    | redeemSenior u k to => exact redeem u k to (.inl ht) (pool_step_eusd ht nofun) hs
    | redeemJunior u k to => exact redeem u k to (.inr ht) (pool_step_eusd ht nofun) hs
    | syncEpoch =>
      have he := pool_step_eusd ht nofun
      simp only [Tranche.step, Option.ite_none_right_eq_some, Option.some.injEq] at ht
      obtain ⟨_, ht⟩ := ht
      have e : t.weusd = (s.view c).weusd ∧ t.wallet = (s.view c).wallet := by
        rw [← ht]; simp only [Tranche.State.epoch]; split <;> exact ⟨rfl, rfl⟩
      exact still he e.1 e.2 hs
    | transferSenior | transferJunior =>
      have he := pool_step_eusd ht nofun
      simp only [Tranche.step, Option.ite_none_right_eq_some, Option.some.injEq] at ht
      obtain ⟨_, ht⟩ := ht
      exact still he (by rw [← ht]) (by rw [← ht]) hs
    | send | donate | wrap | unwrap | reprice => cases hs
  | eusd a =>
    simp only [step, Option.ite_none_left_eq_some, Option.map_eq_some_iff] at hs
    obtain ⟨hact, v, hv', rfl⟩ := hs
    have hinv : Inv c.eusd v.books := by
      obtain ⟨ops, hr, _⟩ := Vault.act_is_run hv'
      exact run_inv hc.eusd h hr
    have price : v.books.weusd = s.eusd.books.weusd →
        Tranche.step c.pool (s.view c) (.reprice v.books.nav v.books.total
          (decide (v.status = .live))) = some (State.view c { s with eusd := v }) := fun e => by
      simp only [Tranche.step, hinv.total_pos hc.eusd, ite_true, State.view, e]
    cases a with
    | sync now sample =>
      refine price ?_
      simp only [Vault.act, Option.some.injEq] at hv'
      subst hv'
      rcases Vault.sync_cases c.eusd s.eusd now sample with ⟨e, _⟩ | e | ⟨e, _⟩ <;> rw [e] <;> rfl
    | confirm now expected =>
      obtain ⟨_, _, _, _, _, _, rfl⟩ := Vault.confirm_spec hv'
      exact price rfl
    | updateOracle i new => exact price (by rw [(update_oracle_changes_no_value hv').1])
    | trade op =>
      obtain ⟨hstep, _, _, _, _, _, _, _⟩ := Vault.trade_spec hv'
      cases op with
      | mint | redeem | transfer | claim | donate | clawback =>
        refine price ?_
        simp only [Elastic.step, Option.ite_none_right_eq_some, Option.some.injEq] at hstep
        obtain ⟨_, hstep⟩ := hstep
        exact (congrArg Elastic.State.weusd hstep).symm
      | reprice p => cases hv'
      | wrap u k =>
        simp only [Vault.act, Vault.trade, Elastic.step, Option.bind_eq_some_iff,
          Option.ite_none_right_eq_some, Option.some.injEq] at hv'
        obtain ⟨_, ⟨⟨_, _, hu, _⟩, rfl⟩, rfl⟩ := hv'
        have hne : u ≠ c.vault := fun e => hact (by rw [← e]; rfl)
        have hu : u < c.pool.users := by have := hc.accounts; omega
        simp only [Call.asPool, Tranche.step, hu, ite_true, State.view, Option.some.injEq,
          Tranche.State.mk.injEq, upd_other (Ne.symm hne), true_and]
        funext w
        by_cases hw : w = c.vault
        · subst hw; simp [upd_other (Ne.symm hne)]
        · by_cases hwu : w = u <;> simp [upd, hw, hwu, hne]
      | unwrap u k =>
        simp only [Vault.act, Vault.trade, Elastic.step, Option.bind_eq_some_iff,
          Option.ite_none_right_eq_some, Option.some.injEq] at hv'
        obtain ⟨_, ⟨⟨_, hk, _, hu, _⟩, rfl⟩, rfl⟩ := hv'
        have hne : u ≠ c.vault := fun e => hact (by rw [← e]; rfl)
        have hu : u < c.pool.users := by have := hc.accounts; omega
        simp only [Call.asPool, Tranche.step, hu, hne, hk, ite_true, ite_false, State.view,
          Option.some.injEq, Tranche.State.mk.injEq, upd_other (Ne.symm hne), true_and, and_true]
        funext w
        by_cases hw : w = c.vault
        · subst hw; simp [upd_other (Ne.symm hne)]
        · by_cases hwu : w = u <;> simp [upd, hw, hwu, hne]
      | weusdTransfer u to k =>
        have hne : u ≠ c.vault := fun e => hact (by rw [← e]; rfl)
        obtain ⟨rfl, hk, hu, _, hto⟩ := move_spec hv'
        have hu : u < c.pool.users := by have := hc.accounts; omega
        have hk' : k ≤ (s.view c).wallet u := by simpa only [State.view, hne, ite_false] using hk
        simp only [Call.asPool]
        split
        · rename_i e
          subst e
          simp only [Tranche.step]
          rw [ite_eq_left ⟨hk', hu⟩]
          simp only [State.view, Option.some.injEq,
            Tranche.State.mk.injEq, moveOf_to (Ne.symm hne), true_and]
          funext w
          by_cases hw : w = c.vault
          · subst hw; simp [upd_other (Ne.symm hne)]
          · by_cases hwu : w = u
            · subst hwu; simp [hw, moveOf_from (Ne.symm hw)]
            · simp [hw, upd_other hwu, moveOf_other hwu hw]
        · rename_i hto'
          have hto : to < c.pool.users := by have := hc.accounts; omega
          simp only [Tranche.step]
          rw [ite_eq_left ⟨hk', hu, hto⟩]
          simp only [State.view, Option.some.injEq,
            Tranche.State.mk.injEq, moveOf_other (Ne.symm hne) (Ne.symm hto'), true_and]
          funext w
          by_cases hw : w = c.vault
          · subst hw
            simp [Tranche.moveOf, upd, Ne.symm hne, Ne.symm hto']
          · by_cases h1 : w = to <;> by_cases h2 : w = u <;>
              simp [Tranche.moveOf, Elastic.moveOf, upd, hw, h1, h2, hne, hto'] <;> grind

/-- To eUSD and weUSD, a call to the pool is at most one transfer of weUSD. -/
theorem step_is_a_vault_step {s s' : State} {call : Call} (hs : step c s call = some s') :
    ∃ as, s.eusd.play c.eusd as = some s'.eusd ∧
      ∀ a, a ∈ as → call = .eusd a ∨ ∃ x y k, a = .trade (.weusdTransfer x y k) := by
  cases call with
  | eusd a =>
    simp only [step, Option.ite_none_left_eq_some, Option.map_eq_some_iff] at hs
    obtain ⟨_, v, hv, rfl⟩ := hs
    exact ⟨[a], by simp only [Vault.play, hv, Option.bind_some],
      fun b hb => .inl (by simp at hb; rw [hb])⟩
  | pool op =>
    simp only [step, Option.bind_eq_some_iff] at hs
    obtain ⟨t, _, hs⟩ := hs
    have moved : ∀ x y k, ((s.eusd.act c.eusd (.trade (.weusdTransfer x y k))).map
        fun v => State.store v t) = some s' → ∃ as, s.eusd.play c.eusd as = some s'.eusd ∧
          ∀ a, a ∈ as → Call.pool op = .eusd a ∨ ∃ x y k, a = .trade (.weusdTransfer x y k) :=
        fun x y k hm => by
      simp only [Option.map_eq_some_iff] at hm
      obtain ⟨v, hv, rfl⟩ := hm
      exact ⟨[.trade (.weusdTransfer x y k)], by simp only [Vault.play, hv, Option.bind_some]; rfl,
        fun b hb => .inr ⟨x, y, k, by simpa using hb⟩⟩
    cases op with
    | mintSenior | mintJunior | redeemSenior | redeemJunior => exact moved _ _ _ hs
    | syncEpoch | transferSenior | transferJunior =>
      simp only [Option.some.injEq] at hs
      subst hs
      exact ⟨[], rfl, nofun⟩
    | send | donate | wrap | unwrap | reprice => cases hs

theorem play_append {v m v' : Vault} {ec : Elastic.Config} : ∀ {as as' : List Act},
    v.play ec as = some m → m.play ec as' = some v' → v.play ec (as ++ as') = some v'
  | [], _, h, h' => by simp only [Vault.play, Option.some.injEq] at h; subst h; exact h'
  | a :: as, _, h, h' => by
    simp only [Vault.play, Option.bind_eq_some_iff] at h
    obtain ⟨x, hx, h⟩ := h
    simp only [List.cons_append, Vault.play, hx, Option.bind_some]
    exact play_append h h'

theorem step_inv (hc : c.Valid) {s s' : State} {call : Call} (h : Inv c.eusd s.eusd.books)
    (hs : step c s call = some s') : Inv c.eusd s'.eusd.books := by
  obtain ⟨as, hp, _⟩ := step_is_a_vault_step hs
  obtain ⟨ops, hr, _⟩ := Vault.play_is_run hp
  exact run_inv hc.eusd h hr

/-- **A history of the whole system is a history of eUSD and weUSD.** The calls are those made to
them, and the transfers of weUSD that the pool makes. So every theorem about eUSD holds with the
pool on top. -/
theorem run_is_a_vault_run : ∀ {calls : List Call} {s s' : State}, run c s calls = some s' →
    ∃ as, s.eusd.play c.eusd as = some s'.eusd ∧
      ∀ a, a ∈ as → .eusd a ∈ calls ∨ ∃ x y k, a = .trade (.weusdTransfer x y k)
  | [], s, s', hr => by
    simp only [run, Option.some.injEq] at hr; subst hr; exact ⟨[], rfl, nofun⟩
  | call :: calls, s, s', hr => by
    simp only [run, Option.bind_eq_some_iff] at hr
    obtain ⟨m, hm, hr⟩ := hr
    obtain ⟨as, h1, h2⟩ := step_is_a_vault_step hm
    obtain ⟨as', h1', h2'⟩ := run_is_a_vault_run hr
    refine ⟨as ++ as', play_append h1 h1', fun a ha => ?_⟩
    rcases List.mem_append.1 ha with h | h
    · exact (h2 a h).imp (fun e => by simp [e]) id
    · exact (h2' a h).imp (List.mem_cons_of_mem _) id

theorem asPool_actor {s' : State} {call : Call} {u : Nat}
    (h : (call.asPool c s').actor = some u) : call.actor = some u := by
  cases call with
  | pool op => exact h
  | eusd a =>
    cases a with
    | trade op =>
      cases op with
      | weusdTransfer a b k => simp only [Call.asPool] at h; split at h <;> exact h
      | wrap | unwrap => exact h
      | _ => cases h
    | _ => cases h

/-- **A history of the whole system is a history of the pool**, one operation for each call, and
nobody spends anything in it who did not sign a call. So every theorem about the pool holds with the
real eUSD and weUSD below it. -/
theorem run_is_a_pool_run (hc : c.Valid) : ∀ {calls : List Call} {s s' : State},
    Inv c.eusd s.eusd.books → run c s calls = some s' →
    ∃ ops, Tranche.run c.pool (s.view c) ops = some (s'.view c) ∧ ops.length = calls.length ∧
      ∀ op, op ∈ ops → ∀ u, op.actor = some u → ∃ call, call ∈ calls ∧ call.actor = some u
  | [], s, s', _, hr => by
    simp only [run, Option.some.injEq] at hr; subst hr; exact ⟨[], rfl, rfl, nofun⟩
  | call :: calls, s, s', h, hr => by
    simp only [run, Option.bind_eq_some_iff] at hr
    obtain ⟨m, hm, hr⟩ := hr
    obtain ⟨ops, h1, h2, h3⟩ := run_is_a_pool_run hc (step_inv hc h hm) hr
    refine ⟨call.asPool c m :: ops, ?_, by simp [h2], fun op hop u hu => ?_⟩
    · simp only [Tranche.run, step_is_a_pool_step hc h hm, Option.bind_some, h1]
    · rcases List.mem_cons.1 hop with rfl | hop
      · exact ⟨call, by simp, asPool_actor hu⟩
      · obtain ⟨x, hx, hxu⟩ := h3 op hop u hu
        exact ⟨x, List.mem_cons_of_mem _ hx, hxu⟩

/-! ## What the pool may assume about eUSD and weUSD -/

/-- What both sets of books look like, whatever has been called since the pool's launch. -/
theorem from_launch (hc : c.Valid) {v₀ : Vault} {before : List Act} {s₀ s : State}
    {calls : List Call} (h : Launch c v₀ before s₀) (hr : run c s₀ calls = some s) :
    Inv c.eusd s.eusd.books ∧ s.eusd.Sound ∧ c.pool.Valid ∧ Tranche.Inv c.pool (s.view c) := by
  obtain ⟨ops, hops, _⟩ := Vault.play_is_run h.history
  have h0 := run_inv hc.eusd h.eusd.books.inv hops
  obtain ⟨as, hp, _⟩ := run_is_a_vault_run hr
  obtain ⟨ops', hops', _⟩ := Vault.play_is_run hp
  obtain ⟨ops'', hops'', _⟩ := run_is_a_pool_run hc h0 hr
  exact ⟨run_inv hc.eusd h0 hops',
    Vault.play_sound (Vault.play_sound h.eusd.sound h.history) hp, h.pool.inv.1,
    Tranche.run_inv h.pool.inv.2 hops''⟩

/-- **Every weUSD has an eUSD share behind it, and there are always at least a hundred whole weUSD's
worth of shares**, those of eUSD's locked seed. The pool's overflow theorems use both. The weUSD of
all accounts together, the tranche vault's included, is no more than the shares beyond the seed. -/
theorem weusd_is_backed (hc : c.Valid) {s : State} (h : Inv c.eusd s.eusd.books) :
    sumTo c.pool.users (s.view c).wallet + (s.view c).weusd + c.eusd.seed
        ≤ (s.view c).eusdShares ∧
      100 * Tranche.weusdUnit ≤ (s.view c).eusdShares := by
  have h1 : sumTo c.pool.users (s.view c).wallet = sumTo c.pool.users s.eusd.books.weusd :=
    sumTo_congr fun u hu => ite_eq_right (Nat.ne_of_lt hu)
  have h2 := h.weusd_sum
  rw [hc.accounts] at h2
  simp only [sumTo] at h2
  have h3 := h.wrapped
  have h4 := h.holder_le (u := c.eusd.wrapper) hc.eusd.wrapper_lt
  have h5 := hc.seed
  have h6 := h.seed_le
  simp only [minSeedShares, Tranche.weusdUnit, State.view, Config.vault] at *
  omega

/-- **The pool only takes deposits, pays gains and lets xBASKET leave at prices that were checked.**
When one of these calls goes through, one single `sync_rebase` read every price from a feed that was
not stale at that moment (or they are the ones from eUSD's launch), and no other reading is waiting.
-/
theorem pool_trades_at_checked_prices {v₀ : Vault} {before : List Act} {s₀ s s' : State}
    {calls : List Call} (h : Launch c v₀ before s₀) (hr : run c s₀ calls = some s)
    {op : Tranche.Op} (hs : step c s (.pool op) = some s')
    (hop : (∃ u x, op = .mintSenior u x ∨ op = .mintJunior u x) ∨
      (∃ u k to, op = .redeemJunior u k to) ∨ op = .syncEpoch) :
    s.eusd.pending = none ∧ s.eusd.books.nav < i128Limit ∧
      (s.eusd.accepted = v₀.accepted ∨ ∃ now sample,
        (.sync now sample ∈ before ∨ .eusd (.sync now sample) ∈ calls) ∧
        ∀ i, i < c.eusd.assets → sample i = some (s.eusd.books.price i, s.eusd.time i) ∧
          0 < s.eusd.books.price i ∧ s.eusd.time i ≤ now) := by
  simp only [step, Option.bind_eq_some_iff] at hs
  obtain ⟨t, ht, _⟩ := hs
  have hlive : (s.view c).live = true := by
    rcases hop with ⟨u, x, rfl | rfl⟩ | ⟨u, k, to, rfl⟩ | rfl <;>
    · simp only [Tranche.step, Tranche.State.mintSenior, Tranche.State.mintJunior,
        Tranche.State.redeemJunior, Option.ite_none_right_eq_some] at ht
      first
        | exact ht.1.1
        | exact ht.1
  obtain ⟨as, hp, hm⟩ := run_is_a_vault_run hr
  obtain ⟨h1, h2, h3⟩ := live_prices_were_all_fresh h.eusd (play_append h.history hp)
    (of_decide_eq_true hlive)
  refine ⟨h1, h2, h3.imp_right fun ⟨now, sample, ha, h⟩ => ⟨now, sample, ?_, h⟩⟩
  rcases List.mem_append.1 ha with h | h
  · exact .inl h
  · exact .inr ((hm _ h).resolve_right nofun)

/-- What the pool's overflow theorems assume holds after any history, as long as the stored numbers
fit. -/
theorem pool_is_ready (hc : c.Valid) {v₀ : Vault} {before : List Act} {s₀ s : State}
    {calls : List Call} (h : Launch c v₀ before s₀) (hr : run c s₀ calls = some s)
    (hf : Tranche.Fits (s.view c)) : Tranche.Ready c.pool (s.view c) := by
  obtain ⟨hi, _, _, hp⟩ := from_launch hc h hr
  obtain ⟨ops, hops, _⟩ := Vault.play_is_run h.history
  obtain ⟨ops', hr', _⟩ := run_is_a_pool_run hc (run_inv hc.eusd h.eusd.books.inv hops) hr
  have hb := weusd_is_backed hc hi
  exact ⟨hp, Tranche.bounded_from_launch h.pool hr', hf, by omega, by omega⟩

/-- **On the real eUSD, a call to the pool overflows only if it is a deposit too large to store.**
Any other call that the model of the whole system accepts goes through the pool's checked
arithmetic, and leaves what the model says. `hf` is a limit on size: the stored numbers fit in an
`i128`, and eUSD's NAV does five times over. Nothing else is assumed about how eUSD or its price got
where they are. -/
theorem pool_calls_do_not_overflow (hc : c.Valid) {v₀ : Vault} {before : List Act}
    {s₀ s s' : State}
    {calls : List Call} (h : Launch c v₀ before s₀) (hr : run c s₀ calls = some s)
    (hf : Tranche.Fits (s.view c)) {op : Tranche.Op} (hs : step c s (.pool op) = some s')
    (hdeposit : (∃ u x, op = .mintSenior u x ∨ op = .mintJunior u x) →
      s'.shares < i128Limit ∧ s'.supply < i128Limit) :
    Tranche.tryStep c.pool (s.view c) op = some (s'.view c) := by
  have ready := pool_is_ready hc h hr hf
  have hstep := step_is_a_pool_step hc (from_launch hc h hr).1 hs
  by_cases hop : ∃ u x, op = .mintSenior u x ∨ op = .mintJunior u x
  · exact Tranche.only_a_large_deposit_overflows h.pool.inv.1 ready hstep (hdeposit hop).1
      (hdeposit hop).2
  · rw [Tranche.only_deposits_can_overflow h.pool.inv.1 ready fun u x =>
      ⟨fun e => hop ⟨u, x, .inl e⟩, fun e => hop ⟨u, x, .inr e⟩⟩]
    exact hstep

/-- **weUSD that the pool pays out can always be turned into eUSD.** Whoever holds weUSD, however
they got it, can unwrap any part of it, whatever the pool, the oracle or the admin do. Only the
weUSD contract itself cannot, should somebody send weUSD there. From eUSD,
`redemption_is_always_open` leads on to the basket. -/
theorem weusd_can_always_be_unwrapped {s : State} (h : Inv c.eusd s.eusd.books) {u k : Nat}
    (hu : u < c.pool.users) (hc : c.Valid) (hw : u ≠ c.eusd.wrapper) (hk : 0 < k)
    (hle : k ≤ (s.view c).wallet u) :
    ∃ s', step c s (.eusd (.trade (.unwrap u k))) = some s' ∧
      s'.eusd.books.shares u = s.eusd.books.shares u + k := by
  have hne : u ≠ c.vault := Nat.ne_of_lt hu
  have hle : k ≤ s.eusd.books.weusd u := by simpa only [State.view, hne, ite_false] using hle
  have hu' : u < c.eusd.users := by have := hc.accounts; omega
  have hback : k ≤ s.eusd.books.shares c.eusd.wrapper := by
    have := le_sumTo s.eusd.books.weusd hu'
    have := h.weusd_sum
    have := h.wrapped
    omega
  have hact : (Act.trade (.unwrap u k)).actor ≠ some c.vault := fun e =>
    hne (Option.some.inj e)
  have hg : 0 < k ∧ k ≤ s.eusd.books.weusd u ∧ k ≤ s.eusd.books.shares c.eusd.wrapper ∧
      u < c.eusd.users ∧ u ≠ c.eusd.wrapper := ⟨hk, hle, hback, hu', hw⟩
  refine ⟨{ s with eusd := { s.eusd with books := { s.eusd.books with
    shares := Elastic.moveOf s.eusd.books.shares c.eusd.wrapper u k
    weusd := upd s.eusd.books.weusd u (s.eusd.books.weusd u - k)
    supply := s.eusd.books.supply - k } } }, ?_, moveOf_to hw⟩
  simp only [step, ite_eq_right hact, Vault.act, Vault.trade, Elastic.step, ite_eq_left hg,
    Option.bind_some, Option.map_some]

end Elastic.System

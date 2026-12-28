import Elastic.Safety
/-!
# What a displayed dollar is worth

eUSD balances are `floor(shares * NAV / total)`. These theorems tie that number to
the collateral behind it, with every rounding error written out. One *stroop* is
`10^-7` USD.
-/
namespace Elastic

/-- The cached NAV matches live quantities at accepted prices. True after every mint and
applied sync, and after every redemption that leaves a NAV that fits in an `i128`. A donation or
clawback breaks it until the next one. -/
def Fresh (c : Config) (s : State) : Prop := s.nav = navOf c s.pool s.price

theorem step_fresh {c : Config} {s s' : State} {op : Op} (h : Inv c s) (hf : Fresh c s)
    (hop : (∀ u i d, op ≠ .donate u i d) ∧ ∀ i d, op ≠ .clawback i d)
    (hs : step c s op = some s') (hfit : navOf c s'.pool s'.price < i128Limit) : Fresh c s' := by
  cases op with
  | mint _ _ =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; rfl
  | redeem _ _ _ _ =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ite_eq_left hfit
  | reprice p =>
    simp only [step, Option.some.injEq] at hs
    subst hs; rfl
  | claim u i to =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨⟨_, _, hu, _, hi⟩, rfl⟩ := hs
    unfold Fresh at *
    rw [show ∀ x : State, navOf c x.pool s.price = navOf c x.pool s.price from fun _ => rfl]
    refine hf.trans (sumTo_congr fun j _ => ?_)
    have := h.claim_le hu hi
    have e : s.pool j = (upd s.custody i (s.custody i - s.claims u i)) j
        - (upd s.reserved i (s.reserved i - s.claims u i)) j := by
      by_cases hji : j = i
      · subst hji; simp only [State.pool, upd_same]; omega
      · simp only [State.pool, upd_other hji]
    show mulDivFloor (s.pool j) _ _ = mulDivFloor (_ - _) _ _
    rw [e]
  | donate u i d => exact absurd rfl (hop.1 u i d)
  | clawback i d => exact absurd rfl (hop.2 i d)
  | transfer _ _ _ | wrap _ _ | unwrap _ _ | weusdTransfer _ _ _ =>
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact hf

/-! ## Launch -/

/-- What holds from launch on, whatever happens: the books balance, the seed stays locked in,
and claims in an asset are fully backed unless its issuer has clawed it back. -/
theorem from_launch {c : Config} (hc : c.Valid) {s₀ s : State} {ops : List Op}
    (h₀ : Initial c s₀) (hr : run c s₀ ops = some s) :
    Inv c s ∧ c.seed ≤ s.total ∧
    ∀ i, i < c.assets → (∀ op, op ∈ ops → op.spares i) → Solvent s i := by
  have hinv := run_inv hc h₀.inv hr
  refine ⟨hinv, hinv.seed_le, fun i _ hops => run_solvent hc h₀.inv ?_ hops hr⟩
  simp [Solvent, h₀.reserved]

/-- **One whole share starts at exactly one dollar**: `initialize` issues `10^6` raw shares
per stroop, so `10^13` raw shares display as `10^7` stroops. -/
theorem launch_price_is_one_dollar {s : State} (hnav : 0 < s.nav)
    (h : s.total = s.nav * 10 ^ 6) : s.shown (10 ^ 13) = 10 ^ 7 := by
  have hS : 0 < s.total := by omega
  refine Nat.le_antisymm ?_ ((le_floor_iff hS).2 (by omega))
  refine Nat.lt_succ_iff.1 ((Nat.div_lt_iff_lt_mul hS).2 (by omega))

/-! ## Supply -/

/-- **Balances never add up to more than NAV**, and fall short of it by less than one
stroop per account. The last term is the locked seed's share. -/
theorem balances_sum_to_nav {c : Config} (hc : c.Valid) {s : State} (h : Inv c s) :
    let owed := sumTo c.users (fun u => s.shown (s.shares u)) + s.shown c.seed
    owed ≤ s.nav ∧ s.nav < owed + c.users + 1 := by
  intro owed
  have hS := h.total_pos hc
  have hsum := h.shares_sum
  have e : sumTo c.users s.shares * s.nav + c.seed * s.nav = s.nav * s.total := by
    rw [← Nat.add_mul, ← hsum, Nat.mul_comm s.nav]; congr 1; omega
  constructor
  · refine Nat.le_of_mul_le_mul_right ?_ hS
    have h1 : sumTo c.users (fun u => s.shown (s.shares u)) * s.total
        ≤ sumTo c.users s.shares * s.nav := by
      rw [← sumTo_mul, ← sumTo_mul]
      exact sumTo_le fun u _ => floor_mul_le _ _ _
    have h2 : s.shown c.seed * s.total ≤ c.seed * s.nav := floor_mul_le _ _ _
    simp only [owed, Nat.add_mul]; omega
  · refine Nat.lt_of_mul_lt_mul_right (a := s.total) ?_
    have h1 : sumTo c.users s.shares * s.nav
        ≤ sumTo c.users (fun u => s.shown (s.shares u)) * s.total + c.users * s.total := by
      rw [← sumTo_mul, ← sumTo_mul, ← sumTo_const, ← sumTo_add]
      exact sumTo_le fun u _ => Nat.le_of_lt (lt_floor_mul hS)
    have h2 : c.seed * s.nav < s.shown c.seed * s.total + s.total := lt_floor_mul hS
    simp only [owed, Nat.add_mul, Nat.one_mul]; omega

/-- **Rebases are pro rata.** When NAV moves from `N` to `N'`, every balance scales by
`N' / N`, to within one stroop on either side. -/
theorem rebase_is_pro_rata {k N N' S : Nat} (hS : 0 < S) :
    mulDivFloor k N' S * N ≤ (mulDivFloor k N S + 1) * N' ∧
    mulDivFloor k N S * N' ≤ (mulDivFloor k N' S + 1) * N := by
  have key : ∀ A B : Nat, mulDivFloor k B S * A ≤ (mulDivFloor k A S + 1) * B := by
    intro A B
    refine Nat.le_of_mul_le_mul_right ?_ hS
    have h1 := floor_mul_le k B S
    have h2 := lt_floor_mul (a := k) (b := A) hS
    calc mulDivFloor k B S * A * S
        = mulDivFloor k B S * S * A := Nat.mul_right_comm _ _ _
      _ ≤ k * B * A := Nat.mul_le_mul_right _ h1
      _ = k * A * B := Nat.mul_right_comm _ _ _
      _ ≤ (mulDivFloor k A S * S + S) * B := Nat.mul_le_mul_right _ (Nat.le_of_lt h2)
      _ = (mulDivFloor k A S + 1) * B * S := by
        rw [Nat.mul_right_comm (mulDivFloor k A S + 1), Nat.succ_mul]
  exact ⟨key N N', key N' N⟩

/-! ## The peg -/

/-- **One displayed eUSD redeems for one dollar of collateral**, at accepted prices.
The payout's value differs from the displayed amount by at most one raw unit of each
asset plus one stroop per asset. -/
theorem redemption_pays_par {c : Config} (hc : c.Valid) {s : State} (h : Inv c s)
    (hf : Fresh c s) {k : Nat} (hk : k ≤ s.total) :
    let value := navOf c (s.outOf k) s.price
    value ≤ s.shown k + c.assets ∧ s.shown k ≤ value + unitDust c s.price + c.assets := by
  intro value
  have hS := h.total_pos hc
  have b1 : s.shown k * s.total ≤ k * s.nav := floor_mul_le _ _ _
  have b2 : k * s.nav < s.shown k * s.total + s.total := lt_floor_mul hS
  constructor
  · -- each leg: value_i * S ≤ nav_i * k + k
    have leg : value * s.total ≤ s.nav * k + c.assets * k := by
      simp only [value, navOf]
      rw [hf, navOf, ← sumTo_mul, ← sumTo_mul, ← sumTo_const, ← sumTo_add]
      refine sumTo_le fun i _ => ?_
      have hD := hc.scale_pos i
      refine Nat.le_of_mul_le_mul_right ?_ hD
      have h1 := floor_mul_le (s.outOf k i) (s.price i) (c.scale i)
      have h2 : s.outOf k i * s.total ≤ s.pool i * k := floor_mul_le _ _ _
      have h3 := lt_floor_mul (a := s.pool i) (b := s.price i) hD
      calc mulDivFloor (s.outOf k i) (s.price i) (c.scale i) * s.total * c.scale i
          = mulDivFloor (s.outOf k i) (s.price i) (c.scale i) * c.scale i * s.total :=
            Nat.mul_right_comm _ _ _
        _ ≤ s.outOf k i * s.price i * s.total := Nat.mul_le_mul_right _ h1
        _ = s.outOf k i * s.total * s.price i := Nat.mul_right_comm _ _ _
        _ ≤ s.pool i * k * s.price i := Nat.mul_le_mul_right _ h2
        _ = s.pool i * s.price i * k := Nat.mul_right_comm _ _ _
        _ ≤ (mulDivFloor (s.pool i) (s.price i) (c.scale i) * c.scale i + c.scale i) * k :=
            Nat.mul_le_mul_right _ (Nat.le_of_lt h3)
        _ = (mulDivFloor (s.pool i) (s.price i) (c.scale i) * k + k) * c.scale i := by
            rw [← Nat.succ_mul, Nat.mul_right_comm, Nat.succ_mul]
    have h4 : c.assets * k ≤ c.assets * s.total := Nat.mul_le_mul_left _ hk
    have : value * s.total < (s.shown k + c.assets + 1) * s.total := by
      rw [Nat.mul_comm s.nav] at leg
      simp only [Nat.add_mul, Nat.one_mul]; omega
    exact Nat.lt_succ_iff.1 (Nat.lt_of_mul_lt_mul_right this)
  · -- each leg: nav_i * k ≤ (value_i + unit_i + 1) * S
    have leg : s.nav * k ≤ (value + unitDust c s.price + c.assets) * s.total := by
      simp only [value, unitDust, navOf]
      rw [hf, navOf, ← sumTo_add, sumTo_succ_each, ← sumTo_mul, ← sumTo_mul]
      refine sumTo_le fun i _ => ?_
      have hD := hc.scale_pos i
      refine Nat.le_of_mul_le_mul_right ?_ hD
      have h1 := floor_mul_le (s.pool i) (s.price i) (c.scale i)
      have h2 : s.pool i * k < s.outOf k i * s.total + s.total := lt_floor_mul hS
      have h3 := lt_floor_mul (a := s.outOf k i) (b := s.price i) hD
      have h4 := le_ceil_mul (a := 1) (b := s.price i) hD
      calc mulDivFloor (s.pool i) (s.price i) (c.scale i) * k * c.scale i
          = mulDivFloor (s.pool i) (s.price i) (c.scale i) * c.scale i * k :=
            Nat.mul_right_comm _ _ _
        _ ≤ s.pool i * s.price i * k := Nat.mul_le_mul_right _ h1
        _ = s.pool i * k * s.price i := Nat.mul_right_comm _ _ _
        _ ≤ (s.outOf k i * s.total + s.total) * s.price i :=
            Nat.mul_le_mul_right _ (Nat.le_of_lt h2)
        _ = (s.outOf k i * s.price i + 1 * s.price i) * s.total := by
            rw [← Nat.succ_mul, ← Nat.add_mul, Nat.mul_right_comm]
        _ ≤ (mulDivFloor (s.outOf k i) (s.price i) (c.scale i) * c.scale i + c.scale i
              + mulDivCeil 1 (s.price i) (c.scale i) * c.scale i) * s.total :=
            Nat.mul_le_mul_right _ (Nat.add_le_add (Nat.le_of_lt h3) h4)
        _ = (mulDivFloor (s.outOf k i) (s.price i) (c.scale i)
              + mulDivCeil 1 (s.price i) (c.scale i) + 1) * s.total * c.scale i := by
            rw [Nat.mul_right_comm]; congr 1; simp only [Nat.add_mul, Nat.one_mul]; omega
    refine Nat.le_of_mul_le_mul_right ?_ hS
    rw [Nat.mul_comm k] at b1
    exact Nat.le_trans b1 leg

/-- **Minting costs at least par.** The collateral paid in is worth at least the eUSD
displayed for the new shares, less one stroop per asset. -/
theorem mint_costs_par {c : Config} (hc : c.Valid) {s : State} (h : Inv c s)
    (hf : Fresh c s) (k : Nat) :
    s.shown k ≤ navOf c (s.costOf k) s.price + c.assets := by
  have hS := h.total_pos hc
  have b1 : s.shown k * s.total ≤ k * s.nav := floor_mul_le _ _ _
  have leg : s.nav * k ≤ (navOf c (s.costOf k) s.price + c.assets) * s.total := by
    simp only [navOf]
    rw [hf, navOf, sumTo_succ_each, ← sumTo_mul, ← sumTo_mul]
    refine sumTo_le fun i _ => ?_
    have hD := hc.scale_pos i
    refine Nat.le_of_mul_le_mul_right ?_ hD
    have h1 := floor_mul_le (s.pool i) (s.price i) (c.scale i)
    have h2 : s.pool i * k ≤ s.costOf k i * s.total := le_ceil_mul hS
    have h3 := lt_floor_mul (a := s.costOf k i) (b := s.price i) hD
    calc mulDivFloor (s.pool i) (s.price i) (c.scale i) * k * c.scale i
        = mulDivFloor (s.pool i) (s.price i) (c.scale i) * c.scale i * k :=
          Nat.mul_right_comm _ _ _
      _ ≤ s.pool i * s.price i * k := Nat.mul_le_mul_right _ h1
      _ = s.pool i * k * s.price i := Nat.mul_right_comm _ _ _
      _ ≤ s.costOf k i * s.total * s.price i := Nat.mul_le_mul_right _ h2
      _ = s.costOf k i * s.price i * s.total := Nat.mul_right_comm _ _ _
      _ ≤ (mulDivFloor (s.costOf k i) (s.price i) (c.scale i) * c.scale i + c.scale i)
            * s.total := Nat.mul_le_mul_right _ (Nat.le_of_lt h3)
      _ = (mulDivFloor (s.costOf k i) (s.price i) (c.scale i) + 1) * s.total * c.scale i := by
          rw [← Nat.succ_mul, Nat.mul_right_comm]
  refine Nat.le_of_mul_le_mul_right ?_ hS
  rw [Nat.mul_comm k] at b1
  exact Nat.le_trans b1 leg

/-- **Other people's trades cost a holder at most one stroop per asset**, in total, however
many there are. (Exactly zero is false: see `Limits.others_mint_can_cost_a_stroop`.) -/
theorem display_holds_steady {c : Config} (hc : c.Valid) {s s' : State} {ops : List Op}
    (h : Inv c s) (hf : Fresh c s) (hf' : Fresh c s') (hprice : s'.price = s.price)
    (hops : ∀ op, op ∈ ops → ∀ i d, op ≠ .clawback i d)
    (hr : run c s ops = some s') {k : Nat} (hk : k ≤ s'.total) :
    s.shown k ≤ s'.shown k + c.assets := by
  have hS := h.total_pos hc
  have hS' := (run_inv hc h hr).total_pos hc
  have hnav : s.nav * s'.total ≤ (s'.nav + c.assets) * s.total := by
    rw [hf, hf', hprice, navOf, navOf, sumTo_succ_each, ← sumTo_mul, ← sumTo_mul]
    refine sumTo_le fun i hi => ?_
    have hD := hc.scale_pos i
    have hb := backing_never_falls hc hi h (fun op ho => by
      cases op <;> simp only [Op.spares]
      intro e; subst e; exact hops _ ho _ _ rfl) hr
    refine Nat.le_of_mul_le_mul_right ?_ hD
    have h1 := floor_mul_le (s.pool i) (s.price i) (c.scale i)
    have h3 := lt_floor_mul (a := s'.pool i) (b := s.price i) hD
    calc mulDivFloor (s.pool i) (s.price i) (c.scale i) * s'.total * c.scale i
        = mulDivFloor (s.pool i) (s.price i) (c.scale i) * c.scale i * s'.total :=
          Nat.mul_right_comm _ _ _
      _ ≤ s.pool i * s.price i * s'.total := Nat.mul_le_mul_right _ h1
      _ = s.pool i * s'.total * s.price i := Nat.mul_right_comm _ _ _
      _ ≤ s'.pool i * s.total * s.price i := Nat.mul_le_mul_right _ hb
      _ = s'.pool i * s.price i * s.total := Nat.mul_right_comm _ _ _
      _ ≤ (mulDivFloor (s'.pool i) (s.price i) (c.scale i) * c.scale i + c.scale i) * s.total :=
          Nat.mul_le_mul_right _ (Nat.le_of_lt h3)
      _ = (mulDivFloor (s'.pool i) (s.price i) (c.scale i) + 1) * s.total * c.scale i := by
          rw [← Nat.succ_mul, Nat.mul_right_comm]
  have b1 : s.shown k * s.total ≤ k * s.nav := floor_mul_le _ _ _
  have b2 : k * s'.nav < s'.shown k * s'.total + s'.total := lt_floor_mul hS'
  have key : s.shown k * s'.total ≤ k * s'.nav + k * c.assets := by
    refine Nat.le_of_mul_le_mul_right ?_ hS
    calc s.shown k * s'.total * s.total
        = s.shown k * s.total * s'.total := Nat.mul_right_comm _ _ _
      _ ≤ k * s.nav * s'.total := Nat.mul_le_mul_right _ b1
      _ = k * (s.nav * s'.total) := Nat.mul_assoc _ _ _
      _ ≤ k * ((s'.nav + c.assets) * s.total) := Nat.mul_le_mul_left _ hnav
      _ = (k * s'.nav + k * c.assets) * s.total := by rw [← Nat.mul_assoc, Nat.mul_add]
  have hka : k * c.assets ≤ s'.total * c.assets := Nat.mul_le_mul_right _ hk
  have : s.shown k * s'.total < (s'.shown k + c.assets + 1) * s'.total := by
    rw [Nat.mul_comm s'.total] at hka
    simp only [Nat.add_mul, Nat.one_mul]; omega
  exact Nat.lt_succ_iff.1 (Nat.lt_of_mul_lt_mul_right this)

/-! ## Paying in dollars -/

/-- **A payment never overdraws, never underpays, and is exact** as long as one raw share is
worth at most one stroop (`nav ≤ total`; at launch `total = 10^6 * nav`). -/
theorem payment_is_exact {s : State} {owned amount k : Nat} (hS : 0 < s.total)
    (hd : s.debit owned amount = some k) :
    0 < k ∧ k ≤ owned ∧ amount ≤ s.shown k ∧ (s.nav ≤ s.total → s.shown k = amount) := by
  unfold State.debit at hd
  split at hd
  · simp at hd
  · rename_i hz
    split at hd
    · simp at hd
    · rename_i hle
      have hN : 0 < s.nav := by omega
      have pos : ∀ x, amount ≤ s.shown x → 0 < x := fun x hx => by
        rcases Nat.eq_zero_or_pos x with rfl | h
        · simp [State.shown, mulDivFloor] at hx; omega
        · exact h
      split at hd
      · rename_i heq
        obtain rfl := Option.some.inj hd
        exact ⟨pos _ (by omega), Nat.le_refl _, by omega, fun _ => heq.symm⟩
      · obtain rfl := Option.some.inj hd
        have h1 := le_ceil_mul (a := amount) (b := s.total) hN
        have h2 := ceil_mul_lt (a := amount) (b := s.total) hN
        have hge : amount ≤ s.shown (mulDivCeil amount s.total s.nav) := (le_floor_iff hS).2 h1
        refine ⟨pos _ hge, (ceil_le_iff hN).2 ((le_floor_iff hS).1 (by
          show amount ≤ s.shown owned; omega)), hge, fun hns => ?_⟩
        have h3 : s.shown (mulDivCeil amount s.total s.nav) * s.total ≤ _ := floor_mul_le _ _ _
        have : s.shown (mulDivCeil amount s.total s.nav) * s.total < (amount + 1) * s.total := by
          rw [Nat.succ_mul]; omega
        have := Nat.lt_of_mul_lt_mul_right this
        omega

/-- **Sending the whole displayed balance leaves no dust.** -/
theorem full_payment_takes_every_share {s : State} {owned : Nat} (h : 0 < s.shown owned) :
    s.debit owned (s.shown owned) = some owned := by
  have hN : s.nav ≠ 0 := fun e => by simp [State.shown, mulDivFloor, e] at h
  simp [State.debit, hN, Nat.pos_iff_ne_zero.1 h]

/-- The recipient's balance rises by what the moved shares are worth, or one stroop more. -/
theorem recipient_is_credited {s : State} (hS : 0 < s.total) (had k : Nat) :
    s.shown had + s.shown k ≤ s.shown (had + k) ∧
    s.shown (had + k) ≤ s.shown had + s.shown k + 1 := by
  have a1 : s.shown had * s.total ≤ _ := floor_mul_le _ _ _
  have a2 : s.shown k * s.total ≤ _ := floor_mul_le _ _ _
  have a3 : had * s.nav < s.shown had * s.total + s.total := lt_floor_mul hS
  have a4 : k * s.nav < s.shown k * s.total + s.total := lt_floor_mul hS
  constructor
  · refine (le_floor_iff hS).2 ?_
    simp only [Nat.add_mul]; omega
  · have a5 : s.shown (had + k) * s.total ≤ _ := floor_mul_le _ _ _
    have : s.shown (had + k) * s.total < (s.shown had + s.shown k + 2) * s.total := by
      simp only [Nat.add_mul] at *; omega
    have := Nat.lt_of_mul_lt_mul_right this
    omega

/-! ## Redemption is always open -/

/-- **Redemption is always open.** Prices, a pause, a transfer that fails and an issuer sending
the vault any amount of its asset cannot block it. If the vault's numbers fit in an `i128`
beforehand, the call succeeds and every number it computes or stores fits too. The only
conditions are on the request: shares the user owns, worth at least one unit of something. -/
theorem redemption_is_always_open {c : Config} {s : State} (h : Inv c s)
    {u k to : Nat} (failed : Nat → Bool) (hk : 0 < k) (hown : k ≤ s.shares u)
    (hu : u < c.users) (hne : u ≠ c.wrapper) (hto : to < c.users)
    (hsome : ∃ i, i < c.assets ∧ s.outOf k i ≠ 0) (hnav : s.nav < i128Limit)
    (hfits : ∀ i, i < c.assets → s.custody i < i128Limit ∧ s.reserved i < i128Limit) :
    ∃ s', step c s (.redeem u k to failed) = some s' ∧ s'.nav < i128Limit ∧ s.shown k ≤ s.nav ∧
      ∀ i, i < c.assets → s.outOf k i ≤ s.pool i ∧ s'.custody i < i128Limit ∧
        s'.reserved i < i128Limit ∧ s'.claims to i < i128Limit := by
  have hkS : k ≤ s.total := by
    have := h.shares_sum; have := le_sumTo s.shares hu; omega
  refine ⟨_, ite_eq_left ⟨hk, hown, hu, hne, hto, hsome⟩, ?_, ?_, fun i hi => ?_⟩
  · simp only [State.revalueOr]; split
    · assumption
    · omega
  · unfold State.shown mulDivFloor; rw [Nat.mul_comm]; exact floor_le_self hkS
  · have hout : s.outOf k i ≤ s.pool i := floor_le_self hkS
    have hcl := h.claim_le hto hi
    have := hfits i hi
    refine ⟨hout, ?_⟩
    cases hf : failed i <;>
      simp only [State.revalueOr, State.pool, hf, and_true, and_false, ite_true, ite_false,
        Bool.false_eq_true] at * <;> omega

/-- **An overflow freezes displayed balances.** When a redemption leaves a NAV too large for an
`i128`, what any remaining shares display does not fall, and rises by at most a stroop. -/
theorem overflow_freezes_display {c : Config} (hc : c.Valid) {s s' : State} (h : Inv c s)
    {u k to : Nat} {failed : Nat → Bool} (hs : step c s (.redeem u k to failed) = some s')
    (hover : i128Limit ≤ navOf c s'.pool s'.price) {j : Nat} (hj : j ≤ s'.total) :
    s.shown j ≤ s'.shown j ∧ s'.shown j ≤ s.shown j + 1 := by
  have hS' := (step_inv hc h hs).total_pos hc
  have ⟨ht, hn⟩ : s'.total = s.total - k ∧ s'.nav = if navOf c s'.pool s'.price < i128Limit
      then navOf c s'.pool s'.price else s.nav - s.shown k := by
    simp only [step, Option.ite_none_right_eq_some, Option.some.injEq] at hs
    obtain ⟨_, rfl⟩ := hs; exact ⟨rfl, rfl⟩
  rw [ite_eq_right (Nat.not_lt.2 hover)] at hn
  rw [ht] at hS' hj
  rw [State.shown, State.shown, ht, hn]
  exact frozen_value (Nat.lt_of_sub_pos hS') hj

end Elastic

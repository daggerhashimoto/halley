import Elastic.Model
/-!
# Does the model match the contract?

Proofs are about the Lean model, so the model is checked against the real thing:
the unit tests of `math.rs`, the deployed vault's own numbers, and (in
`Elastic.Recorded`) recorded executions of the compiled Rust contracts.
-/
namespace Elastic

/-! ## `contracts/elastic-vault/src/test/math.rs` -/

example : mulDivFloor 7 3 2 = 10 ∧ mulDivCeil 7 3 2 = 11 := by decide
example : mulDivFloor 7 4 2 = 14 ∧ mulDivCeil 7 4 2 = 14 ∧ mulDivCeil 0 4 2 = 0 := by decide
example : checkedFloor (2 ^ 127 - 1) (2 ^ 127 - 1) (2 ^ 127 - 2) = none := by decide
example : mulDivFloor (100000000000 * 10 ^ 18) 2000000000 (10 ^ 18) = 200000000000000000000 := by
  decide
example : ¬ Deviates 2000000000 2200000000 1000 ∧ Deviates 2000000000 2200000001 1000 ∧
    ¬ Deviates 2000000000 1800000000 1000 ∧ Deviates 2000000000 1799999999 1000 ∧
    ¬ Deviates 0 0 1500 := by decide

/-! ## A vault deployed on Testnet, with five tokens -/

def deployedPool : List Nat := [500000000, 374000000, 5540000000, 2000000, 2500000]
def deployedPrice : List Nat := [9999537, 10677623, 542187, 2000000000, 1600000000]
def deployed : Config :=
  { assets := 5, users := 1, wrapper := 0, scale := fun _ => 10 ^ 7, seed := 1999691548000000 }

/-- Each asset's published `value_usd`, the published NAV, and the locked seed. -/
example : List.zipWith (mulDivFloor · · (10 ^ 7)) deployedPool deployedPrice
    = [499976850, 399343100, 300371598, 400000000, 400000000] := by decide
example : navOf deployed (deployedPool.getD · 0) (deployedPrice.getD · 0) = 1999691548 := by decide
example : 1999691548 * 1000000 = deployed.seed := by decide

/-- For the deployed basket, `redemption_pays_par` allows an error of $0.0000369. -/
example : unitDust deployed (deployedPrice.getD · 0) + deployed.assets = 369 := by decide

/-! ## The theorems are not vacuous

A launch state satisfying every hypothesis, and a run from it that succeeds. -/

def demo : Config :=
  { assets := 1, users := 3, wrapper := 2, scale := fun _ => 1, seed := 1000 }
def demoStart : State :=
  { custody := fun _ => 500, reserved := fun _ => 0, price := fun _ => 2, total := 1000,
    nav := 1000, shares := fun _ => 0, claims := fun _ _ => 0, weusd := fun _ => 0,
    supply := 0, wallet := fun _ _ => 1000 }

example : demo.Valid := ⟨by decide, fun _ => Nat.one_pos, by decide⟩
example : Initial demo demoStart := ⟨rfl, rfl, rfl, rfl, rfl, rfl, rfl⟩
example : (run demo demoStart
    [.mint 0 100, .wrap 0 40, .donate 1 0 7, .reprice fun _ => 3, .weusdTransfer 0 1 10,
     .unwrap 1 10, .redeem 0 60 0 fun _ => true, .claim 0 0 1]).isSome = true := by decide

/-! ## Replaying recorded contract executions -/

/-- Everything observable through the contracts' views, plus token balances. Tables are
flattened user by user. -/
structure Obs where
  custody : List Nat
  reserved : List Nat
  price : List Nat
  total : Nat
  nav : Nat
  shares : List Nat
  shown : List Nat
  weusd : List Nat
  supply : Nat
  claims : List Nat
  wallet : List Nat
deriving DecidableEq

/-- A contract call as recorded, nominal amounts included. -/
inductive Call where
  | mint (user k : Nat)
  | redeem (user k to : Nat) (failed : List Bool)
  | redeemAmount (user amount to : Nat) (failed : List Bool)
  | transfer (user to k : Nat)
  | transferAmount (user to amount : Nat)
  | wrap (user k : Nat)
  | unwrap (user k : Nat)
  | wtransfer (user to k : Nat)
  | claim (user asset to : Nat)
  | reprice (price : List Nat)
  | donate (user asset d : Nat)
  | clawback (asset d : Nat)

def Call.toOp (s : State) : Call → Option Op
  | .mint u k => some (.mint u k)
  | .redeem u k to f => some (.redeem u k to (f.getD · false))
  | .redeemAmount u a to f => (s.debit (s.shares u) a).map (.redeem u · to (f.getD · false))
  | .transfer u to k => some (.transfer u to k)
  | .transferAmount u to a => (s.debit (s.shares u) a).map (.transfer u to ·)
  | .wrap u k => some (.wrap u k)
  | .unwrap u k => some (.unwrap u k)
  | .wtransfer u to k => some (.weusdTransfer u to k)
  | .claim u i to => some (.claim u i to)
  | .reprice p => some (.reprice (p.getD · 0))
  | .donate u i d => some (.donate u i d)
  | .clawback i d => some (.clawback i d)

/-- One recorded run. -/
structure Recording where
  decimals : List Nat
  start : Obs
  calls : List (Call × Obs)

/-- Three users and the wrapper, five assets, as in the recorder. -/
def Recording.config (r : Recording) : Config :=
  { assets := 5, users := 4, wrapper := 3, scale := fun i => 10 ^ r.decimals.getD i 0,
    seed := r.start.total }

def Obs.state (o : Obs) : State where
  custody := (o.custody.getD · 0)
  reserved := (o.reserved.getD · 0)
  price := (o.price.getD · 0)
  total := o.total
  nav := o.nav
  shares := (o.shares.getD · 0)
  claims u i := o.claims.getD (5 * u + i) 0
  weusd := (o.weusd.getD · 0)
  supply := o.supply
  wallet u i := o.wallet.getD (5 * u + i) 0

def State.observe (s : State) : Obs :=
  let table f := (List.range 3).flatMap fun u => (List.range 5).map (f u)
  { custody := (List.range 5).map s.custody
    reserved := (List.range 5).map s.reserved
    price := (List.range 5).map s.price
    total := s.total
    nav := s.nav
    shares := (List.range 4).map s.shares
    shown := (List.range 4).map fun u => s.shown (s.shares u)
    weusd := (List.range 3).map s.weusd
    supply := s.supply
    claims := table s.claims
    wallet := table s.wallet }

/-- From each recorded state, the model's `step` gives exactly the next recorded state. -/
def agrees (c : Config) : Obs → List (Call × Obs) → Bool
  | _, [] => true
  | o, (call, next) :: rest =>
    let s := o.state
    match (call.toOp s).bind (step c s) with
    | some s' => s'.observe == next && agrees c next rest
    | none => false

def Recording.matches (r : Recording) : Bool := agrees r.config r.start r.calls

/-! ## Replaying the circuit breaker -/

structure ValuationObs where
  price : List Nat
  time : List Nat
  nav : Nat
  /-- Prices, observation times, and when it tripped. -/
  pending : Option (List Nat × List Nat × Nat)
deriving DecidableEq

structure BreakerRecording where
  deviation : List Nat
  low : List Nat
  high : List Nat
  pool : List Nat
  start : ValuationObs
  /-- Time, usable readings (price and observation time), outcome, valuation afterwards. -/
  syncs : List (Nat × List (Option (Nat × Nat)) × Outcome × ValuationObs)

def ValuationObs.state (o : ValuationObs) : Valuation where
  accepted := ⟨(o.price.getD · 0), (o.time.getD · 0)⟩
  nav := o.nav
  pending := o.pending.map fun (p, t, at_) => ⟨⟨(p.getD · 0), (t.getD · 0)⟩, at_⟩

def Valuation.observe (v : Valuation) : ValuationObs :=
  let five f := (List.range 5).map f
  { price := five v.accepted.price
    time := five v.accepted.time
    nav := v.nav
    pending := v.pending.map fun p => (five p.snapshot.price, five p.snapshot.time, p.trippedAt) }

def BreakerRecording.matches (r : BreakerRecording) : Bool :=
  let c : Config :=
    { assets := 5, users := 1, wrapper := 0, scale := fun _ => 10 ^ 7, seed := 1 }
  let l : Limits := ⟨(r.deviation.getD · 0), (r.low.getD · 0), (r.high.getD · 0)⟩
  let rec go : ValuationObs → List (Nat × List (Option (Nat × Nat)) × Outcome × ValuationObs) → Bool
    | _, [] => true
    | o, (now, reading, outcome, next) :: rest =>
      let got := sync c l (r.pool.getD · 0) now o.state (reading.getD · none)
      decide (got.1 = outcome) && got.2.observe == next && go next rest
  go r.start r.syncs

end Elastic

import Elastic.Tranche.Checked
/-!
# Does the pool model match the contracts?

`Elastic.Tranche.Recorded` holds recorded executions of the Rust contracts, refused calls
included. Each is replayed here against `Elastic/Tranche/Model.lean` and, for overflow, against
`Elastic/Tranche/Checked.lean`.
-/
namespace Elastic.Tranche

/-! ## `contracts/tranche-vault/src/test/{math,epoch}.rs` -/

/-- `scaling_by_bps_is_exact_at_any_size` -/
example : let sizes := [1, 7, 9999, 10001, 10 ^ 19 + 3, (2 ^ 127 - 1) / 3, 2 ^ 127 - 1]
    ∀ a ∈ sizes, ∀ b ∈ sizes, ∀ d ∈ sizes,
      mulBpsDivFloor a b 6500 d = a * b * 6500 / (d * 10000) := by decide +kernel
/-- `a_rally_rebases_senior_up_without_touching_holders`: $110 of sUSD, one weUSD from $1.00 to
$1.04. -/
example : mulBpsDivFloor 1100000000 (10400000 - 10000000) 6500 10000000 = 28600000 := by decide

/-! ## What is recorded -/

/-- What the contracts' views show of the model's state, user by user. The last four are the
vault's own figures: `total_nav_usd`, `total_supply`, `junior_nav_usd`, `current_weusd_rate`. -/
structure Obs where
  weusd : Nat
  eusdNav : Nat
  eusdShares : Nat
  live : Bool
  nav : Nat
  shares : Nat
  mark : Nat
  susd : List Nat
  shown : List Nat
  supply : Nat
  xbasket : List Nat
  wallet : List Nat
  total : Nat
  worth : Nat
  junior : Nat
  rate : Nat
deriving DecidableEq

/-- A contract call as recorded, nominal amounts included. Account 3 is the vault. -/
inductive Call where
  | op (o : Op)
  | redeemAmount (user amount to : Nat)
  | redeemAll (user to : Nat)
  | transfer (user to amount : Nat)
  | transferFrom (spender user to amount : Nat)
  | transferAll (user to : Nat)

/-- The contracts' errors, by name. weUSD and xBASKET report `InsufficientBalance` too, also when
it is the vault that calls them. -/
inductive Refusal where
  | invalidAmount | invalidRecipient | insufficientBalance | insufficientShares
  | underlyingValuationNotLive | collateralRatioTooLow | seniorInsolvent | juniorInsolvent
  | zeroOutput | zeroNav | seniorYieldOwed
  /-- Only `tryStep` knows this one. -/
  | mathOverflow
deriving DecidableEq

inductive Reply where
  | done
  | returned (amount : Nat)
  | epoch (outcome : Outcome)
  | refused (why : Refusal)
deriving DecidableEq

/-! ## The model's side -/

def Obs.state (o : Obs) : State where
  weusd := o.weusd
  eusdNav := o.eusdNav
  eusdShares := o.eusdShares
  live := o.live
  nav := o.nav
  shares := o.shares
  mark := o.mark
  susd := (o.susd.getD · 0)
  supply := o.supply
  xbasket := (o.xbasket.getD · 0)
  wallet := (o.wallet.getD · 0)

def State.observe (s : State) : Obs :=
  let users f := (List.range 3).map f
  { weusd := s.weusd
    eusdNav := s.eusdNav
    eusdShares := s.eusdShares
    live := s.live
    nav := s.nav
    shares := s.shares
    mark := s.mark
    susd := users s.susd
    shown := users fun u => s.shown (s.susd u)
    supply := s.supply
    xbasket := users s.xbasket
    wallet := users s.wallet
    total := s.total
    worth := s.worth
    junior := s.juniorNav
    rate := s.rate }

def Call.toOp (s : State) : Call → Option Op
  | .op o => some o
  | .redeemAmount u a to => s.redeemAmountOp u a to
  | .redeemAll u to => some (.redeemSenior u (s.susd u) to)
  | .transfer u to a | .transferFrom _ u to a => s.transferAmountOp u to a
  | .transferAll u to => some (.transferSenior u to (s.susd u))

def Call.tryOp (s : State) : Call → Option Op
  | .op o => some o
  | .redeemAmount u a to => s.tryRedeemAmountOp u a to
  | .redeemAll u to => some (.redeemSenior u (s.susd u) to)
  | .transfer u to a | .transferFrom _ u to a => s.tryTransferAmountOp u to a
  | .transferAll u to => some (.transferSenior u to (s.susd u))

/-- What a successful call returns, read off the states around it. -/
def Call.returns (s s' : State) : Call → Reply
  | .op (.mintSenior _ _) => .returned (s'.shares - s.shares)
  | .op (.mintJunior _ _) => .returned (s'.supply - s.supply)
  | .op (.redeemSenior _ _ _) | .op (.redeemJunior _ _ _) | .redeemAmount _ _ _
  | .redeemAll _ _ => .returned (s.weusd - s'.weusd)
  | .op .syncEpoch => .epoch s.epoch.1
  | .transferAll u _ => .returned (s.susd u)
  | _ => .done

/-! ## Why a call is refused -/

/-- The model's guards for each operation, in the order the contracts check them, each with
the error it stands for. Account 3 is the vault, so `to < c.users` is `require_not_vault`. -/
def Op.guards (c : Config) (s₀ : State) : Op → List (Refusal × Bool)
  | .mintSenior u x =>
    let s := s₀.settle 0
    let usd := s.usd x
    [(.underlyingValuationNotLive, s₀.live),
     (.invalidAmount, 0 < x),
     (.seniorInsolvent, s.nav ≠ 0 ∧ s.nav ≤ s.total),
     (.zeroOutput, usd ≠ 0),
     (.seniorYieldOwed, s.owed = 0),
     (.collateralRatioTooLow, (s.nav + usd) * minCrBps ≤ (s.total + usd) * bpsDenominator),
     (.zeroOutput, mulDivFloor usd s.shares s.nav ≠ 0),
     (.insufficientBalance, x ≤ s.wallet u)]
  | .redeemSenior u k to =>
    let s := s₀.settleIfLive
    [(.invalidAmount, 0 < k),
     (.invalidRecipient, to < c.users),
     (.insufficientShares, k ≤ s.susd u ∧ k ≤ s.shares),
     (.zeroNav, s.worth ≠ 0),
     (.zeroOutput, s.exitPays k ≠ 0)]
  | .mintJunior u x =>
    let s := s₀.settle x
    [(.underlyingValuationNotLive, s₀.live),
     (.invalidAmount, 0 < x),
     (.juniorInsolvent, s.juniorNav ≠ 0),
     (.zeroOutput, s.usd x ≠ 0 ∧ mulDivFloor (s.usd x) s.supply s.juniorNav ≠ 0),
     (.insufficientBalance, x ≤ s.wallet u)]
  | .redeemJunior u k to =>
    let s := s₀.settle 0
    let claim := s.nav + s.owed
    let out := s.weusdFor (mulDivFloor (s.total - claim) k s.supply)
    [(.invalidRecipient, to < c.users),
     (.underlyingValuationNotLive, s₀.live),
     (.invalidAmount, 0 < k),
     (.juniorInsolvent, claim < s.total),
     (.insufficientShares, k ≤ s.supply),
     (.zeroOutput, out ≠ 0),
     (.collateralRatioTooLow, claim * minCrBps ≤ s.usd (s.weusd - out) * bpsDenominator),
     (.insufficientBalance, k ≤ s.xbasket u)]
  | .syncEpoch => [(.underlyingValuationNotLive, s₀.live)]
  | .transferSenior u to k =>
    [(.invalidAmount, 0 < k), (.invalidRecipient, to < c.users),
     (.insufficientShares, k ≤ s₀.susd u)]
  | .transferJunior u to k =>
    [(.invalidRecipient, to < c.users), (.insufficientBalance, k ≤ s₀.xbasket u)]
  | .send u _ x | .donate u x | .unwrap u x => [(.insufficientBalance, x ≤ s₀.wallet u)]
  | .wrap _ _ | .reprice _ _ _ => []

/-- `Pool::shares_to_debit`. -/
def State.debitGuards (s : State) (owned amount : Nat) : List (Refusal × Bool) :=
  [(.invalidAmount, 0 < amount), (.zeroNav, s.worth ≠ 0),
   (.insufficientBalance, amount ≤ s.shown owned)]

/-- The errors of the guards that fail. -/
def Call.refusals (c : Config) (s : State) (call : Call) : List Refusal :=
  let nominal := match call with
    | .redeemAmount u a _ => s.settleIfLive.debitGuards (s.susd u) a
    | .transfer u _ a | .transferFrom _ u _ a => s.debitGuards (s.susd u) a
    | _ => []
  let guards := nominal ++ ((call.toOp s).map (·.guards c s)).getD []
  (guards.filter (!·.2)).map (·.1)

/-! ## The launch -/

/-- What `initialize` was given and what it left behind. `before` is weUSD the vault already
held. The locked amounts are `locked_seed_shares()` and the vault's own xBASKET. -/
structure Launch where
  before : Nat
  senior : Nat
  junior : Nat
  lockedSenior : Nat
  lockedJunior : Nat
  start : Obs

def Launch.config (l : Launch) : Config :=
  { users := 3, lockedSenior := l.lockedSenior, lockedJunior := l.lockedJunior }

/-- Every field of `Initial`, and that the views of the first state agree with the model. -/
def Launch.matches (l : Launch) : Bool :=
  let s := l.start.state
  s.observe == l.start &&
  decide (0 < l.senior ∧ 0 < l.junior ∧ s.weusd = l.before + (l.senior + l.junior) ∧
    s.nav = mulDivFloor s.total l.senior (l.senior + l.junior)) &&
  decide (0 < s.eusdShares) && s.live && decide (minSeedUsd ≤ s.nav) &&
  decide (s.nav * minCrBps ≤ s.total * bpsDenominator) &&
  decide (s.mark = s.rate) && decide (s.rate ≠ 0) &&
  decide (s.shares = s.nav * sharesPerStroop) &&
  decide (s.supply = (s.total - s.nav) * sharesPerStroop) &&
  decide (l.lockedSenior = s.shares) && decide (l.lockedJunior = s.supply) &&
  l.start.susd == [0, 0, 0] && l.start.xbasket == [0, 0, 0]

/-- So a launch that matches is `Initial`, where every theorem about runs starts. -/
example (l : Launch) (h : l.matches = true) : Initial l.config l.start.state := by
  simp only [Launch.matches, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq] at h
  obtain ⟨⟨⟨⟨⟨⟨⟨⟨⟨⟨⟨⟨⟨_, seeded⟩, priced⟩, live⟩, size⟩, covered⟩, mark⟩, pos⟩, shares⟩, supply⟩,
    senior⟩, junior⟩, susd⟩, xbasket⟩ := h
  have zero (u : Nat) : [0, 0, 0].getD u 0 = 0 := by
    match u with
    | 0 | 1 | 2 | _ + 3 => rfl
  exact ⟨⟨l.before, l.senior, l.junior, seeded⟩, priced, live, size, covered, mark, pos, shares,
    supply, senior, junior, funext fun u => by simp only [Obs.state, susd, zero],
    funext fun u => by simp only [Obs.state, xbasket, zero]⟩

/-! ## Replaying a run -/

/-- One recorded run, from `initialize` on. -/
structure Recording where
  launch : Launch
  calls : List (Call × Reply × Obs)

/-- From each recorded state, the model accepts exactly the calls the contracts accept, and gives
the recorded reply and the next recorded state. It refuses the others for the same reason: the
contracts' error is that of the first guard that fails. With checked arithmetic it also refuses the
calls that overflow in the contracts, which it accepts without, and it does the same otherwise. -/
def agrees (c : Config) : Obs → List (Call × Reply × Obs) → Bool
  | _, [] => true
  | o, (call, reply, next) :: rest =>
    let s := o.state
    let same := match reply, (call.toOp s).bind (step c s) with
      | .refused .mathOverflow, unchecked => next == o && unchecked.isSome
      | .refused why, none => next == o && (call.refusals c s).head? == some why
      | .refused _, some _ | _, none => false
      | _, some s' =>
        s'.observe == next && call.returns s s' == reply && (call.refusals c s).isEmpty
    let checked := match reply, (call.tryOp s).bind (tryStep c s) with
      | .refused _, none => true
      | .refused _, some _ | _, none => false
      | _, some s' => s'.observe == next
    same && checked && agrees c next rest

def Recording.matches (r : Recording) : Bool :=
  r.launch.matches && agrees r.launch.config r.launch.start r.calls

end Elastic.Tranche

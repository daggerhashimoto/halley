import Elastic.Tranche.Model
/-!
# The pool with the contracts' checked arithmetic

`Elastic.Tranche.Model` works with numbers of any size. This file writes the same calls out once
more with every step where the contracts can fail with `MathOverflow`: each narrowing to `i128`,
each `U256` product, each checked sum. It is to be compared with
`contracts/tranche-vault/src/{lib,math}.rs`. `Elastic.Tranche.Overflow` proves that it does what the
model does.

Amounts are never negative, so `i128`s are `Nat`s below `i128Limit`. A difference that can be
negative in the contract is cut off at zero here, as in the model; it always fits. weUSD's
`convert_to_assets` is eUSD's `assets_from_shares`, which checks its arithmetic too.
-/
namespace Elastic.Tranche

/-- An `i128`, or `MathOverflow`. -/
def fit (n : Nat) : Option Nat := if n < i128Limit then some n else none
/-- A `U256`, or `MathOverflow`. -/
def fit256 (n : Nat) : Option Nat := if n < u256Limit then some n else none
/-- Any other check: the call fails unless `p`. -/
def require (p : Prop) [Decidable p] : Option Unit := if p then some () else none

/-! ## `math.rs` -/

/-- `math::mul_div_floor`. -/
def tryMulDivFloor (a b d : Nat) : Option Nat := do
  let product ← fit256 (a * b)
  if d = 0 then none else fit (product / d)

/-- `math::mul_div_ceil`. -/
def tryMulDivCeil (a b d : Nat) : Option Nat := do
  if d = 0 then none else
    let product ← fit256 (a * b)
    let raised ← fit256 (product + (d - 1))
    fit (raised / d)

/-- `math::mul_bps_div_floor`. -/
def tryMulBpsDivFloor (a b bps d : Nat) : Option Nat := do
  let product ← fit256 (a * b)
  if d = 0 then none else
    let remainder ← fit (product % d)
    let scaledRemainder ← tryMulDivFloor remainder bps d
    let quotient ← fit (product / d)
    let scaled ← fit256 (quotient * bps)
    let scaled ← fit256 (scaled + scaledRemainder)
    fit (scaled / bpsDenominator)

/-! ## `Pool` -/

/-- `Pool::usd_value`. -/
def State.tryUsd (s : State) (weusd : Nat) : Option Nat :=
  tryMulDivFloor weusd s.eusdNav s.eusdShares

/-- `Pool::load`, for `total_nav`. -/
def State.tryTotal (s : State) : Option Nat := s.tryUsd s.weusd

/-- `Pool::senior_yield`. -/
def State.tryYieldTo (s : State) (rate : Nat) : Option Nat :=
  if rate ≤ s.mark then some 0
  else tryMulBpsDivFloor s.nav (rate - s.mark) yieldShareBps s.mark

/-- `Pool::payable_senior_yield`. -/
def State.tryPayable (s : State) (rate backing : Nat) : Option (Nat × Nat) := do
  let owed ← s.tryYieldTo rate
  let ceiling ← tryMulDivFloor backing bpsDenominator minCrBps
  let room := ceiling - s.nav
  if owed = 0 ∨ room = 0 then some (0, s.mark)
  else if owed ≤ room then some (owed, rate)
  else
    let rise ← tryMulDivFloor (rate - s.mark) room owed
    let upTo ← fit (s.mark + rise)
    let paid ← s.tryYieldTo upTo
    if paid = 0 then some (0, s.mark) else some (paid, upTo)

/-- The value of a deposit that raises the collateral ratio, as `Pool::settle` works it out. -/
def State.tryDeposit (s : State) (weusd : Nat) : Option Nat :=
  if 0 < weusd then s.tryUsd weusd else some 0

/-- `Pool::settle`. `total` is what `Pool::load` found. -/
def State.trySettle (s : State) (total deposit : Nat) : Option State := do
  let usd ← s.tryDeposit deposit
  let backing ← fit (total + usd)
  let rate ← s.tryUsd weusdUnit
  let (paid, mark) ← s.tryPayable rate backing
  if paid = 0 then some s
  else
    let nav ← fit (s.nav + paid)
    some { s with nav := nav, mark := mark }

/-- `Pool::settled_if_live`. -/
def State.trySettleIfLive (s : State) (total : Nat) : Option State :=
  if s.live then s.trySettle total 0 else some s

/-- `require_min_cr`. -/
def tryMinCr (total nav : Nat) : Option Unit := do
  let value ← fit256 (total * bpsDenominator)
  let needed ← fit256 (nav * minCrBps)
  require (needed ≤ value)

/-! ## Calls -/

/-- `mint_senior`. The last division is for the `Mint` event. -/
def State.tryMintSenior (c : Config) (s₀ : State) (u x : Nat) : Option State := do
  let total ← s₀.tryTotal
  require (s₀.live = true)
  let s ← s₀.trySettle total 0
  require (0 < x)
  require (s.nav ≠ 0 ∧ s.nav ≤ total)
  let usd ← s.tryUsd x
  require (usd ≠ 0)
  let rate ← s.tryUsd weusdUnit
  let owed ← s.tryYieldTo rate
  require (owed = 0)
  let totalAfter ← fit (total + usd)
  let nav ← fit (s.nav + usd)
  tryMinCr totalAfter nav
  let out ← tryMulDivFloor usd s.shares s.nav
  require (out ≠ 0)
  let mine ← fit (s.susd u + out)
  require (u < c.users ∧ x ≤ s.wallet u)
  let weusd ← fit (s.weusd + x)
  let shares ← fit (s.shares + out)
  let _ ← tryMulDivFloor out nav shares
  some { s with
    weusd := weusd
    nav := nav
    shares := shares
    susd := upd s.susd u mine
    wallet := upd s.wallet u (s.wallet u - x) }

/-- `redeem_senior`. -/
def State.tryRedeemSenior (c : Config) (s₀ : State) (u k to : Nat) : Option State := do
  let total ← s₀.tryTotal
  let s ← s₀.trySettleIfLive total
  require (0 < k)
  require (u < c.users ∧ to < c.users ∧ k ≤ s.susd u ∧ k ≤ s.shares)
  require (min s.nav total ≠ 0)
  let usd ← tryMulDivFloor k (min s.nav total) s.shares
  let out ← tryMulDivFloor s.weusd usd total
  require (out ≠ 0)
  let reduction ← tryMulDivCeil s.nav k s.shares
  let received ← fit (s.wallet to + out)
  some { s with
    weusd := s.weusd - out
    nav := s.nav - reduction
    shares := s.shares - k
    susd := upd s.susd u (s.susd u - k)
    wallet := upd s.wallet to received }

/-- `mint_junior`, and `mint` of xBASKET. -/
def State.tryMintJunior (c : Config) (s₀ : State) (u x : Nat) : Option State := do
  let total ← s₀.tryTotal
  require (s₀.live = true)
  let s ← s₀.trySettle total x
  require (0 < x)
  require (total - s.nav ≠ 0)
  let usd ← s.tryUsd x
  require (usd ≠ 0)
  let out ← tryMulDivFloor usd s.supply (total - s.nav)
  require (out ≠ 0)
  require (u < c.users ∧ x ≤ s.wallet u)
  let weusd ← fit (s.weusd + x)
  let supply ← fit (s.supply + out)
  let mine ← fit (s.xbasket u + out)
  some { s with
    weusd := weusd
    supply := supply
    xbasket := upd s.xbasket u mine
    wallet := upd s.wallet u (s.wallet u - x) }

/-- `redeem_junior`, and `burn_by_vault` of xBASKET. -/
def State.tryRedeemJunior (c : Config) (s₀ : State) (u k to : Nat) : Option State := do
  let total ← s₀.tryTotal
  require (s₀.live = true)
  let s ← s₀.trySettle total 0
  require (0 < k)
  let rate ← s.tryUsd weusdUnit
  let owed ← s.tryYieldTo rate
  let claim ← fit (s.nav + owed)
  require (claim < total)
  require (k ≤ s.supply)
  let usd ← tryMulDivFloor (total - claim) k s.supply
  let out ← tryMulDivFloor s.weusd usd total
  require (out ≠ 0)
  let left ← s.tryUsd (s.weusd - out)
  tryMinCr left claim
  require (u < c.users ∧ to < c.users ∧ k ≤ s.xbasket u)
  let received ← fit (s.wallet to + out)
  some { s with
    weusd := s.weusd - out
    supply := s.supply - k
    xbasket := upd s.xbasket u (s.xbasket u - k)
    wallet := upd s.wallet to received }

/-- `sync_epoch`. -/
def State.trySyncEpoch (s : State) : Option State := do
  let total ← s.tryTotal
  require (s.live = true)
  let rate ← s.tryUsd weusdUnit
  if total < s.nav then some s
  else
    let (paid, mark) ← s.tryPayable rate total
    let nav ← fit (s.nav + paid)
    some { s with nav := nav, mark := mark }

/-- `transfer_shares`. The amount is for the events. -/
def State.tryTransferSenior (c : Config) (s : State) (u to k : Nat) : Option State := do
  require (0 < k)
  let total ← s.tryTotal
  let _ ← tryMulDivFloor k (min s.nav total) s.shares
  require (k ≤ s.susd u ∧ u < c.users ∧ to < c.users)
  if u = to then some s
  else
    let received ← fit (s.susd to + k)
    some { s with susd := upd (upd s.susd u (s.susd u - k)) to received }

/-- `transfer` of xBASKET. -/
def State.tryTransferJunior (c : Config) (s : State) (u to k : Nat) : Option State := do
  require (k ≤ s.xbasket u ∧ u < c.users ∧ to < c.users)
  let left := upd s.xbasket u (s.xbasket u - k)
  let received ← fit (left to + k)
  some { s with xbasket := upd left to received }

/-- One successful call. The last five are not calls to the pool's own contracts and are as in the
model. -/
def tryStep (c : Config) (s : State) : Op → Option State
  | .mintSenior u x => s.tryMintSenior c u x
  | .redeemSenior u k to => s.tryRedeemSenior c u k to
  | .mintJunior u x => s.tryMintJunior c u x
  | .redeemJunior u k to => s.tryRedeemJunior c u k to
  | .syncEpoch => s.trySyncEpoch
  | .transferSenior u to k => s.tryTransferSenior c u to k
  | .transferJunior u to k => s.tryTransferJunior c u to k
  | .send u to x => step c s (.send u to x)
  | .donate u x => step c s (.donate u x)
  | .wrap u x => step c s (.wrap u x)
  | .unwrap u x => step c s (.unwrap u x)
  | .reprice nav shares live => step c s (.reprice nav shares live)

/-! ## Nominal amounts -/

/-- `Pool::shares_to_debit`. -/
def State.tryDebit (s : State) (owned amount : Nat) : Option Nat := do
  let total ← s.tryTotal
  require (0 < amount)
  let worth := min s.nav total
  require (worth ≠ 0)
  let displayed ← tryMulDivFloor owned worth s.shares
  require (amount ≤ displayed)
  if amount = displayed then some owned
  else tryMulDivCeil amount s.shares worth

/-- The shares that `redeem_senior_amount` takes. -/
def State.tryRedeemAmountOp (s : State) (u amount to : Nat) : Option Op := do
  let total ← s.tryTotal
  let settled ← s.trySettleIfLive total
  (settled.tryDebit (s.susd u) amount).map (.redeemSenior u · to)

/-- The shares that `transfer` and `transfer_from` move. -/
def State.tryTransferAmountOp (s : State) (u to amount : Nat) : Option Op :=
  (s.tryDebit (s.susd u) amount).map (.transferSenior u to ·)

end Elastic.Tranche

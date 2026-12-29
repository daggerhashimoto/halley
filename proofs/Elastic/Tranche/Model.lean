import Elastic.Arith
import Elastic.Sum
/-!
# The V2 model

An executable transcription of `TrancheVault` (`contracts/tranche-vault/src/lib.rs`), with the
xBASKET balances and supply of `contracts/xbasket-token/src/lib.rs`. sUSD is the senior token,
xBASKET the junior one. This file, and the overflow checks in `Elastic.Tranche.Exit` (`fit` to
`tryRedeem`), are the V2 code to compare with the Rust: everything else is derived from them and
checked by Lean.

Accounts are numbered and do not include the vault. `step` returns `none` where the contract
returns an error and leaves the state alone. Amounts are `Nat`, so a call that would overflow an
`i128` fails in the contract but not here; `Elastic.Tranche.Exit` covers overflow for sUSD
redemptions. The contract also refuses to divide by zero. `Inv` shows that `shares`, `supply`,
`mark` and `eusdShares` are never zero, and every other divisor is guarded below.

Left out: signatures and allowances, minimum-output limits, events and timestamps, storage expiry
and resource limits. weUSD is assumed to move exactly the amount asked. It refuses to wrap or
unwrap zero, which changes nothing here.

Three operations come from outside. `reprice` stands for anything that happens to eUSD, with
*arbitrary* results. `wrap` and `unwrap` are weUSD entering or leaving a user's wallet.
-/
namespace Elastic.Tranche

/-! ## Constants -/

def bpsDenominator : Nat := 10000
/-- `MIN_CR_BPS`, `REBASE_CR_BPS`, `SENIOR_YIELD_SHARE_BPS`. -/
def minCrBps : Nat := 13000
def rebaseCrBps : Nat := 13500
def yieldShareBps : Nat := 6000
/-- `WEUSD_UNIT`: one whole weUSD. -/
def weusdUnit : Nat := 10000000000000
/-- `MIN_SEED_SENIOR_USD`: $50 in stroops of $0.0000001. -/
def minSeedUsd : Nat := 500000000
/-- `SHARES_PER_STROOP`. -/
def sharesPerStroop : Nat := 1000000

/-! ## State -/

/-- Fixed at `initialize`. -/
structure Config where
  /-- Number of accounts, not counting the vault. -/
  users : Nat
  /-- `LockedSeniorShares`. -/
  lockedSenior : Nat
  /-- The vault's own xBASKET, which it can never move. -/
  lockedJunior : Nat

structure State where
  /-- `weusd.balance(vault)`: the collateral. -/
  weusd : Nat
  /-- eUSD's NAV and share count at its last accepted valuation. -/
  eusdNav : Nat
  eusdShares : Nat
  /-- Whether eUSD's `valuation_status` is `Live`. -/
  live : Bool
  /-- `Senior.nav`: sUSD's claim in stroops, made of its deposits and the gains it has been paid. -/
  nav : Nat
  /-- `Senior.total_shares`, locked seed included. -/
  shares : Nat
  /-- `Senior.hwm_rate`: the price of one weUSD up to which sUSD has been paid. -/
  mark : Nat
  /-- `SeniorShares(user)`. -/
  susd : Nat → Nat
  /-- `xbasket.total_supply()`, locked seed included. -/
  supply : Nat
  /-- `xbasket.balance(user)`. -/
  xbasket : Nat → Nat
  /-- `weusd.balance(user)`. -/
  wallet : Nat → Nat

/-! ## Valuation -/

/-- `Pool::usd_value`, which is `weUSD.convert_to_assets`. -/
def State.usd (s : State) (weusd : Nat) : Nat := mulDivFloor weusd s.eusdNav s.eusdShares

/-- `Pool::total_nav`: the USD value of the collateral. -/
def State.total (s : State) : Nat := s.usd s.weusd

/-- `Pool::weusd_rate`: the USD value of one whole weUSD. -/
def State.rate (s : State) : Nat := s.usd weusdUnit

/-- `Pool::eff_senior_nav`: what all sUSD is worth. -/
def State.worth (s : State) : Nat := min s.nav s.total

/-- `Pool::junior_nav`: whatever sUSD is not owed, down to zero. -/
def State.juniorNav (s : State) : Nat := s.total - s.nav

/-- `Pool::senior_value`: the sUSD displayed for `k` shares. -/
def State.shown (s : State) (k : Nat) : Nat := mulDivFloor k s.worth s.shares

/-- `Pool::weusd_for`: the weUSD that settles `usd`. -/
def State.weusdFor (s : State) (usd : Nat) : Nat := mulDivFloor s.weusd usd s.total

/-! ## Paying sUSD its gains -/

/-- `math::mul_bps_div_floor`, computed the way the contract does. `mulBpsDivFloor_eq` shows that
it is `floor(a * b * bps / (d * 10000))`. -/
def mulBpsDivFloor (a b bps d : Nat) : Nat :=
  (a * b / d * bps + mulDivFloor (a * b % d) bps d) / bpsDenominator

/-- `Pool::senior_yield`: sUSD's part of a rise from the mark to `rate`. -/
def State.yieldTo (s : State) (rate : Nat) : Nat :=
  if rate ≤ s.mark then 0 else mulBpsDivFloor s.nav (rate - s.mark) yieldShareBps s.mark

/-- sUSD's unpaid gain: its part of the rise from the mark to the current price. -/
def State.owed (s : State) : Nat := s.yieldTo s.rate

/-- `Pool::payable_senior_yield`: how much of that leaves sUSD 135% covered by `backing`, and the
mark once it is paid. `room` is zero here where it is zero or negative in the contract. -/
def State.payable (s : State) (rate backing : Nat) : Nat × Nat :=
  let owed := s.yieldTo rate
  let room := mulDivFloor backing bpsDenominator rebaseCrBps - s.nav
  if owed = 0 ∨ room = 0 then (0, s.mark)
  else if owed ≤ room then (owed, rate)
  else
    let upTo := s.mark + mulDivFloor (rate - s.mark) room owed
    if s.yieldTo upTo = 0 then (0, s.mark) else (s.yieldTo upTo, upTo)

/-- `Pool::settle`. `deposit` is weUSD about to arrive that raises the collateral ratio. -/
def State.settle (s : State) (deposit : Nat) : State :=
  let (paid, mark) := s.payable s.rate (s.total + s.usd deposit)
  { s with nav := s.nav + paid, mark := mark }

/-- `Pool::settled_if_live`: where sUSD redemptions start. -/
def State.settleIfLive (s : State) : State := if s.live then s.settle 0 else s

/-! ## Operations -/

inductive Op where
  /-- `mint_senior`: `weusd` in for sUSD. -/
  | mintSenior (user weusd : Nat)
  /-- `redeem_senior`: `k` sUSD shares for weUSD paid to `to`. -/
  | redeemSenior (user k to : Nat)
  /-- `mint_junior`: `weusd` in for xBASKET. -/
  | mintJunior (user weusd : Nat)
  /-- `redeem_junior`: `k` xBASKET for weUSD paid to `to`. -/
  | redeemJunior (user k to : Nat)
  /-- `sync_epoch`, which anyone can call. -/
  | syncEpoch
  /-- `transfer_shares`. -/
  | transferSenior (user to k : Nat)
  /-- `xbasket.transfer`. -/
  | transferJunior (user to k : Nat)
  /-- `weusd.transfer` to another account. -/
  | send (user to weusd : Nat)
  /-- `weusd.transfer` to the vault. -/
  | donate (user weusd : Nat)
  /-- weUSD reaching a wallet from outside, and leaving it. -/
  | wrap (user weusd : Nat)
  | unwrap (user weusd : Nat)
  /-- Any change to eUSD: prices, status, mints and redemptions. -/
  | reprice (nav shares : Nat) (live : Bool)

/-- The account whose balance is spent. It signs the call, or has approved the spender who does. -/
def Op.actor : Op → Option Nat
  | .mintSenior u _ | .redeemSenior u _ _ | .mintJunior u _ | .redeemJunior u _ _
  | .transferSenior u _ _ | .transferJunior u _ _ | .send u _ _ | .donate u _ | .wrap u _
  | .unwrap u _ => some u
  | .syncEpoch | .reprice _ _ _ => none

/-- Moves `k` from `a` to `b`. A self-transfer changes nothing. -/
def moveOf (f : Nat → Nat) (a b k : Nat) : Nat → Nat :=
  let g := upd f a (f a - k)
  upd g b (g b + k)

/-- `mint_senior`, with the checks of `quote_mint_senior`. -/
def State.mintSenior (c : Config) (s₀ : State) (u x : Nat) : Option State :=
  let s := s₀.settle 0
  let usd := s.usd x
  let out := mulDivFloor usd s.shares s.nav
  if s₀.live = true ∧ u < c.users ∧ 0 < x ∧ x ≤ s.wallet u ∧
      s.nav ≠ 0 ∧ s.nav ≤ s.total ∧ usd ≠ 0 ∧ s.owed = 0 ∧
      (s.nav + usd) * minCrBps ≤ (s.total + usd) * bpsDenominator ∧ out ≠ 0 then
    some { s with
      weusd := s.weusd + x
      nav := s.nav + usd
      shares := s.shares + out
      susd := upd s.susd u (s.susd u + out)
      wallet := upd s.wallet u (s.wallet u - x) }
  else none

/-- What `redeem_senior` pays for `k` shares, before any gains are settled. -/
def State.exitPays (s : State) (k : Nat) : Nat := s.weusdFor (s.shown k)

/-- `redeem_senior`, with the checks of `quote_redeem_senior`. -/
def State.redeemSenior (c : Config) (s₀ : State) (u k to : Nat) : Option State :=
  let s := s₀.settleIfLive
  let out := s.exitPays k
  if u < c.users ∧ to < c.users ∧ 0 < k ∧ k ≤ s.susd u ∧ k ≤ s.shares ∧
      s.worth ≠ 0 ∧ out ≠ 0 then
    some { s with
      weusd := s.weusd - out
      nav := s.nav - mulDivCeil s.nav k s.shares
      shares := s.shares - k
      susd := upd s.susd u (s.susd u - k)
      wallet := upd s.wallet to (s.wallet to + out) }
  else none

/-- `mint_junior`, with the checks of `quote_mint_junior`. -/
def State.mintJunior (c : Config) (s₀ : State) (u x : Nat) : Option State :=
  let s := s₀.settle x
  let usd := s.usd x
  let out := mulDivFloor usd s.supply s.juniorNav
  if s₀.live = true ∧ u < c.users ∧ 0 < x ∧ x ≤ s.wallet u ∧
      s.juniorNav ≠ 0 ∧ usd ≠ 0 ∧ out ≠ 0 then
    some { s with
      weusd := s.weusd + x
      supply := s.supply + out
      xbasket := upd s.xbasket u (s.xbasket u + out)
      wallet := upd s.wallet u (s.wallet u - x) }
  else none

/-- `redeem_junior`, with the checks of `quote_redeem_junior`. -/
def State.redeemJunior (c : Config) (s₀ : State) (u k to : Nat) : Option State :=
  let s := s₀.settle 0
  let claim := s.nav + s.owed
  let usd := mulDivFloor (s.total - claim) k s.supply
  let out := s.weusdFor usd
  if s₀.live = true ∧ u < c.users ∧ to < c.users ∧ 0 < k ∧ k ≤ s.xbasket u ∧ k ≤ s.supply ∧
      claim < s.total ∧ out ≠ 0 ∧
      claim * minCrBps ≤ s.usd (s.weusd - out) * bpsDenominator then
    some { s with
      weusd := s.weusd - out
      supply := s.supply - k
      xbasket := upd s.xbasket u (s.xbasket u - k)
      wallet := upd s.wallet to (s.wallet to + out) }
  else none

/-- `EpochOutcome`. -/
inductive Outcome where
  | positiveRebase | buffered | shortfall
deriving DecidableEq

/-- `next_epoch` and the part of `sync_epoch` that stores it. -/
def State.epoch (s : State) : Outcome × State :=
  if s.total < s.nav then (.shortfall, s)
  else
    let (paid, mark) := s.payable s.rate s.total
    (if paid = 0 then .buffered else .positiveRebase, { s with nav := s.nav + paid, mark := mark })

/-- One successful call. -/
def step (c : Config) (s : State) : Op → Option State
  | .mintSenior u x => s.mintSenior c u x
  | .redeemSenior u k to => s.redeemSenior c u k to
  | .mintJunior u x => s.mintJunior c u x
  | .redeemJunior u k to => s.redeemJunior c u k to
  | .syncEpoch => if s.live then some s.epoch.2 else none
  | .transferSenior u to k =>
    if 0 < k ∧ k ≤ s.susd u ∧ u < c.users ∧ to < c.users then
      some { s with susd := moveOf s.susd u to k }
    else none
  | .transferJunior u to k =>
    if k ≤ s.xbasket u ∧ u < c.users ∧ to < c.users then
      some { s with xbasket := moveOf s.xbasket u to k }
    else none
  | .send u to x =>
    if x ≤ s.wallet u ∧ u < c.users ∧ to < c.users then
      some { s with wallet := moveOf s.wallet u to x }
    else none
  | .donate u x =>
    if x ≤ s.wallet u ∧ u < c.users then
      some { s with weusd := s.weusd + x, wallet := upd s.wallet u (s.wallet u - x) }
    else none
  | .wrap u x =>
    if u < c.users then some { s with wallet := upd s.wallet u (s.wallet u + x) } else none
  | .unwrap u x =>
    if x ≤ s.wallet u ∧ u < c.users then
      some { s with wallet := upd s.wallet u (s.wallet u - x) }
    else none
  | .reprice nav shares live =>
    if 0 < shares then some { s with eusdNav := nav, eusdShares := shares, live := live } else none

/-- Runs a whole sequence of calls; `none` if any of them fails. -/
def run (c : Config) (s : State) : List Op → Option State
  | [] => some s
  | op :: ops => (step c s op).bind fun s' => run c s' ops

/-! ## Nominal amounts

`redeem_senior_amount`, `redeem_senior_all`, `transfer`, `transfer_from` and `transfer_all_shares`
work out a number of shares and then do the same as an operation above. -/

/-- `Pool::shares_to_debit`: the shares taken from an owner of `owned` for a nominal `amount`. -/
def State.debit (s : State) (owned amount : Nat) : Option Nat :=
  if amount = 0 ∨ s.worth = 0 then none
  else if s.shown owned < amount then none
  else if amount = s.shown owned then some owned
  else some (mulDivCeil amount s.shares s.worth)

/-- `redeem_senior_amount`: priced after gains are settled. -/
def State.redeemAmountOp (s : State) (u amount to : Nat) : Option Op :=
  (s.settleIfLive.debit (s.susd u) amount).map (.redeemSenior u · to)

/-- `transfer` and `transfer_from`: priced as displayed. -/
def State.transferAmountOp (s : State) (u to amount : Nat) : Option Op :=
  (s.debit (s.susd u) amount).map (.transferSenior u to ·)

/-! ## Launch -/

/-- The state `initialize` leaves behind. `before` is weUSD the vault already held, and
`senior` and `junior` are the admin's two seeds. -/
structure Initial (c : Config) (s : State) : Prop where
  seeded : ∃ before senior junior, 0 < senior ∧ 0 < junior ∧
    s.weusd = before + (senior + junior) ∧ s.nav = mulDivFloor s.total senior (senior + junior)
  priced : 0 < s.eusdShares
  live : s.live = true
  seed_size : minSeedUsd ≤ s.nav
  covered : s.nav * minCrBps ≤ s.total * bpsDenominator
  mark : s.mark = s.rate
  mark_pos : s.rate ≠ 0
  shares : s.shares = s.nav * sharesPerStroop
  supply : s.supply = (s.total - s.nav) * sharesPerStroop
  lockedSenior : c.lockedSenior = s.shares
  lockedJunior : c.lockedJunior = s.supply
  susd : s.susd = fun _ => 0
  xbasket : s.xbasket = fun _ => 0

end Elastic.Tranche

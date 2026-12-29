import Elastic.Arith
import Elastic.Sum
/-!
# The model

This file, and the first half of `Elastic.Status`, are the V1 code to compare with the Rust:
everything else is derived from them and checked by Lean. It is an executable transcription of `ElasticVault`
(`contracts/elastic-vault/src/lib.rs`) and `WeUsd` (`contracts/weusd-wrapper/src/lib.rs`).
Accounts and assets are numbered. `step` returns `none` where the contract returns an error and
leaves the state alone. Amounts are `Nat`: a contract call that would go negative or overflow
fails instead of proceeding, so the model allows every run the contract does, and a few more.
The one overflow the contract handles itself, a NAV too large for an `i128`, is modelled in
`redeem` (`State.revalueOr`) and in `sync`. `Elastic.Status` adds the stored `ValuationStatus`.

Three operations come from outside: `reprice` (any accepted oracle update, with
*arbitrary* prices), `donate` (a plain token transfer to the vault) and `clawback`
(an issuer removing collateral). To the vault, a token split looks like one of the last two.
-/
namespace Elastic

/-! ## Vault and wrapper -/

/-- Fixed at `initialize`. -/
structure Config where
  /-- Number of basket assets. -/
  assets : Nat
  /-- Number of accounts, the wrapper contract included. -/
  users : Nat
  /-- The weUSD contract's account. -/
  wrapper : Nat
  /-- `10 ^ token_decimals`. -/
  scale : Nat → Nat
  /-- `LockedSeedShares`. -/
  seed : Nat

/-- What the contract guarantees about its configuration. -/
structure Config.Valid (c : Config) : Prop where
  seed_pos : 0 < c.seed
  scale_pos : ∀ i, 0 < c.scale i
  wrapper_lt : c.wrapper < c.users

structure State where
  /-- `token_i.balance(vault)`. -/
  custody : Nat → Nat
  /-- `ReservedClaims`. -/
  reserved : Nat → Nat
  /-- `AcceptedSnapshot.prices`. -/
  price : Nat → Nat
  /-- `TotalShares`, locked seed included. -/
  total : Nat
  /-- `CachedNavUsd`. -/
  nav : Nat
  /-- `Shares(user)`. -/
  shares : Nat → Nat
  /-- `Claim(user, asset)`. -/
  claims : Nat → Nat → Nat
  /-- weUSD balances and supply. -/
  weusd : Nat → Nat
  supply : Nat
  /-- `token_i.balance(user)`. -/
  wallet : Nat → Nat → Nat

/-- `Pool::load`: balance minus reserved claims, never below zero. -/
def State.pool (s : State) (i : Nat) : Nat := s.custody i - s.reserved i

/-- `oracle::basket_nav`: each asset's value is rounded down before adding. -/
def navOf (c : Config) (pool price : Nat → Nat) : Nat :=
  sumTo c.assets fun i => mulDivFloor (pool i) (price i) (c.scale i)

def State.costOf (s : State) (k i : Nat) : Nat := mulDivCeil (s.pool i) k s.total
def State.outOf (s : State) (k i : Nat) : Nat := mulDivFloor (s.pool i) k s.total

/-- Recomputes the cached NAV from live quantities and accepted prices. -/
def State.revalue (c : Config) (s : State) : State :=
  { s with nav := navOf c s.pool s.price }

/-- `assets_from_shares`: the eUSD displayed for `k` shares. -/
def State.shown (s : State) (k : Nat) : Nat := mulDivFloor k s.nav s.total

/-- The same after a redemption, except that a NAV too large for an `i128` is replaced by
`frozen`. In every other call such a NAV is an error. -/
def State.revalueOr (c : Config) (frozen : Nat) (s : State) : State :=
  { s with nav := if navOf c s.pool s.price < i128Limit then navOf c s.pool s.price else frozen }

inductive Op where
  | mint (user k : Nat)
  /-- `failed i` says whether the transfer of asset `i` fails and becomes a claim. -/
  | redeem (user k to : Nat) (failed : Nat → Bool)
  | transfer (user to k : Nat)
  | wrap (user k : Nat)
  | unwrap (user k : Nat)
  | weusdTransfer (user to k : Nat)
  | claim (user asset to : Nat)
  | reprice (price : Nat → Nat)
  | donate (user asset d : Nat)
  | clawback (asset d : Nat)

/-- The account whose signature the operation needs. -/
def Op.actor : Op → Option Nat
  | .mint u _ | .redeem u _ _ _ | .transfer u _ _ | .wrap u _ | .unwrap u _
  | .weusdTransfer u _ _ | .claim u _ _ | .donate u _ _ => some u
  | .reprice _ | .clawback _ _ => none

/-- `move_shares`. A self-transfer changes nothing. -/
def moveOf (f : Nat → Nat) (a b k : Nat) : Nat → Nat :=
  let g := upd f a (f a - k)
  upd g b (g b + k)

/-- One successful call. The wrapper contract only ever authorizes the share
transfer inside `unwrap`, so it is never the `user` of any other operation. -/
def step (c : Config) (s : State) : Op → Option State
  | .mint u k =>
    if 0 < k ∧ u < c.users ∧ u ≠ c.wrapper ∧
        (∀ i, i < c.assets → 0 < s.pool i ∧ s.costOf k i ≤ s.wallet u i) then
      some <| State.revalue c { s with
        custody := fun i => s.custody i + s.costOf k i
        wallet := fun x i => if x = u then s.wallet x i - s.costOf k i else s.wallet x i
        shares := upd s.shares u (s.shares u + k)
        total := s.total + k }
    else none
  | .redeem u k to failed =>
    if 0 < k ∧ k ≤ s.shares u ∧ u < c.users ∧ u ≠ c.wrapper ∧ to < c.users ∧
        (∃ i, i < c.assets ∧ s.outOf k i ≠ 0) then
      some <| State.revalueOr c (s.nav - s.shown k) { s with
        custody := fun i => if failed i then s.custody i else s.custody i - s.outOf k i
        reserved := fun i => if failed i then s.reserved i + s.outOf k i else s.reserved i
        claims := fun x i =>
          if x = to ∧ failed i = true then s.claims x i + s.outOf k i else s.claims x i
        wallet := fun x i =>
          if x = to ∧ failed i = false then s.wallet x i + s.outOf k i else s.wallet x i
        shares := upd s.shares u (s.shares u - k)
        total := s.total - k }
    else none
  | .transfer u to k =>
    if 0 < k ∧ k ≤ s.shares u ∧ u < c.users ∧ u ≠ c.wrapper ∧ to < c.users then
      some { s with shares := moveOf s.shares u to k }
    else none
  | .wrap u k =>
    if 0 < k ∧ k ≤ s.shares u ∧ u < c.users ∧ u ≠ c.wrapper then
      some { s with
        shares := moveOf s.shares u c.wrapper k
        weusd := upd s.weusd u (s.weusd u + k)
        supply := s.supply + k }
    else none
  | .unwrap u k =>
    if 0 < k ∧ k ≤ s.weusd u ∧ k ≤ s.shares c.wrapper ∧ u < c.users ∧ u ≠ c.wrapper then
      some { s with
        shares := moveOf s.shares c.wrapper u k
        weusd := upd s.weusd u (s.weusd u - k)
        supply := s.supply - k }
    else none
  | .weusdTransfer u to k =>
    if k ≤ s.weusd u ∧ u < c.users ∧ u ≠ c.wrapper ∧ to < c.users then
      some { s with weusd := moveOf s.weusd u to k }
    else none
  | .claim u i to =>
    if s.claims u i ≠ 0 ∧ s.claims u i ≤ s.custody i ∧ u < c.users ∧ to < c.users ∧
        i < c.assets then
      some { s with
        custody := upd s.custody i (s.custody i - s.claims u i)
        reserved := upd s.reserved i (s.reserved i - s.claims u i)
        claims := fun x j => if x = u ∧ j = i then 0 else s.claims x j
        wallet := fun x j => if x = to ∧ j = i then s.wallet x j + s.claims u i else s.wallet x j }
    else none
  | .reprice price => some <| State.revalue c { s with price := price }
  | .donate u i d =>
    if d ≤ s.wallet u i ∧ u < c.users ∧ u ≠ c.wrapper ∧ i < c.assets then
      some { s with
        custody := upd s.custody i (s.custody i + d)
        wallet := fun x j => if x = u ∧ j = i then s.wallet x j - d else s.wallet x j }
    else none
  | .clawback i d =>
    if d ≤ s.custody i ∧ i < c.assets then
      some { s with custody := upd s.custody i (s.custody i - d) }
    else none

/-- Runs a whole sequence of calls; `none` if any of them fails. -/
def run (c : Config) (s : State) : List Op → Option State
  | [] => some s
  | op :: ops => (step c s op).bind fun s' => run c s' ops

/-- The state right after `initialize`. -/
structure Initial (c : Config) (s : State) : Prop where
  reserved : s.reserved = fun _ => 0
  total : s.total = c.seed
  nav : s.nav = navOf c s.pool s.price
  shares : s.shares = fun _ => 0
  claims : s.claims = fun _ _ => 0
  weusd : s.weusd = fun _ => 0
  supply : s.supply = 0

/-! ## Dollar amounts -/

/-- USD value, in stroops, of one raw unit of every basket asset, each rounded up. -/
def unitDust (c : Config) (price : Nat → Nat) : Nat :=
  sumTo c.assets fun i => mulDivCeil 1 (price i) (c.scale i)

/-- `shares_to_debit`: the shares taken for a nominal eUSD `amount`. -/
def State.debit (s : State) (owned amount : Nat) : Option Nat :=
  if amount = 0 ∨ s.nav = 0 then none
  else if s.shown owned < amount then none
  else if amount = s.shown owned then some owned
  else some (mulDivCeil amount s.total s.nav)

/-! ## Oracle consumption and the circuit breaker

`contracts/elastic-vault/src/oracle.rs`. A feed's reading is `none` when it is unreachable,
stale or non-positive (`read_price`). The admin's `confirm_pending_snapshot` is a separate path,
modelled in `Elastic.Status`. -/

/-- `MAX_AGG_DELTA_BPS`, `CONFIRM_DELAY_SECS`, `CONFIRM_TOLERANCE_BPS`. -/
def maxAggBps : Nat := 1500
def confirmDelay : Nat := 900
def confirmTolerance : Nat := 200

def absDiff (a b : Nat) : Nat := (a - b) + (b - a)

/-- `math::deviates_beyond`: strictly more than `bps` basis points away from `old`. -/
def Deviates (old new bps : Nat) : Prop := old * bps < absDiff new old * 10000

instance (old new bps : Nat) : Decidable (Deviates old new bps) :=
  inferInstanceAs (Decidable (_ < _))

structure Limits where
  maxDeviation : Nat → Nat
  minPrice : Nat → Nat
  maxPrice : Nat → Nat

structure Snapshot where
  price : Nat → Nat
  time : Nat → Nat

structure Pending where
  snapshot : Snapshot
  trippedAt : Nat

structure Valuation where
  accepted : Snapshot
  nav : Nat
  pending : Option Pending

inductive Outcome where
  | applied | tripped
deriving DecidableEq

/-- A reading older than the accepted one is treated as stale. -/
def fresh (accepted : Snapshot) (reading : Nat → Option (Nat × Nat)) (i : Nat) :
    Option (Nat × Nat) :=
  (reading i).filter fun r => accepted.time i ≤ r.2

/-- `build_candidate`: stale feeds carry their accepted price forward. -/
def candidate (accepted : Snapshot) (reading : Nat → Option (Nat × Nat)) : Snapshot where
  price i := ((fresh accepted reading i).map Prod.fst).getD (accepted.price i)
  time i := ((fresh accepted reading i).map Prod.snd).getD (accepted.time i)

section
variable (c : Config) (l : Limits) (pool : Nat → Nat)

/-- `within_bounds`, for every asset with a fresh reading. -/
def InBounds (accepted : Snapshot) (reading : Nat → Option (Nat × Nat)) : Prop :=
  ∀ i, i < c.assets → (fresh accepted reading i).isSome →
    l.minPrice i ≤ (candidate accepted reading).price i ∧
    (candidate accepted reading).price i ≤ l.maxPrice i

/-- Every asset within its own limit, and the basket within 15% of a NAV that fits in an
`i128`. -/
def Calm (old new : Snapshot) : Prop :=
  (∀ i, i < c.assets → ¬ Deviates (old.price i) (new.price i) (l.maxDeviation i)) ∧
  navOf c pool old.price < i128Limit ∧
  ¬ Deviates (navOf c pool old.price) (navOf c pool new.price) maxAggBps

/-- `agrees_with_pending`, the delay, and `independently_observed`. -/
def Confirmed (now : Nat) (accepted : Snapshot) (p : Pending) (new : Snapshot) : Prop :=
  (∀ i, i < c.assets → ¬ Deviates (p.snapshot.price i) (new.price i) confirmTolerance) ∧
  p.trippedAt + confirmDelay ≤ now ∧
  (∀ i, i < c.assets →
    Deviates (accepted.price i) (new.price i) (min (l.maxDeviation i) confirmTolerance) →
    p.snapshot.time i < new.time i)

instance (a : Snapshot) (r : Nat → Option (Nat × Nat)) : Decidable (InBounds c l a r) :=
  inferInstanceAs (Decidable (∀ i, i < c.assets → _ → _))
instance (a b : Snapshot) : Decidable (Calm c l pool a b) :=
  inferInstanceAs (Decidable ((∀ i, i < c.assets → _) ∧ _ ∧ _))
instance (now : Nat) (a b : Snapshot) (p : Pending) : Decidable (Confirmed c l now a p b) :=
  inferInstanceAs (Decidable ((∀ i, i < c.assets → _) ∧ _ ∧ (∀ i, i < c.assets → _ → _)))

/-- `oracle::sync`. -/
def sync (now : Nat) (v : Valuation) (reading : Nat → Option (Nat × Nat)) :
    Outcome × Valuation :=
  let new := candidate v.accepted reading
  let apply := (Outcome.applied, Valuation.mk new (navOf c pool new.price) none)
  let trip := (Outcome.tripped, { v with pending := some ⟨new, now⟩ })
  if InBounds c l v.accepted reading ∧ navOf c pool new.price < i128Limit then
    if Calm c l pool v.accepted new then apply
    else match v.pending with
      | none => trip
      | some p =>
        if ∀ i, i < c.assets → ¬ Deviates (p.snapshot.price i) (new.price i) confirmTolerance then
          if Confirmed c l now v.accepted p new then apply else (Outcome.tripped, v)
        else trip
  else trip

end

/-- The middle of three samples (`prices[(3 - 1) / 2]` after sorting). -/
def median3 (x y z : Nat) : Nat := max (min x y) (min (max x y) z)

/-- With only two usable samples the contract takes the lower one. -/
def median2 (x y : Nat) : Nat := min x y

end Elastic

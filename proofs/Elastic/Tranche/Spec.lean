import Elastic.Tranche.Model
/-!
# What the V2 theorems talk about

Values are exact fractions (`Rat`) of a stroop, so that a claim about rounding says how much.
-/
namespace Elastic.Tranche

structure Config.Valid (c : Config) : Prop where
  lockedSenior_pos : 0 < c.lockedSenior
  lockedJunior_pos : 0 < c.lockedJunior

/-- The books: every sUSD share and every xBASKET is the seed's or some account's, and nothing
the contract divides by is zero. -/
structure Inv (c : Config) (s : State) : Prop where
  shares_sum : c.lockedSenior + sumTo c.users s.susd = s.shares
  supply_sum : c.lockedJunior + sumTo c.users s.xbasket = s.supply
  mark_pos : 0 < s.mark
  price_pos : 0 < s.eusdShares

/-- What one sUSD share is owed. -/
def State.claim (s : State) : Rat := s.nav / s.shares

/-- What one sUSD share is worth. -/
def State.susdPrice (s : State) : Rat := s.worth / s.shares

/-- What one raw xBASKET is worth. -/
def State.xbasketPrice (s : State) : Rat := s.juniorNav / s.supply

/-- What one raw weUSD is worth. -/
def State.weusdPrice (s : State) : Rat := s.eusdNav / s.eusdShares

/-- sUSD's part of the rise from the mark to the current price, before any rounding. -/
def State.owedExact (s : State) : Rat :=
  if s.rate ≤ s.mark then 0 else s.nav * (s.rate - s.mark) / s.mark * (6 / 10)

/-- `f` summed over the members of `A`. -/
def among (c : Config) (A : Nat → Bool) (f : Nat → Nat) : Nat :=
  sumTo c.users fun u => if A u then f u else 0

/-- Everything the accounts in `A` have, at its value today: weUSD, sUSD and xBASKET. -/
def holdings (c : Config) (A : Nat → Bool) (s : State) : Rat :=
  among c A s.wallet * s.weusdPrice + among c A s.susd * s.susdPrice
    + among c A s.xbasket * s.xbasketPrice

def Op.isRedeemSenior : Op → Bool
  | .redeemSenior _ _ _ => true
  | _ => false

/-- The number of sUSD redemptions in a run. Each can cost a fraction of a stroop. -/
def redemptions (ops : List Op) : Nat := ops.countP Op.isRedeemSenior

/-- Trades and transfers inside V2: no change of price, and no weUSD from or to outside. -/
def Op.isInternal : Op → Bool
  | .reprice _ _ _ | .wrap _ _ | .unwrap _ _ => false
  | _ => true

/-- Only accounts in `A` sign the operation. Epochs need no signature. -/
def Op.signedBy (A : Nat → Bool) (op : Op) : Prop := ∀ u, op.actor = some u → A u = true

/-- Either nothing has risen above the mark, or one weUSD costs less than 60% of what the locked
sUSD seed is owed. The seed is at least $50, so any price below $30 will do. It rules out a gain
too small to show as a whole stroop on all sUSD. -/
def OrdinaryPrice (c : Config) (s : State) (exits : Nat) : Prop :=
  s.rate ≤ s.mark ∨
    (s.rate : Rat) * 10000 + exits * 6000 ≤ c.lockedSenior * s.claim * 6000

end Elastic.Tranche

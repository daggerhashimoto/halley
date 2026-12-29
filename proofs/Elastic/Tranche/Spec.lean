import Elastic.Tranche.Model
/-!
# What the pool theorems talk about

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

/-- sUSD's claim per share. Gains count once they are paid. -/
def State.claim (s : State) : Rat := s.nav / s.shares

/-- What one sUSD share is worth. -/
def State.susdPrice (s : State) : Rat := s.worth / s.shares

/-- What one raw xBASKET is worth, before deducting sUSD's unpaid gain. Deposits pay this price. -/
def State.xbasketPrice (s : State) : Rat := s.juniorNav / s.supply

/-- What one raw xBASKET can be redeemed for: its value after deducting sUSD's unpaid gain. -/
def State.xbasketExitPrice (s : State) : Rat := (s.total - (s.nav + s.owed) : Nat) / s.supply

/-- What one raw weUSD is worth at the last price eUSD accepted. -/
def State.weusdPrice (s : State) : Rat := s.eusdNav / s.eusdShares

/-- sUSD's part of the rise from the mark to the current price, before any rounding. -/
def State.owedExact (s : State) : Rat :=
  if s.rate ≤ s.mark then 0 else s.nav * (s.rate - s.mark) / s.mark * (13 / 20)

/-- `f` summed over the members of `A`. -/
def among (c : Config) (A : Nat → Bool) (f : Nat → Nat) : Nat :=
  sumTo c.users fun u => if A u then f u else 0

/-- Everything the accounts in `A` have, at the last accepted price: weUSD, sUSD and xBASKET. -/
def holdings (c : Config) (A : Nat → Bool) (s : State) : Rat :=
  among c A s.wallet * s.weusdPrice + among c A s.susd * s.susdPrice
    + among c A s.xbasket * s.xbasketPrice

def Op.isRedeemSenior : Op → Bool
  | .redeemSenior _ _ _ => true
  | _ => false

/-- The unpaid gain on the sUSD of the accounts in `A`. -/
def unpaid (c : Config) (A : Nat → Bool) (s : State) : Rat :=
  among c A s.susd * s.owedExact / s.shares

/-- The number of sUSD redemptions in a run. Each can cost a fraction of a stroop. -/
def redemptions (ops : List Op) : Nat := ops.countP Op.isRedeemSenior

/-- Trades and transfers inside the pool: no change of price, and no weUSD from or to outside. -/
def Op.isInternal : Op → Bool
  | .reprice _ _ _ | .wrap _ _ | .unwrap _ _ => false
  | _ => true

/-- The operation spends only balances of accounts in `A`. Epochs spend nobody's. -/
def Op.signedBy (A : Nat → Bool) (op : Op) : Prop := ∀ u, op.actor = some u → A u = true

/-- Either nothing has risen above the mark, or one weUSD costs less than 65% of the locked sUSD
seed's claim, with 0.65 stroops to spare for each sUSD redemption to come. It rules out a gain too
small to show as a whole stroop on all sUSD. The seed is at least $50, so a price below $31 will do
for the first 23 million redemptions: see `ordinary_price_from_launch`. -/
def OrdinaryPrice (c : Config) (s : State) (exits : Nat) : Prop :=
  s.rate ≤ s.mark ∨
    (s.rate : Rat) * 10000 + exits * 6500 ≤ c.lockedSenior * s.claim * 6500

end Elastic.Tranche

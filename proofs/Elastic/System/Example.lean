import Elastic.System
import Elastic.Status.Conformance
/-!
# One history of the whole system

The conditions of `Elastic.System` can be met. eUSD opens as in its contract's own tests. Account 0
mints eUSD, wraps it and seeds the tranche vault, trades with it, and eUSD's price rises.
-/
namespace Elastic.System.Example
open Elastic.StatusConformance (usd dollar world syncAt)

/-- Accounts 0 to 2 as in `StatusConformance.cfg`; the tranche vault is account 3. -/
def cfg : Config where
  eusd := { StatusConformance.cfg with users := 4 }
  pool := { users := 3, lockedSenior := 1000000000000000, lockedJunior := 250000000000000 }

theorem cfg_valid : cfg.Valid where
  eusd := ⟨by decide, fun _ => (by decide : 0 < usd), by decide⟩
  accounts := rfl
  wrapper := by decide
  seed := by decide

theorem world_initial : world.Initial cfg.eusd where
  books := ⟨rfl, rfl, by decide, rfl, rfl, rfl, rfl⟩
  nav_fits := by decide
  bounds := by decide
  pending := rfl
  status := rfl

/-- What happens before `initialize`, with the two seeds of $100 and $25 as its last step. -/
def before : List Act :=
  [.trade (.mint 0 (1000 * dollar)), .trade (.wrap 0 (500 * dollar)),
    .trade (.weusdTransfer 0 3 (125 * dollar))]

def launch : State where
  eusd := (world.play cfg.eusd before).get (by decide +kernel)
  nav := 100 * usd
  shares := 1000000000000000
  mark := usd
  susd := fun _ => 0
  supply := 250000000000000
  xbasket := fun _ => 0

theorem launch_launch : Launch cfg world before launch where
  eusd := world_initial
  history := (Option.some_get (by decide +kernel : (world.play cfg.eusd before).isSome = true)).symm
  pool :=
    { seeded := ⟨0, 100 * dollar, 25 * dollar, by decide, by decide, by decide +kernel,
        by decide +kernel⟩
      priced := by decide +kernel
      live := by decide +kernel
      seed_size := by decide +kernel
      covered := by decide +kernel
      mark := by decide +kernel
      mark_pos := by decide +kernel
      shares := rfl
      supply := by decide +kernel
      lockedSenior := rfl
      lockedJunior := rfl
      susd := rfl
      xbasket := rfl }

/-- $50 into xBASKET and $100 into sUSD; AAPL rises from $200 to $220, eUSD by 2%, and an epoch
pays sUSD; then weUSD leaves the pool and is unwrapped. -/
def calls : List Call :=
  [.pool (.mintJunior 0 (50 * dollar)), .pool (.mintSenior 0 (100 * dollar)),
    .eusd (syncAt 10000 (220 * usd)), .pool .syncEpoch,
    .pool (.redeemSenior 0 (40 * dollar) 0), .eusd (.trade (.unwrap 0 (30 * dollar)))]

/-- The history goes through, sUSD's mark follows eUSD's price, and sUSD gets its 65% of the 2%. -/
example : ((run cfg launch calls).map fun s =>
    (s.eusd.books.nav, s.mark, s.nav, s.eusd.books.weusd 0 + s.eusd.books.weusd cfg.vault))
      = some (1122 * usd, 10200000, 162080 * usd / 1000, 470 * dollar) := by decide +kernel

/-- `pool_calls_do_not_overflow` applies to it. -/
example : ∃ s, run cfg launch calls = some s ∧ Tranche.Ready cfg.pool (s.view cfg) := by
  have hr : run cfg launch calls = some ((run cfg launch calls).get (by decide +kernel)) :=
    (Option.some_get _).symm
  exact ⟨_, hr, pool_is_ready cfg_valid launch_launch hr
    ⟨by decide +kernel, by decide +kernel, by decide +kernel, by decide +kernel,
      by decide +kernel, by decide +kernel⟩⟩

end Elastic.System.Example

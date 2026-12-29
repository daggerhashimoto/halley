import Elastic.Status
/-!
# Does the model of the status and the admin match the contract?

No recording covers `Elastic.Status`. These are the contract's own tests of it, from
`contracts/elastic-vault/src/test/{breaker,redemption}.rs`, run on the model with the same numbers.
-/
namespace Elastic.StatusConformance

abbrev usd : Nat := 10000000
/-- `DOLLAR_OF_SHARES`. -/
abbrev dollar : Nat := 10000000000000

/-- USDC, EURC, CETES, AAPL and NVDA, all with 7 decimals; $100 in all. Account 0 trades, account 1
issues, account 2 is the wrapper. -/
def cfg : Config :=
  { assets := 5, users := 3, wrapper := 2, scale := fun _ => usd, seed := 100 * dollar }

def prices (aapl : Nat) : List Nat := [usd, 12500000, 600000, aapl, 160 * usd]

/-- `World::new()`, at time 10000. -/
def world : Vault where
  books :=
    { custody := ([25 * usd, 16 * usd, 250 * usd, 1000000, 1250000].getD · 0)
      reserved := fun _ => 0, price := ((prices (200 * usd)).getD · 0), total := 100 * dollar
      nav := 100 * usd, shares := fun _ => 0, claims := fun _ _ => 0, weusd := fun _ => 0
      supply := 0, wallet := fun u _ => if u = 1 then i128Limit else 10 ^ 12 }
  time := fun _ => 10000
  pending := none
  status := .live
  feeds :=
    { maxDeviation := ([200, 300, 300, 1000, 1000].getD · 0), minPrice := fun _ => 1
      maxPrice := fun i => 100 * (prices (200 * usd)).getD i 0
      maxStale := ([3600, 3600, 3600, 900, 900].getD · 0) }

example : world.Initial cfg where
  books := ⟨rfl, rfl, by decide, rfl, rfl, rfl, rfl⟩
  nav_fits := by decide
  bounds := by decide
  pending := rfl
  status := rfl

/-- `observe_aapl` and `sync_rebase`: every feed is read at `now`, with AAPL at `aapl`. -/
def syncAt (now aapl : Nat) : Act := .sync now fun i => ((prices aapl)[i]?).map (·, now)

/-- NAV, status and `new_nav` of the waiting reading, after some calls. -/
def after (as : List Act) : Option (Nat × Status × Option Nat) :=
  (world.play cfg as).map fun v => (v.books.nav, v.status, v.pending.map (·.nav))

/-- `moves_within_limits_rebase_every_balance` -/
example : after [syncAt 10000 (220 * usd)] = some (102 * usd, .live, none) := by decide +kernel

/-- `the_admin_confirms_exactly_the_snapshot_they_reviewed` -/
example : after [.confirm 10000 (100 * usd)] = none ∧
    after [syncAt 10000 (150 * usd)] = some (100 * usd, .tripped, some (95 * usd)) ∧
    after [syncAt 10000 (150 * usd), .confirm 10000 (95 * usd + 1)] = none ∧
    after [syncAt 10000 (150 * usd), .trade (.mint 0 (100 * dollar)), .confirm 10000 (95 * usd)]
      = some (190 * usd, .live, none) := by decide +kernel

/-- `an_expired_pending_snapshot_needs_a_new_sync` -/
example : after [syncAt 10000 (150 * usd), .confirm 13601 (95 * usd)] = none ∧
    after [syncAt 10000 (150 * usd), .confirm 13600 (95 * usd)] = some (95 * usd, .live, none) ∧
    after [syncAt 10000 (150 * usd), syncAt 13601 (150 * usd)] = some (95 * usd, .live, none) := by
  decide +kernel

/-- `a_second_agreeing_sync_after_fifteen_minutes_confirms` -/
example : after [syncAt 10000 (150 * usd), syncAt 10899 (150 * usd)]
      = some (100 * usd, .tripped, some (95 * usd)) ∧
    after [syncAt 10000 (150 * usd), syncAt 10899 (150 * usd), syncAt 10900 (153 * usd)]
      = some (953 * usd / 10, .live, none) := by decide +kernel

/-- `an_out_of_bounds_price_can_never_be_confirmed` -/
example : let tight : Act := .updateOracle 3 ⟨1000, 100 * usd, 20000 * usd, 900⟩
    after [tight, syncAt 10000 (50 * usd)] = some (100 * usd, .tripped, some (85 * usd)) ∧
    after [tight, syncAt 10000 (50 * usd), .confirm 10000 (85 * usd)] = none ∧
    after [tight, syncAt 10000 (50 * usd), syncAt 10900 (50 * usd)]
      = some (100 * usd, .tripped, some (85 * usd)) := by decide +kernel

/-- `replacing_a_faulty_oracle_drops_its_pending_reading` -/
example : let replace : Act := .updateOracle 3 ⟨1000, 1, 20000 * usd, 900⟩
    after [syncAt 10000 (300 * usd), replace] = some (100 * usd, .tripped, none) ∧
    after [syncAt 10000 (300 * usd), replace, syncAt 10000 (201 * usd)]
      = some (1001 * usd / 10, .live, none) := by decide +kernel

/-- `a_tripped_feed_that_then_goes_stale_falls_back_to_its_accepted_price` -/
example : after [syncAt 10000 (300 * usd), .sync 11000 fun i =>
      if i = 3 then some (300 * usd, 10000) else ((prices 0)[i]?).map (·, 11000)]
    = some (100 * usd, .carried, none) := by decide +kernel

/-- `flood`: the issuer of AAPL sends the vault so much that it holds `i128::MAX`. -/
def flood (held : Nat) : Act := .trade (.donate 1 3 (i128Limit - 1 - held))

/-- `a_nav_that_does_not_fit_trips_and_can_never_be_accepted` -/
example : after [flood 1000000, syncAt 10000 (200 * usd), syncAt 10900 (200 * usd)]
      = some (100 * usd, .tripped, some (i128Limit - 1)) ∧
    after [flood 1000000, syncAt 10000 (200 * usd), .confirm 10000 (i128Limit - 1)] = none ∧
    after [flood 1000000, syncAt 10000 (200 * usd),
      .trade (.clawback 3 (i128Limit - 1 - 1000000)), .confirm 10000 (i128Limit - 1)] = none ∧
    after [flood 1000000, syncAt 10000 (200 * usd),
      .trade (.clawback 3 (i128Limit - 1 - 1000000)), syncAt 10900 (200 * usd)]
      = some (100 * usd, .live, none) := by decide +kernel

/-- `a_redemption_freeze_does_not_let_a_later_price_skip_the_delay`: the freeze leaves nothing to
confirm, and half of the flood is still there. -/
example : let freeze : List Act :=
      [.updateOracle 3 ⟨100, 1, 20000 * usd, 900⟩, .trade (.mint 0 (100 * dollar)), flood 2000000,
        .trade (.redeem 0 (100 * dollar) 0 fun _ => false)]
    let calm := freeze ++ [.trade (.clawback 3 (i128Limit / 2 - 1000000))]
    after freeze = some (100 * usd, .tripped, none) ∧
    after (freeze ++ [.confirm 10000 (100 * usd)]) = none ∧
    after (calm ++ [syncAt 10900 (203 * usd)])
      = some (100 * usd, .tripped, some (1003 * usd / 10)) ∧
    after (calm ++ [syncAt 10900 (203 * usd), syncAt 11800 (203 * usd)])
      = some (1003 * usd / 10, .live, none) := by decide +kernel

end Elastic.StatusConformance

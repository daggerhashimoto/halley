//! Oracle reads, partial staleness and the non-reverting circuit breaker.

use soroban_sdk::{testutils::Events as _, Event as _};

use super::common::*;
use crate::{
    events, AssetConfig, Error, SyncOutcome, ValuationStatus, CONFIRM_DELAY_SECS,
    PENDING_EXPIRY_SECS,
};

const NAV: i128 = 100 * USD;

/// AAPL is 20% of the basket, so a move of `bps` there shifts NAV by a fifth.
fn trip_with_aapl(world: &World, bps: i128) {
    let outcome = world.sync_with(AAPL, 10_000 + bps, 10_000);
    assert_eq!(outcome, SyncOutcome::Tripped);
}

/// Re-observes every feed now, with AAPL at `price`.
fn observe_aapl(world: &World, price: i128) {
    world.refresh_feeds();
    world.set_price(AAPL, price);
}

#[test]
fn moves_within_limits_rebase_every_balance() {
    let world = World::new();
    let user = world.holder(100 * DOLLAR_OF_SHARES);
    assert_eq!(world.sync_with(AAPL, 11, 10), SyncOutcome::Applied);
    world.assert_live(204 * USD);
    assert_eq!(world.vault.balance(&user), 102 * USD);
    assert_eq!(world.vault.shares_of(&user), 100 * DOLLAR_OF_SHARES);
    world.assert_consistent();
}

#[test]
fn a_spike_trips_without_reverting_and_leaves_exits_open() {
    let world = World::new();
    let user = world.holder(100 * DOLLAR_OF_SHARES);
    world.refresh_feeds();
    world.scale_price(AAPL, 112, 100);

    // The call itself succeeds: a revert would discard the breaker state.
    assert_eq!(world.vault.try_sync_rebase(), Ok(Ok(SyncOutcome::Tripped)));
    let event = events::CircuitBreakerTripped {
        accepted_nav_usd: 200 * USD,
        pending_nav_usd: 200 * USD + 48 * USD / 10,
        tripped_at: world.now(),
    }
    .to_xdr(&world.env, &world.vault.address);
    assert_eq!(world.env.events().all().events(), [event]);

    let pending = world.vault.pending_snapshot().unwrap();
    assert_eq!(pending.prices.get_unchecked(AAPL as u32), 224 * USD);
    assert_eq!(pending.tripped_at, world.now());
    assert_eq!(
        world.vault.valuation_status(),
        ValuationStatus::CircuitBreakerTripped
    );
    assert_eq!(world.vault.total_supply(), 200 * USD);
    assert_eq!(world.accepted_price(AAPL), 200 * USD);

    // In-kind mints and redemptions do not depend on the disputed price.
    world.vault.mint_shares(&user, &1_000, &world.no_max());
    let received = world.vault.redeem_all(&user, &user, &world.no_min());
    assert!(received.iter().all(|amount| amount > 0));
    assert_eq!(
        world.vault.valuation_status(),
        ValuationStatus::CircuitBreakerTripped
    );
}

#[test]
fn fx_and_stablecoin_limits_are_tighter_than_equity_limits() {
    let world = World::new();
    assert_eq!(world.sync_with(EURC, 1_031, 1_000), SyncOutcome::Tripped);
    let world = World::new();
    assert_eq!(world.sync_with(USDC, 979, 1_000), SyncOutcome::Tripped);
    let world = World::new();
    assert_eq!(world.sync_with(EURC, 1_030, 1_000), SyncOutcome::Applied);
    assert_eq!(world.sync_with(AAPL, 1_100, 1_000), SyncOutcome::Applied);
}

#[test]
fn a_second_agreeing_sync_after_fifteen_minutes_confirms() {
    let world = World::new();
    trip_with_aapl(&world, -2_500);
    let tripped_at = world.now();
    let crashed = 150 * USD;

    // Too early: still tripped, and the original clock keeps running.
    world.advance(CONFIRM_DELAY_SECS - 1);
    observe_aapl(&world, crashed);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Tripped);
    assert_eq!(
        world.vault.pending_snapshot().unwrap().tripped_at,
        tripped_at
    );
    assert_eq!(world.vault.total_supply(), NAV);

    // The confirming price may differ from the pending one by up to 200 bps,
    // and it is the fresher price that gets committed.
    world.advance(1);
    let confirming = crashed * 102 / 100;
    observe_aapl(&world, confirming);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    assert_eq!(world.accepted_price(AAPL), confirming);
    world.assert_live(80 * USD + 153 * USD / 10);
    world.assert_consistent();
}

#[test]
fn both_equities_need_a_new_observation_after_a_shared_rally() {
    // Testnet ledger 6,498,531. The two stock prices each rose 15.75%
    // while the demo basket gained only 5.42%, below the aggregate limit.
    let cent = USD / 100;
    let mut basket = demo_basket();
    basket[AAPL].price = 15_750 * cent;
    basket[NVDA].price = 12_600 * cent;
    // At those prices one pack is below the $100 minimum seed.
    for asset in &mut basket {
        asset.seed *= 2;
    }
    let world = World::with_basket(basket);
    world.assert_live(18_300 * cent);
    world.set_price(AAPL, 18_230 * cent);
    world.set_price(NVDA, 14_584 * cent);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Tripped);
    let pending = world.vault.pending_snapshot().unwrap();
    assert_eq!(pending.new_nav, 19_292 * cent);

    // At the delay boundary the old NVDA sample is still usable. Updating
    // just AAPL must neither confirm the move nor restart the clock.
    world.advance(CONFIRM_DELAY_SECS);
    world.set_price(AAPL, 18_230 * cent);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Tripped);
    assert_eq!(world.vault.pending_snapshot(), Some(pending));
    assert_eq!(world.vault.total_supply(), 18_300 * cent);

    world.set_price(NVDA, 14_584 * cent);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    world.assert_live(19_292 * cent);
    world.assert_consistent();
}

#[test]
fn an_unchanged_bad_print_cannot_confirm_itself() {
    // FX readings stay valid for an hour, longer than the confirmation delay.
    let world = World::new();
    world.refresh_feeds();
    world.scale_price(EURC, 11, 10);
    let bad_print = (world.accepted_price(EURC) * 11 / 10, world.now());
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Tripped);

    world.advance(CONFIRM_DELAY_SECS + 60);
    world.refresh_feeds();
    world.set_samples(EURC, &[bad_print]);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Tripped);

    // The same price observed anew is independent evidence.
    world.set_price(EURC, bad_print.0);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
}

#[test]
fn a_disagreeing_sync_replaces_the_pending_reading_and_restarts_the_clock() {
    let world = World::new();
    trip_with_aapl(&world, -2_500);

    world.advance(CONFIRM_DELAY_SECS);
    observe_aapl(&world, 140 * USD);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Tripped);
    let pending = world.vault.pending_snapshot().unwrap();
    assert_eq!(pending.tripped_at, world.now());
    assert_eq!(pending.prices.get_unchecked(AAPL as u32), 140 * USD);

    world.advance(CONFIRM_DELAY_SECS);
    observe_aapl(&world, 140 * USD);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
}

#[test]
fn a_price_that_returns_to_normal_clears_the_breaker() {
    let world = World::new();
    trip_with_aapl(&world, 5_000);
    world.advance(60);
    observe_aapl(&world, 201 * USD);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    world.assert_live(NAV + USD / 10);
}

#[test]
fn the_admin_confirms_exactly_the_snapshot_they_reviewed() {
    let world = World::new();
    assert_eq!(
        world.vault.try_confirm_pending_snapshot(&NAV),
        Err(Ok(Error::NoPendingSnapshot))
    );

    trip_with_aapl(&world, -2_500);
    let reviewed = world.vault.pending_snapshot().unwrap().new_nav;
    assert_eq!(reviewed, 95 * USD);
    assert_eq!(
        world.vault.try_confirm_pending_snapshot(&(reviewed + 1)),
        Err(Ok(Error::PendingNavMismatch))
    );

    // Deposits in the meantime do not invalidate the approval, and the
    // committed NAV covers them.
    world.holder(100 * DOLLAR_OF_SHARES);
    assert_eq!(world.vault.confirm_pending_snapshot(&reviewed), 190 * USD);
    world.assert_live(190 * USD);
    world.assert_consistent();
}

#[test]
fn an_expired_pending_snapshot_needs_a_new_sync() {
    let world = World::new();
    trip_with_aapl(&world, -2_500);
    let reviewed = world.vault.pending_snapshot().unwrap().new_nav;
    world.advance(PENDING_EXPIRY_SECS + 1);
    assert_eq!(
        world.vault.try_confirm_pending_snapshot(&reviewed),
        Err(Ok(Error::PendingExpired))
    );

    // Fresh agreeing prices still confirm on their own.
    observe_aapl(&world, 150 * USD);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
}

#[test]
fn an_out_of_bounds_price_can_never_be_confirmed() {
    let world = World::new();
    world.vault.update_asset_oracle(&AssetConfig {
        min_price_usd: 100 * USD,
        ..world.config(AAPL)
    });
    observe_aapl(&world, 50 * USD);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Tripped);
    let pending_nav = world.vault.pending_snapshot().unwrap().new_nav;
    assert_eq!(
        world.vault.try_confirm_pending_snapshot(&pending_nav),
        Err(Ok(Error::PriceOutOfBounds))
    );

    world.advance(CONFIRM_DELAY_SECS);
    observe_aapl(&world, 50 * USD);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Tripped);
    assert_eq!(world.vault.total_supply(), NAV);
}

#[test]
fn replacing_a_faulty_oracle_drops_its_pending_reading() {
    let world = World::new();
    trip_with_aapl(&world, 5_000);
    let replacement = TestOracleClient::new(&world.env, &world.env.register(TestOracle, ()));
    replacement.set_samples(
        &feed_id(&world.env, "AAPL"),
        &soroban_sdk::vec![
            &world.env,
            crate::PriceData {
                price: 201 * 10i128.pow(14),
                timestamp: world.now(),
            }
        ],
    );
    world.vault.update_asset_oracle(&AssetConfig {
        oracle: replacement.address,
        ..world.config(AAPL)
    });
    assert_eq!(world.vault.pending_snapshot(), None);
    assert_eq!(
        world.vault.valuation_status(),
        ValuationStatus::CircuitBreakerTripped
    );
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    world.assert_live(NAV + USD / 10);
}

#[test]
fn many_moderate_moves_trip_the_aggregate_limit() {
    let world = World::new();
    for index in [AAPL, NVDA] {
        world.vault.update_asset_oracle(&AssetConfig {
            max_deviation_bps: 5_000,
            ..world.config(index)
        });
    }
    // Two 20% positions falling 37.5% take exactly 15% off NAV: still allowed.
    let fall = |per_mille: i128| {
        world.refresh_feeds();
        world.set_price(AAPL, 200 * USD * (1_000 - per_mille) / 1_000);
        world.set_price(NVDA, 160 * USD * (1_000 - per_mille) / 1_000);
        world.vault.sync_rebase()
    };
    assert_eq!(fall(376), SyncOutcome::Tripped);
    assert_eq!(fall(375), SyncOutcome::Applied);
    world.assert_live(85 * USD);
}

#[test]
fn a_stale_feed_is_carried_forward_while_live_ones_update() {
    let world = World::new();
    let friday_close = world.now();
    world.advance(48 * 3_600);
    world.refresh_feeds();
    world.set_samples(EURC, &[(13_000_000, friday_close)]);
    world.scale_price(AAPL, 105, 100);

    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Partial);
    assert_eq!(world.vault.valuation_status(), ValuationStatus::Partial);
    assert_eq!(world.vault.total_supply(), 101 * USD);
    assert_eq!(world.accepted_price(EURC), 12_500_000);
    assert_eq!(world.vault.snapshot_min_obs_ts(), friday_close);
    assert_eq!(world.vault.snapshot_info().min_obs_ts, friday_close);

    // Monday: the feed is back and the valuation is whole again.
    world.set_price(EURC, 12_750_000);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    world.assert_live(101 * USD + 4 * USD / 10);
    assert_eq!(world.vault.snapshot_min_obs_ts(), world.now());
}

#[test]
fn a_crashing_oracle_contract_only_makes_its_asset_stale() {
    let world = World::new();
    world.refresh_feeds();
    world
        .oracle
        .set_offline(&feed_id(&world.env, "NVDA"), &true);
    world.scale_price(AAPL, 105, 100);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Partial);
    assert_eq!(world.vault.total_supply(), 101 * USD);
}

#[test]
fn unusable_readings_are_ignored() {
    let world = World::new();
    world.advance(60);
    let now = world.now();
    let price = 201 * USD;
    let unusable = [
        (price, now + 1),   // from the future
        (price, now - 901), // past the staleness limit
        (price, NOW - 1),   // older than the accepted observation
        (0, now),
        (-price, now),
    ];
    for sample in unusable {
        world.refresh_feeds();
        world.set_samples(AAPL, &[sample]);
        assert_eq!(world.vault.sync_rebase(), SyncOutcome::Partial);
        assert_eq!(world.accepted_price(AAPL), 200 * USD);
    }
}

#[test]
fn a_single_reflector_spike_is_filtered_by_the_median() {
    let world = World::new();
    world.advance(1_200);
    let now = world.now();
    world.refresh_feeds();
    // Reflector answers a request for 3 records with 4, newest first.
    world.set_samples(
        EURC,
        &[
            (90_000_000, now),
            (12_510_000, now - 300),
            (12_520_000, now - 600),
            (1, now - 900),
        ],
    );
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    assert_eq!(world.accepted_price(EURC), 12_520_000);
}

#[test]
fn the_median_uses_the_newest_samples_whatever_their_order() {
    let world = World::new();
    world.advance(1_200);
    let now = world.now();
    world.refresh_feeds();
    world.set_samples(
        EURC,
        &[
            (1, now - 900),
            (12_520_000, now - 600),
            (12_530_000, now),
            (12_510_000, now - 300),
            // A repeated record must not count twice.
            (12_530_000, now),
        ],
    );
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    assert_eq!(world.accepted_price(EURC), 12_520_000);
}

#[test]
fn two_remaining_samples_use_the_lower_and_never_an_average() {
    let world = World::new();
    world.advance(4_000);
    let now = world.now();
    world.refresh_feeds();
    world.set_samples(
        EURC,
        &[
            (12_540_000, now),
            (12_520_000, now - 300),
            (12_400_000, now - 3_601), // stale
        ],
    );
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    assert_eq!(world.accepted_price(EURC), 12_520_000);
}

#[test]
fn a_sustained_spike_gets_past_the_median_but_not_the_breaker() {
    let world = World::new();
    world.advance(1_200);
    let now = world.now();
    world.refresh_feeds();
    world.set_samples(
        EURC,
        &[
            (90_000_000, now),
            (90_000_000, now - 300),
            (12_500_000, now - 600),
        ],
    );
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Tripped);
    assert_eq!(world.accepted_price(EURC), 12_500_000);
}

#[test]
fn a_tripped_feed_that_then_goes_stale_falls_back_to_its_accepted_price() {
    let world = World::new();
    trip_with_aapl(&world, 5_000);
    let disputed = (300 * USD, world.now());
    world.advance(1_000);
    world.refresh_feeds();
    world.set_samples(AAPL, &[disputed]);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Partial);
    assert_eq!(world.vault.pending_snapshot(), None);
    assert_eq!(world.vault.total_supply(), NAV);
}

/// The most raw AAPL (7 decimals, $200) whose value alone fits in an `i128`.
const REPRESENTABLE_AAPL: i128 = i128::MAX / 200;

#[test]
fn a_nav_that_does_not_fit_trips_and_can_never_be_accepted() {
    let world = World::new();
    world.flood(AAPL, i128::MAX);
    world.refresh_feeds();
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Tripped);
    let event = events::CircuitBreakerTripped {
        accepted_nav_usd: NAV,
        pending_nav_usd: i128::MAX,
        tripped_at: world.now(),
    }
    .to_xdr(&world.env, &world.vault.address);
    assert!(world.env.events().all().events().contains(&event));
    assert_eq!(
        world.vault.valuation_status(),
        ValuationStatus::CircuitBreakerTripped
    );
    assert_eq!(world.vault.total_supply(), NAV);

    // Neither time and a new observation nor the admin can push it through.
    world.advance(CONFIRM_DELAY_SECS);
    world.refresh_feeds();
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Tripped);
    let pending = world.vault.pending_snapshot().unwrap();
    assert_eq!(pending.new_nav, i128::MAX);
    assert_eq!(
        world.vault.try_confirm_pending_snapshot(&i128::MAX),
        Err(Ok(Error::MathOverflow))
    );
    assert_eq!(world.vault.total_supply(), NAV);

    let aapl = &world.tokens[AAPL];
    aapl.admin_clawback(&world.vault.address, &(i128::MAX - world.specs[AAPL].seed));
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    world.assert_live(NAV);
}

#[test]
fn a_redemption_freeze_does_not_let_a_later_price_skip_the_delay() {
    let world = World::with_basket({
        let mut specs = demo_basket();
        specs[AAPL].max_deviation_bps = 100;
        specs
    });
    let user = world.holder(100 * DOLLAR_OF_SHARES);
    world.flood(AAPL, i128::MAX);
    world.vault.redeem_all(&user, &user, &world.no_min());
    assert_eq!(
        world.vault.valuation_status(),
        ValuationStatus::CircuitBreakerTripped
    );
    let aapl = &world.tokens[AAPL];
    let excess = aapl.balance(&world.vault.address) - world.specs[AAPL].seed;
    aapl.admin_clawback(&world.vault.address, &excess);

    // 1.5% is over this feed's limit, though within the confirmation tolerance.
    world.advance(CONFIRM_DELAY_SECS);
    observe_aapl(&world, 203 * USD);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Tripped);
    assert_eq!(world.accepted_price(AAPL), 200 * USD);
    world.advance(CONFIRM_DELAY_SECS);
    observe_aapl(&world, 203 * USD);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
}

#[test]
fn a_nav_that_fits_only_at_the_new_prices_needs_confirmation() {
    let world = World::new();
    world.flood(AAPL, REPRESENTABLE_AAPL / 100 * 105);
    // Within AAPL's own limit, but there is no NAV to compare the basket with.
    observe_aapl(&world, 184 * USD);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Tripped);
    let pending = world.vault.pending_snapshot().unwrap();
    assert!(pending.new_nav < i128::MAX);
    assert_eq!(world.vault.total_supply(), NAV);

    world.advance(CONFIRM_DELAY_SECS);
    observe_aapl(&world, 184 * USD);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    world.assert_live(pending.new_nav);
}

#[test]
fn the_admin_cannot_approve_a_reading_whose_nav_overflowed() {
    // Every such reading has the same `new_nav`, so it cannot say which was reviewed.
    let world = World::new();
    let aapl = &world.tokens[AAPL];
    world.flood(AAPL, i128::MAX);
    observe_aapl(&world, 300 * USD);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Tripped);
    aapl.admin_clawback(&world.vault.address, &(i128::MAX - world.specs[AAPL].seed));
    assert_eq!(
        world.vault.try_confirm_pending_snapshot(&i128::MAX),
        Err(Ok(Error::MathOverflow))
    );
    assert_eq!(world.accepted_price(AAPL), 200 * USD);

    // The usual wait and a new observation still confirm the move.
    world.advance(CONFIRM_DELAY_SECS);
    observe_aapl(&world, 300 * USD);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    world.assert_live(110 * USD);
}

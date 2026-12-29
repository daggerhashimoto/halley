//! Crash protection, positive-only rebases, and the black-swan fallback.

use soroban_sdk::{testutils::Events as _, Event as _};

use super::common::*;
use super::scripted::AtTheLimit;
use crate::{
    events, EpochOutcome, EpochPreview, Error, ValuationStatus, MIN_CR_BPS, SHARES_PER_STROOP,
};

/// $100 / $50 of seed plus Alice's $10 of sUSD and Bob's $5 of xBASKET: 150%.
struct Demo {
    world: World,
    alice: soroban_sdk::Address,
    bob: soroban_sdk::Address,
}

fn demo() -> Demo {
    let world = World::new();
    let bob = world.junior_holder(5 * DOLLAR);
    let alice = world.senior_holder(10 * DOLLAR);
    assert_eq!(world.vault.tranche_state().cr_bps, 15_000);
    Demo { world, alice, bob }
}

#[test]
fn a_crash_leaves_senior_whole_and_lands_on_junior() {
    let Demo { world, alice, bob } = demo();
    let vault = &world.vault;
    assert_eq!(world.junior_value(&bob), 5 * USD);

    // Equities are 40% of the basket, so -25% costs the basket 10%.
    world.move_equities(-2_500);
    assert_eq!(world.weusd.convert_to_assets(&DOLLAR), 9_000_000);
    assert_eq!(vault.sync_epoch(), EpochOutcome::Buffered);

    assert_eq!(vault.balance(&alice), 10 * USD);
    assert_eq!(vault.total_supply(), 110 * USD);
    // All $16.50 of the loss came out of junior's $55: -10% at 3x leverage.
    let state = vault.tranche_state();
    assert_eq!(state.total_nav_usd, 148_5000000);
    assert_eq!(state.junior_nav_usd, 38_5000000);
    assert_eq!(world.junior_value(&bob), 3_5000000);
    assert_eq!(state.cr_bps, 13_500);

    // Alice's $10 is real: she can leave with $10 of weUSD.
    vault.redeem_senior_all(&alice, &alice, &0);
    assert!((10 * USD - 1..=10 * USD).contains(&world.weusd_value(&alice)));
}

#[test]
fn a_rally_rebases_senior_up_without_touching_holders() {
    let Demo { world, alice, bob } = demo();
    let vault = &world.vault;
    let shares = vault.shares_of(&alice);

    world.move_equities(1_000);
    assert_eq!(world.weusd.convert_to_assets(&DOLLAR), 10_400_000);
    assert_eq!(vault.balance(&alice), 10 * USD);
    let expected = EpochPreview {
        outcome: EpochOutcome::PositiveRebase,
        senior_nav_usd: 112_6400000,
        hwm_rate: 10_400_000,
    };
    assert_eq!(vault.preview_sync_epoch(), expected);
    assert_eq!(vault.sync_epoch(), EpochOutcome::PositiveRebase);

    // 60% of the basket's 4% gain, by changing one stored number.
    assert_eq!(vault.shares_of(&alice), shares);
    assert_eq!(vault.balance(&alice), 10_2400000);
    assert_eq!(vault.total_supply(), 112_6400000);
    // Junior keeps the other 40% on top of the gain on its own slice.
    assert_eq!(vault.tranche_state().junior_nav_usd, 58_9600000);
    assert_eq!(world.junior_value(&bob), 5_3600000);
    assert_eq!(vault.tranche_state().hwm_rate, 10_400_000);

    // The same gain is never shared twice.
    assert_eq!(vault.sync_epoch(), EpochOutcome::Buffered);
    assert_eq!(vault.total_supply(), 112_6400000);
}

#[test]
fn oscillating_below_the_high_water_mark_never_bleeds_junior() {
    let Demo { world, alice, .. } = demo();
    let vault = &world.vault;
    world.move_equities(1_000);
    assert_eq!(vault.sync_epoch(), EpochOutcome::PositiveRebase);
    let peak = vault.tranche_state();

    for _ in 0..4 {
        for bps in [-500, 500] {
            world.move_equities(bps);
            assert!(world.weusd.convert_to_assets(&DOLLAR) < peak.hwm_rate);
            assert_eq!(vault.sync_epoch(), EpochOutcome::Buffered);
            assert_eq!(vault.balance(&alice), 10_2400000);
        }
    }
    let state = vault.tranche_state();
    assert_eq!(state.senior_nav_usd, peak.senior_nav_usd);
    assert_eq!(state.hwm_rate, peak.hwm_rate);
    // Junior's change is the market's alone.
    assert_eq!(
        peak.junior_nav_usd - state.junior_nav_usd,
        peak.total_nav_usd - state.total_nav_usd
    );

    // Past the old peak, only the part above it is new.
    world.move_equities(1_000);
    let rate = world.weusd.convert_to_assets(&DOLLAR);
    assert!(rate > peak.hwm_rate);
    assert_eq!(vault.sync_epoch(), EpochOutcome::PositiveRebase);
    let gained = vault.total_supply() - peak.senior_nav_usd;
    assert_eq!(
        gained,
        peak.senior_nav_usd * (rate - peak.hwm_rate) * 6_000 / (peak.hwm_rate * 10_000)
    );
}

/// Minting sUSD down to the limit leaves enough behind it for any rise to come.
#[test]
fn a_rise_is_paid_in_full_at_the_limit() {
    // One basis point of equities is the oracle's smallest move, and 0.004% of weUSD.
    for (equity_bps, rate) in [(1, 10_000_400), (200, 10_080_000), (2_000, 10_800_000)] {
        let world = World::new();
        let vault = &world.vault;
        let user = world.funded_user(100 * DOLLAR);
        // x more sUSD leaves (150 + x) / (100 + x) = 135% at x = $42.86.
        let room = 428_571_428 * SHARES_PER_STROOP;
        vault.mint_senior(&user, &room, &0);
        assert_eq!(
            vault.try_mint_senior(&user, &(2 * SHARES_PER_STROOP), &0),
            Err(Ok(Error::CollateralRatioTooLow))
        );
        let before = vault.tranche_state();

        world.move_equities(equity_bps);
        assert_eq!(vault.tranche_state().current_weusd_rate, rate);
        assert_eq!(vault.sync_epoch(), EpochOutcome::PositiveRebase);
        let after = vault.tranche_state();
        assert_eq!(after.hwm_rate, rate);
        assert_eq!(
            after.senior_nav_usd - before.senior_nav_usd,
            before.senior_nav_usd * (rate - USD) * 6_000 / (USD * 10_000)
        );
        assert!(after.cr_bps >= MIN_CR_BPS);
    }
}

/// Two steps of the rate are owed, and there is room for one and five sixths.
#[test]
fn a_rebase_never_takes_the_ratio_below_135_percent() {
    let AtTheLimit { world, .. } = AtTheLimit::new();
    let vault = &world.vault;
    world.set_tenths_above_a_dollar(20);
    let before = vault.tranche_state();
    assert_eq!(before.current_weusd_rate, before.hwm_rate + 2);
    let step = 600_000;
    let expected = EpochPreview {
        outcome: EpochOutcome::PositiveRebase,
        senior_nav_usd: before.senior_nav_usd + step,
        hwm_rate: before.hwm_rate + 1,
    };
    assert_eq!(vault.preview_sync_epoch(), expected);
    assert_eq!(vault.sync_epoch(), EpochOutcome::PositiveRebase);

    // The mark only covers what was paid, and the other step would not fit.
    let after = vault.tranche_state();
    assert_eq!(after.senior_nav_usd, expected.senior_nav_usd);
    assert_eq!(after.hwm_rate, expected.hwm_rate);
    let limit = i128::from(MIN_CR_BPS);
    assert!(after.total_nav_usd * 10_000 >= after.senior_nav_usd * limit);
    assert!(after.total_nav_usd * 10_000 < (after.senior_nav_usd + step) * limit);
    assert_eq!(vault.sync_epoch(), EpochOutcome::Buffered);
    assert_eq!(vault.total_supply(), after.senior_nav_usd);

    // A dollar more of xBASKET makes room for it.
    vault.mint_junior(&world.funded_user(DOLLAR), &DOLLAR, &0);
    let released = vault.tranche_state();
    assert_eq!(released.senior_nav_usd, after.senior_nav_usd + step);
    assert_eq!(released.hwm_rate, released.current_weusd_rate);
}

#[test]
fn a_step_held_back_by_rounding_is_paid_once_there_is_room() {
    let AtTheLimit { world, .. } = AtTheLimit::owing_a_step();
    let vault = &world.vault;
    let before = vault.tranche_state();
    assert_eq!(vault.sync_epoch(), EpochOutcome::Buffered);
    let after = vault.tranche_state();
    assert_eq!(after.senior_nav_usd, before.senior_nav_usd);
    assert_eq!(after.hwm_rate, before.hwm_rate);

    // Half a step more does not move the rate, but brings exactly enough. A stroop
    // of collateral less is not enough.
    let enough = 13_500_002_025_000;
    let collateral = world.weusd.balance(&vault.address);
    world.weusd.set_price(&(enough - 1), &collateral);
    let state = vault.tranche_state();
    assert_eq!(state.total_nav_usd, enough - 1);
    assert_eq!(state.current_weusd_rate, before.current_weusd_rate);
    assert_eq!(vault.sync_epoch(), EpochOutcome::Buffered);
    world.set_tenths_above_a_dollar(15);
    assert_eq!(vault.tranche_state().total_nav_usd, enough);
    assert_eq!(vault.sync_epoch(), EpochOutcome::PositiveRebase);
    let after = vault.tranche_state();
    assert_eq!(after.senior_nav_usd, before.senior_nav_usd + 600_000);
    assert_eq!(after.hwm_rate, after.current_weusd_rate);
    assert_eq!(after.total_nav_usd * 100, after.senior_nav_usd * 135);
}

#[test]
fn the_buffer_absorbs_losses_until_it_is_gone() {
    let Demo { world, alice, .. } = demo();
    let vault = &world.vault;
    world.move_equities(-8_200);
    assert_eq!(vault.sync_epoch(), EpochOutcome::Buffered);
    let state = vault.tranche_state();
    assert_eq!(state.cr_bps, 10_080);
    assert_eq!(state.junior_nav_usd, 8800000);
    assert_eq!(vault.balance(&alice), 10 * USD);
}

#[test]
fn a_black_swan_is_shared_equally_before_any_epoch_runs() {
    let world = World::new();
    let alice = world.senior_holder(10 * DOLLAR);
    let dave = world.senior_holder(10 * DOLLAR);
    let bob = world.junior_holder(10 * DOLLAR);
    let vault = &world.vault;

    world.move_equities(-8_500);
    let state = vault.tranche_state();
    assert_eq!(state.total_nav_usd, 118_8000000);
    assert_eq!(state.senior_nav_usd, 120 * USD);
    assert_eq!(state.eff_senior_nav_usd, 118_8000000);
    assert_eq!(state.junior_nav_usd, 0);
    assert_eq!(state.junior_leverage_bps, u32::MAX);
    assert_eq!(state.cr_bps, 9_900);
    assert!(!state.mint_senior_allowed && !state.redeem_junior_allowed);

    // 99 cents each, whoever runs first, whether or not an epoch ran between.
    assert_eq!(vault.balance(&alice), 9_9000000);
    assert_eq!(vault.total_supply(), 118_8000000);
    vault.redeem_senior_all(&alice, &alice, &0);
    assert!((9_8999999..=9_9000000).contains(&world.weusd_value(&alice)));
    assert!((9_8999999..=9_9000000).contains(&vault.balance(&dave)));
    assert_eq!(vault.sync_epoch(), EpochOutcome::Shortfall);
    assert!((9_8999999..=9_9000000).contains(&vault.balance(&dave)));
    vault.redeem_senior_amount(&dave, &vault.balance(&dave), &dave, &0);
    assert!((9_8999998..=9_9000000).contains(&world.weusd_value(&dave)));

    assert_eq!(world.junior_value(&bob), 0);
    assert!(vault.try_redeem_junior(&bob, &DOLLAR, &bob, &0).is_err());
}

#[test]
fn an_insolvent_pool_refuses_new_money() {
    let world = World::new();
    let user = world.funded_user(10 * DOLLAR);
    let vault = &world.vault;
    let junior_insolvent = Err(Ok(Error::JuniorInsolvent));
    world.move_equities(-8_500);
    assert_eq!(
        vault.try_mint_senior(&user, &DOLLAR, &0),
        Err(Ok(Error::SeniorInsolvent))
    );
    assert_eq!(vault.try_mint_junior(&user, &DOLLAR, &0), junior_insolvent);

    assert_eq!(vault.sync_epoch(), EpochOutcome::Shortfall);
    let shortfall = events::SeniorShortfall {
        senior_nav_usd: 100 * USD,
        eff_senior_nav_usd: 99 * USD,
    };
    assert_eq!(
        world.env.events().all(),
        std::vec![shortfall.to_xdr(&world.env, &vault.address)]
    );

    // A partial recovery belongs to sUSD, and the pool stays closed to new money.
    world.move_equities(1_000);
    assert_eq!(vault.total_supply(), 99_9000000);
    assert_eq!(vault.tranche_state().junior_nav_usd, 0);
    assert_eq!(
        vault.try_mint_senior(&user, &DOLLAR, &0),
        Err(Ok(Error::SeniorInsolvent))
    );
    assert_eq!(vault.try_mint_junior(&user, &DOLLAR, &0), junior_insolvent);

    // Junior reopens once collateral is worth more than sUSD is owed.
    world.move_equities(1_000);
    let state = vault.tranche_state();
    assert_eq!(state.eff_senior_nav_usd, 100 * USD);
    assert!(state.junior_nav_usd > 0);
    assert_eq!(
        vault.try_mint_senior(&user, &DOLLAR, &0),
        Err(Ok(Error::CollateralRatioTooLow))
    );
    vault.mint_junior(&user, &DOLLAR, &0);
}

/// Running epochs at the bottom of a crash changes nothing for anyone.
#[test]
fn a_recovery_makes_senior_whole_first_whether_or_not_epochs_ran() {
    let run = |epochs_during_the_crash: bool| {
        let world = World::seeded(100 * DOLLAR, 45 * DOLLAR);
        let vault = &world.vault;
        let alice = world.senior_holder(10 * DOLLAR);
        let dave = world.senior_holder(10 * DOLLAR);
        let sync = || {
            if epochs_during_the_crash {
                assert_eq!(
                    vault.preview_sync_epoch().senior_nav_usd,
                    vault.tranche_state().senior_nav_usd
                );
                assert_eq!(vault.sync_epoch(), EpochOutcome::Shortfall);
            }
        };
        world.move_equities(-8_000);
        sync();
        // Leaving now settles for less, and does not cost those who stay.
        let share = vault.balance(&alice);
        vault.redeem_senior_all(&dave, &dave, &0);
        assert!((share - 1..=share).contains(&vault.balance(&alice)));
        world.move_equities(1_000);
        sync();
        let partly = vault.tranche_state();
        assert_eq!(partly.junior_nav_usd, 0);
        assert!(vault.balance(&alice) > share);
        world.move_equities(40_000);
        let state = vault.tranche_state();
        (
            vault.balance(&alice),
            partly.eff_senior_nav_usd,
            state.senior_nav_usd,
            state.junior_nav_usd,
        )
    };
    let left_alone = run(false);
    assert_eq!(left_alone.0, 10 * USD);
    assert!(left_alone.3 > 45 * USD);
    assert_eq!(run(true), left_alone);
}

#[test]
fn epochs_need_no_signature_and_report_what_happened() {
    let world = World::new();
    let vault = &world.vault;
    let env = &world.env;
    world.move_equities(1_000);
    env.set_auths(&[]);
    assert_eq!(vault.sync_epoch(), EpochOutcome::PositiveRebase);
    let rebase = events::SeniorRebase {
        old_senior_nav_usd: 100 * USD,
        new_senior_nav_usd: 102_4000000,
        total_senior_shares: 100 * DOLLAR,
        hwm_rate: 10_400_000,
    };
    assert_eq!(
        env.events().all(),
        std::vec![rebase.to_xdr(env, &vault.address)]
    );

    env.mock_all_auths();
    world.move_equities(-1_000);
    let now = env.ledger().timestamp();
    assert_eq!(vault.sync_epoch(), EpochOutcome::Buffered);
    let state = vault.tranche_state();
    assert_eq!(state.last_epoch_ts, now);
    let buffered = events::EpochBuffered {
        senior_nav_usd: 102_4000000,
        junior_nav_usd: state.junior_nav_usd,
        weusd_rate: 9_960_000,
        hwm_rate: 10_400_000,
    };
    vault.sync_epoch();
    assert_eq!(
        env.events().all(),
        std::vec![buffered.to_xdr(env, &vault.address)]
    );
    assert_eq!(state.underlying_status, ValuationStatus::Live);
}

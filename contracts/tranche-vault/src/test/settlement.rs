//! Every trade first pays sUSD the gains eUSD has accepted, so that no order of
//! trades, price syncs and epochs lets anyone take a rebase or cancel one.

use elastic_vault::SyncOutcome;
use soroban_sdk::{testutils::Events as _, Address, Event as _};

use super::common::*;
use super::scripted::{AtTheLimit, ScriptedWorld};
use crate::{events, EpochOutcome, Error, SHARES_PER_STROOP};

/// $100 of sUSD, $10 of it Alice's, and $150 of xBASKET, $118 of it Bob's.
struct Pool {
    world: World,
    alice: Address,
    bob: Address,
}

fn pool() -> Pool {
    let world = World::seeded(90 * DOLLAR, 32 * DOLLAR);
    let bob = world.junior_holder(118 * DOLLAR);
    let alice = world.senior_holder(10 * DOLLAR);
    Pool { world, alice, bob }
}

fn is_about(value: i128, target: i128) -> bool {
    (value - target).abs() <= 3
}

/// Bob sells xBASKET until sUSD, once paid its gains, is 135% covered.
fn redeem_junior_down_to_the_limit(world: &World, bob: &Address) {
    let vault = &world.vault;
    let state = vault.tranche_state();
    let claim = vault.preview_sync_epoch().senior_nav_usd;
    let room = state.total_nav_usd - (claim * 135 + 99) / 100;
    let price = state.total_nav_usd - claim;
    let most = room * state.total_junior_shares / price;
    vault.redeem_junior(bob, &most, bob, &0);
    assert_eq!(
        vault.try_redeem_junior(bob, &(2 * SHARES_PER_STROOP), bob, &0),
        Err(Ok(Error::CollateralRatioTooLow))
    );
}

#[test]
fn late_senior_money_earns_nothing_from_a_past_gain() {
    let undisturbed = pool();
    undisturbed.world.move_equities(1_000);
    undisturbed.world.vault.sync_epoch();

    let Pool { world, alice, bob } = pool();
    world.move_equities(1_000);
    let eve = world.funded_user(100 * DOLLAR);
    let before = world.weusd_value(&eve);
    world.vault.mint_senior(&eve, &(100 * DOLLAR), &0);
    assert_eq!(world.vault.sync_epoch(), EpochOutcome::Buffered);
    world.vault.redeem_senior_all(&eve, &eve, &0);

    assert!((-10..=0).contains(&(world.weusd_value(&eve) - before)));
    assert!(is_about(world.vault.balance(&alice), 10_2400000));
    let bob_undisturbed = undisturbed.world.junior_value(&undisturbed.bob);
    assert!(is_about(world.junior_value(&bob), bob_undisturbed));
}

#[test]
fn junior_cannot_cancel_a_rebase_by_leaving_after_the_gain() {
    let Pool { world, alice, bob } = pool();
    world.move_equities(1_000);
    redeem_junior_down_to_the_limit(&world, &bob);
    assert_eq!(world.vault.sync_epoch(), EpochOutcome::Buffered);
    world.move_equities(-1_000);
    assert!(is_about(world.vault.balance(&alice), 10_2400000));
}

/// The same, but Bob leaves just before eUSD accepts a price he already knows, so
/// that there is nothing to settle and the gain finds as little collateral as
/// trades can leave.
#[test]
fn junior_cannot_cancel_a_rebase_by_leaving_before_the_gain() {
    for (equity_bps, due) in [(1, 10_0002400), (750, 10_1800000), (1_000, 10_2400000)] {
        let Pool { world, alice, bob } = pool();
        let vault = &world.vault;
        world.shock_equities(equity_bps);
        redeem_junior_down_to_the_limit(&world, &bob);
        let thin = vault.tranche_state();
        assert_eq!(thin.total_nav_usd * 100, thin.senior_nav_usd * 135);

        assert_eq!(world.eusd.sync_rebase(), SyncOutcome::Applied);
        assert_eq!(vault.sync_epoch(), EpochOutcome::PositiveRebase);
        let state = vault.tranche_state();
        assert_eq!(state.hwm_rate, state.current_weusd_rate);
        assert_eq!(vault.balance(&alice), due);
        world.move_equities(-1_000);
        assert_eq!(vault.balance(&alice), due);
    }
}

/// xBASKET pays its part of a gain, whether it leaves before or after an epoch.
#[test]
fn junior_leaves_net_of_the_gain_senior_is_due() {
    let run = |epoch_first: bool| {
        let Pool { world, bob, .. } = pool();
        let vault = &world.vault;
        world.move_equities(1_000);
        if epoch_first {
            assert_eq!(vault.sync_epoch(), EpochOutcome::PositiveRebase);
        }
        let expected = vault.preview_redeem_junior(&(50 * DOLLAR));
        assert_eq!(
            vault.redeem_junior(&bob, &(50 * DOLLAR), &bob, &0),
            expected
        );
        assert_eq!(vault.sync_epoch(), EpochOutcome::Buffered);
        // A third of what $260 leaves after sUSD's $102.40.
        assert!(is_about(world.weusd_value(&bob), 157_6000000 / 3));
        (expected, vault.total_supply(), world.junior_value(&bob))
    };
    assert_eq!(run(true), run(false));
}

/// The floor counts a gain that is yet to be paid.
#[test]
fn junior_leaves_135_percent_behind_the_whole_senior_claim() {
    let Pool { world, bob, .. } = pool();
    let vault = &world.vault;
    world.move_equities(1_000);
    let state = vault.tranche_state();
    let claim = 102_4000000;
    let room = state.total_nav_usd - claim * 135 / 100;
    let price = state.total_nav_usd - claim;
    let most = room * state.total_junior_shares / price;
    assert!(0 < most && most < world.xbasket.balance(&bob));
    assert_eq!(
        vault.try_redeem_junior(&bob, &(most + 2 * SHARES_PER_STROOP), &bob, &0),
        Err(Ok(Error::CollateralRatioTooLow))
    );
    vault.redeem_junior(&bob, &most, &bob, &0);
}

#[test]
fn buying_xbasket_after_a_gain_and_selling_it_back_costs_only_rounding() {
    for weusd in [DOLLAR / 100, DOLLAR, 100 * DOLLAR] {
        let Pool { world, bob, .. } = pool();
        let vault = &world.vault;
        redeem_junior_down_to_the_limit(&world, &bob);
        let eve = world.funded_user(weusd);
        world.move_equities(750);
        let before = world.weusd_value(&eve);
        let xbasket = vault.mint_junior(&eve, &weusd, &0);
        vault.redeem_junior(&eve, &xbasket, &eve, &0);
        let cost = before - world.weusd_value(&eve);
        assert!((0..=3).contains(&cost), "{cost}");
    }
}

/// A cent of weUSD, small enough for the collateral ratio to allow either guarded
/// trade if the step that sUSD is owed did not count.
fn cent_that_would_fit(world: &ScriptedWorld) -> i128 {
    let state = world.vault.tranche_state();
    let (nav, senior, cent) = (state.total_nav_usd, state.senior_nav_usd, USD / 100);
    assert!((nav + cent) * 100 > (senior + cent) * 135);
    assert!((nav - cent) * 100 > senior * 135);
    DOLLAR / 100
}

#[test]
fn new_senior_money_waits_while_a_gain_is_owed() {
    let AtTheLimit { world, alice, .. } = AtTheLimit::owing_a_step();
    let vault = &world.vault;
    let eve = world.funded_user(DOLLAR);
    let cent = cent_that_would_fit(&world);
    let owed = Err(Ok(Error::SeniorYieldOwed));
    assert_eq!(vault.try_mint_senior(&eve, &cent, &0), owed);
    assert_eq!(vault.try_preview_mint_senior(&cent), owed);
    assert!(!vault.tranche_state().mint_senior_allowed);

    // sUSD is still free to leave, and once the price falls back nothing is owed.
    vault.redeem_senior(&alice, &(DOLLAR / 10), &alice, &0);
    assert!(is_about(world.value_of(&alice), USD / 10));
    assert_eq!(vault.try_mint_senior(&eve, &cent, &0), owed);
    world.set_tenths_above_a_dollar(9);
    assert!(vault.tranche_state().mint_senior_allowed);
    vault.mint_senior(&eve, &cent, &0);
}

/// Everyone who holds sUSD can leave at once, with a gain owed or not.
#[test]
fn senior_leaves_while_a_gain_is_owed() {
    let AtTheLimit { world, alice, .. } = AtTheLimit::owing_a_step();
    let vault = &world.vault;
    let balance = vault.balance(&alice);
    let expected = vault.preview_redeem_senior(&vault.shares_of(&alice));
    assert_eq!(vault.redeem_senior_all(&alice, &alice, &0), expected);
    assert!(is_about(world.value_of(&alice), balance));

    // That leaves room to pay the step to those who stayed.
    assert_eq!(vault.sync_epoch(), EpochOutcome::PositiveRebase);
    let state = vault.tranche_state();
    assert_eq!(state.hwm_rate, state.current_weusd_rate);
}

#[test]
fn junior_waits_while_a_gain_is_owed() {
    let AtTheLimit { world, bob, .. } = AtTheLimit::owing_a_step();
    let vault = &world.vault;
    let cent = cent_that_would_fit(&world);
    let too_low = Err(Ok(Error::CollateralRatioTooLow));
    assert_eq!(vault.try_redeem_junior(&bob, &cent, &bob, &0), too_low);
    assert_eq!(vault.try_preview_redeem_junior(&cent), too_low);
    assert!(!vault.tranche_state().redeem_junior_allowed);

    // One dollar more of xBASKET pays sUSD, and lets some of it leave.
    let carol = world.funded_user(DOLLAR);
    vault.mint_junior(&carol, &DOLLAR, &0);
    assert!(vault.tranche_state().redeem_junior_allowed);
    vault.redeem_junior(&bob, &cent, &bob, &0);
}

/// A deposit too small to release the gain buys xBASKET at its full value, as if
/// nothing were owed.
#[test]
fn a_deposit_that_releases_nothing_shares_the_unpaid_gain() {
    let AtTheLimit { world, .. } = AtTheLimit::owing_a_step();
    let vault = &world.vault;
    let before = vault.tranche_state();
    let (stroops, owed) = (100, 600_000);
    let weusd = stroops * SHARES_PER_STROOP;
    let bought = |junior_nav: i128| stroops * before.total_junior_shares / junior_nav;
    let expected = bought(before.junior_nav_usd);
    assert_ne!(expected, bought(before.junior_nav_usd - owed));

    let carol = world.funded_user(weusd);
    assert_eq!(vault.mint_junior(&carol, &weusd, &0), expected);
    let after = vault.tranche_state();
    assert_eq!(after.senior_nav_usd, before.senior_nav_usd);
    assert_eq!(after.hwm_rate, before.hwm_rate);
}

#[test]
fn a_deposit_that_releases_yield_does_not_pay_for_it() {
    let AtTheLimit { world, bob, .. } = AtTheLimit::owing_a_step();
    let vault = &world.vault;
    let before = (vault.total_supply(), world.junior_value(&bob));
    let weusd = 50_000 * DOLLAR;
    let carol = world.funded_user(weusd);
    let deposit = world.value_of(&carol);
    let expected = vault.preview_mint_junior(&weusd);
    assert_eq!(vault.mint_junior(&carol, &weusd, &0), expected);

    // The step came out of the $350k that was there for the gain, $50k of it Bob's.
    assert_eq!(vault.total_supply(), before.0 + 600_000);
    let state = vault.tranche_state();
    assert_eq!(state.hwm_rate, state.current_weusd_rate);
    assert!(is_about(world.junior_value(&carol), deposit));
    let bob_paid = before.1 - world.junior_value(&bob);
    assert!(is_about(bob_paid, 600_000 * 50 / 350), "{bob_paid}");
}

#[test]
fn a_trade_never_makes_a_loss_final() {
    let world = World::new();
    let alice = world.senior_holder(10 * DOLLAR);
    let dave = world.senior_holder(10 * DOLLAR);
    let eve = world.funded_user(DOLLAR);
    world.move_equities(-9_500);
    let short = world.vault.tranche_state();
    assert!(short.total_nav_usd < short.senior_nav_usd);
    let vault = &world.vault;
    vault.redeem_senior(&alice, &DOLLAR, &alice, &0);
    vault.redeem_senior_all(&alice, &alice, &0);
    assert!(vault.try_mint_senior(&eve, &DOLLAR, &0).is_err());
    assert!(vault.try_mint_junior(&eve, &DOLLAR, &0).is_err());
    assert!(vault.balance(&dave) < 10 * USD);

    world.move_equities(100_000);
    assert_eq!(vault.balance(&dave), 10 * USD);
}

#[test]
fn a_paused_rebase_waits_for_those_who_stay() {
    let Pool { world, alice, .. } = pool();
    let dave = world.senior_holder(10 * DOLLAR);
    world.move_equities(1_000);
    let feed = world.lose_a_feed();
    let before = world.vault.tranche_state();
    let expected = world.vault.preview_redeem_senior(&(10 * DOLLAR));
    let paid = world.vault.redeem_senior_all(&alice, &alice, &0);
    assert_eq!(paid, expected);
    assert!(is_about(world.weusd_value(&alice), 10 * USD));
    assert_eq!(world.vault.tranche_state().hwm_rate, before.hwm_rate);

    world.eusd.update_asset_oracle(&feed);
    world.settle();
    world.vault.redeem_senior_all(&dave, &dave, &0);
    assert!(is_about(world.weusd_value(&dave), 10_2400000));
}

/// Each trade, right after a gain: it pays the rebase once, says so, matches its
/// preview, and leaves `sync_epoch` nothing to do.
#[test]
fn every_trade_settles_and_matches_its_preview() {
    /// Runs one trade as a funded newcomer, Alice or Bob: `(preview, actual)`.
    type Trade = fn(&Pool, &Address) -> (i128, i128);
    let trades: [Trade; 6] = [
        |Pool { world, .. }, eve| {
            let preview = world.vault.preview_mint_senior(&DOLLAR);
            (preview, world.vault.mint_senior(eve, &DOLLAR, &0))
        },
        |Pool { world, .. }, eve| {
            let preview = world.vault.preview_mint_junior(&DOLLAR);
            (preview, world.vault.mint_junior(eve, &DOLLAR, &0))
        },
        |Pool { world, bob, .. }, _| {
            let preview = world.vault.preview_redeem_junior(&DOLLAR);
            (preview, world.vault.redeem_junior(bob, &DOLLAR, bob, &0))
        },
        |Pool { world, alice, .. }, _| {
            let preview = world.vault.preview_redeem_senior(&DOLLAR);
            let paid = world.vault.redeem_senior(alice, &DOLLAR, alice, &0);
            (preview, paid)
        },
        |Pool { world, alice, .. }, _| {
            let preview = world.vault.preview_redeem_senior(&(10 * DOLLAR));
            (preview, world.vault.redeem_senior_all(alice, alice, &0))
        },
        |Pool { world, alice, .. }, _| {
            // $10.24 is the whole balance only once the gain is paid.
            let (vault, all) = (&world.vault, 10_2400000);
            let preview = vault.preview_redeem_senior(&(10 * DOLLAR));
            (preview, vault.redeem_senior_amount(alice, &all, alice, &0))
        },
    ];
    for trade in trades {
        let pool = pool();
        let Pool { world, .. } = &pool;
        let eve = world.funded_user(2 * DOLLAR);
        world.move_equities(1_000);
        world.advance(60);
        let before = world.vault.tranche_state();
        let due = world.vault.preview_sync_epoch();
        let (preview, actual) = trade(&pool, &eve);
        let rebase = events::SeniorRebase {
            old_senior_nav_usd: before.senior_nav_usd,
            new_senior_nav_usd: due.senior_nav_usd,
            total_senior_shares: before.total_senior_shares,
            hwm_rate: due.hwm_rate,
        };
        let published = world.env.events().all();
        let published = published.filter_by_contract(&world.vault.address);
        assert_eq!(
            published.events()[0],
            rebase.to_xdr(&world.env, &world.vault.address)
        );
        assert_eq!(actual, preview);
        let after = world.vault.tranche_state();
        assert_eq!(after.hwm_rate, 10_400_000);
        assert_eq!(after.last_epoch_ts, world.env.ledger().timestamp());
        assert_eq!(world.vault.sync_epoch(), EpochOutcome::Buffered);
    }
}

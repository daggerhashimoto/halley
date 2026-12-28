//! Every trade first pays sUSD the gains eUSD has accepted, so that no order of
//! trades, price syncs and epochs lets anyone take a rebase or cancel one.

use elastic_vault::SyncOutcome;
use soroban_sdk::{testutils::Events as _, Address, Event as _};

use super::common::*;
use crate::{events, EpochOutcome, Error, REBASE_CR_BPS};

/// $100 of sUSD, $10 of it Alice's, and $150 of xBASKET, $120 of it Bob's.
struct Pool {
    world: World,
    alice: Address,
    bob: Address,
}

fn pool() -> Pool {
    let world = World::seeded(90 * DOLLAR, 30 * DOLLAR);
    let bob = world.junior_holder(120 * DOLLAR);
    let alice = world.senior_holder(10 * DOLLAR);
    Pool { world, alice, bob }
}

fn is_about(value: i128, target: i128) -> bool {
    (value - target).abs() <= 3
}

/// Bob's xBASKET redemption that leaves the collateral at `bps` of sUSD.
fn redeem_junior_down_to(world: &World, bob: &Address, bps: u32) {
    let state = world.vault.tranche_state();
    let surplus = state.total_nav_usd - state.senior_nav_usd * i128::from(bps) / 10_000 - 10;
    let xbasket = surplus * state.total_junior_shares / state.junior_nav_usd;
    let xbasket = xbasket.min(world.xbasket.balance(bob));
    world.vault.redeem_junior(bob, &xbasket, bob, &0);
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
    redeem_junior_down_to(&world, &bob, REBASE_CR_BPS);
    world.vault.sync_epoch();
    let back = world.weusd.balance(&bob);
    world.vault.mint_junior(&bob, &back, &0);
    assert!(is_about(world.vault.balance(&alice), 10_2400000));
}

/// The same, but Bob leaves just before eUSD accepts a price he already knows, so
/// that there is nothing to settle and the gain lands on a thin buffer.
#[test]
fn junior_cannot_cancel_a_rebase_by_leaving_before_the_gain() {
    // From 131%, a 4% gain leaves room for part of the rebase. From 130%, a 3%
    // gain leaves room for none of it.
    for (ratio_bps, equity_bps, due) in [(13_100, 1_000, 10_2400000), (13_000, 750, 10_1800000)] {
        let Pool { world, alice, bob } = pool();
        world.shock_equities(equity_bps);
        redeem_junior_down_to(&world, &bob, ratio_bps);
        assert_eq!(world.eusd.sync_rebase(), SyncOutcome::Applied);
        world.vault.sync_epoch();
        let held_back = world.vault.balance(&alice);
        assert!(held_back < due - USD / 20, "{held_back}");
        let back = world.weusd.balance(&bob);
        world.vault.mint_junior(&bob, &back, &0);

        // Paid in two parts, which compound a little less than one.
        let paid = world.vault.balance(&alice);
        assert!((due - USD / 1_000..=due).contains(&paid), "{paid}");
    }
}

/// $165 of sUSD and $50 of xBASKET, with a gain that a 131% ratio holds back.
fn pool_owing_yield() -> (World, Address, Address) {
    let world = World::seeded(100 * DOLLAR, 45 * DOLLAR);
    let bob = world.junior_holder(5 * DOLLAR);
    let alice = world.senior_holder(65 * DOLLAR);
    world.move_equities(200);
    assert_eq!(world.vault.sync_epoch(), EpochOutcome::Buffered);
    assert!(world.vault.tranche_state().cr_bps > 13_100);
    (world, alice, bob)
}

#[test]
fn new_senior_money_waits_while_a_gain_is_owed() {
    let (world, alice, _) = pool_owing_yield();
    let vault = &world.vault;
    let eve = world.funded_user(DOLLAR);
    let part = DOLLAR / 10;
    let owed = Err(Ok(Error::SeniorYieldOwed));
    assert_eq!(vault.try_mint_senior(&eve, &part, &0), owed);
    assert_eq!(vault.try_preview_mint_senior(&part), owed);
    assert!(!vault.tranche_state().mint_senior_allowed);

    // sUSD is still free to leave, and once the price falls back nothing is owed.
    vault.redeem_senior(&alice, &DOLLAR, &alice, &0);
    world.move_equities(-200);
    assert!(vault.tranche_state().mint_senior_allowed);
    vault.mint_senior(&eve, &part, &0);
}

/// xBASKET is never locked in by an unpaid gain, but leaves its part of it behind.
#[test]
fn junior_leaves_net_of_the_yield_senior_is_owed() {
    let run = |bob_leaves_first: bool| {
        let (world, _, bob) = pool_owing_yield();
        let vault = &world.vault;
        let held = world.xbasket.balance(&bob) / 5;
        let leave = || {
            assert!(vault.tranche_state().redeem_junior_allowed);
            let expected = vault.preview_redeem_junior(&held);
            assert_eq!(vault.redeem_junior(&bob, &held, &bob, &0), expected);
        };
        if bob_leaves_first {
            leave();
        }
        world.junior_holder(30 * DOLLAR);
        assert_eq!(vault.total_supply(), 165_7920000);
        if !bob_leaves_first {
            leave();
        }
        (world.weusd_value(&bob), world.junior_value(&bob))
    };
    let (paid_first, kept_first) = run(true);
    let (paid_last, kept_last) = run(false);
    assert!(is_about(paid_first, paid_last), "{paid_first} {paid_last}");
    assert!(is_about(kept_first, kept_last), "{kept_first} {kept_last}");
}

/// The floor counts the unpaid gain: leaving cannot make it unpayable.
#[test]
fn junior_leaves_130_percent_behind_the_whole_senior_claim() {
    let (world, _, bob) = pool_owing_yield();
    let vault = &world.vault;
    let xbasket = world.xbasket.balance(&bob);
    let state = vault.tranche_state();
    let claim = 165_7920000;
    let room = state.total_nav_usd - claim * 13 / 10;
    let price = state.total_nav_usd - claim;
    let most = room * state.total_junior_shares / price;
    assert!(0 < most && most < xbasket);
    assert_eq!(
        vault.try_redeem_junior(&bob, &(most * 1_001 / 1_000), &bob, &0),
        Err(Ok(Error::CollateralRatioTooLow))
    );
    vault.redeem_junior(&bob, &(most * 999 / 1_000), &bob, &0);
}

#[test]
fn a_deposit_that_releases_yield_does_not_pay_for_it() {
    let (world, _, bob) = pool_owing_yield();
    let bob_before = world.junior_value(&bob);
    let carol = world.funded_user(30 * DOLLAR);
    let deposit = world.weusd_value(&carol);
    let expected = world.vault.preview_mint_junior(&(30 * DOLLAR));
    let minted = world.vault.mint_junior(&carol, &(30 * DOLLAR), &0);
    assert_eq!(minted, expected);

    // 60% of 0.8% on $165 came out of the $50 that was there for the gain.
    assert_eq!(world.vault.total_supply(), 165_7920000);
    assert!(is_about(world.junior_value(&carol), deposit));
    let bob_paid = bob_before - world.junior_value(&bob);
    assert!(is_about(bob_paid, 7920000 * 5 / 50), "{bob_paid}");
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

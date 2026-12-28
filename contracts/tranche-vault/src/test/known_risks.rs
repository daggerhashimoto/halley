//! Value transfers the specified design allows.
//!
//! These tests pin and price them; they do not endorse them. All of them come
//! from trades executing at a NAV that is older, or an epoch that lands later,
//! than somebody would like. If the design changes, these are the tests to update.

use elastic_vault::{SyncOutcome, CONFIRM_DELAY_SECS};
use soroban_sdk::Address;

use super::common::*;
use crate::{EpochOutcome, Error};

/// $100 / $50 of seed, plus Bob with another $50 of xBASKET.
fn world_with_bob() -> (World, Address) {
    let world = World::new();
    let bob = world.junior_holder(50 * DOLLAR);
    (world, bob)
}

/// Anyone can run the epoch at the bottom of a crash. sUSD's loss becomes
/// permanent, and the recovery goes to xBASKET holders who were at zero.
#[test]
fn an_epoch_at_the_bottom_hands_the_recovery_to_junior() {
    let run = |epoch_at_the_bottom: bool| {
        let world = World::seeded(100 * DOLLAR, 35 * DOLLAR);
        let alice = world.senior_holder(10 * DOLLAR);
        world.move_equities(-8_000);
        assert_eq!(world.vault.tranche_state().junior_nav_usd, 0);
        if epoch_at_the_bottom {
            assert_eq!(world.vault.sync_epoch(), EpochOutcome::EmergencyHaircut);
        }
        world.move_equities(40_000);
        (
            world.vault.balance(&alice),
            world.vault.tranche_state().junior_nav_usd,
        )
    };
    // $145 of collateral falls to $98.60 behind $110 of sUSD, then recovers in full.
    assert_eq!(run(false), (10 * USD, 35 * USD));
    assert_eq!(run(true), (8_9636363, 46_4000000));
}

/// `Live` describes eUSD's last sync, not its age. While new quotes are waiting,
/// anyone can buy junior at the old price, sync eUSD, and sell at the new one.
#[test]
fn junior_can_be_bought_before_a_known_price_move() {
    let (world, bob) = world_with_bob();
    world.shock_equities(1_000);
    let eve = world.funded_user(100 * DOLLAR);
    let vault = &world.vault;
    assert_eq!(vault.tranche_state().current_weusd_rate, USD);

    // The $8 gain on $200, less sUSD's $2.40.
    let bob_alone = 50 * USD + (8 * USD - 2_4000000) / 2;
    vault.mint_junior(&eve, &(100 * DOLLAR), &0);
    world.eusd.sync_rebase();
    let xbasket = world.xbasket.balance(&eve);
    vault.redeem_junior(&eve, &xbasket, &eve, &0);

    // Holding weUSD through the move would have made $4. This made $4.80, and half
    // of the difference came from Bob, who owns half of the other xBASKET.
    let is_about = |value: i128, target: i128| (value - target).abs() <= 2;
    assert!(is_about(world.weusd_value(&eve), 104_8000000));
    assert!(is_about(bob_alone - world.junior_value(&bob), 4000000));
}

/// sUSD can leave while eUSD's breaker is tripped, paid in weUSD at the last
/// accepted price. Whoever leaves before a pending move lands keeps weUSD that
/// then moves with it, and xBASKET takes the other side.
#[test]
fn senior_leaving_a_tripped_breaker_carries_the_pending_move() {
    let run = |equity_bps: i32, leaves_early: bool| {
        let (world, bob) = world_with_bob();
        let alice = world.senior_holder(50 * DOLLAR);
        world.shock_equities(equity_bps);
        assert_eq!(world.eusd.sync_rebase(), SyncOutcome::Tripped);
        if leaves_early {
            world.vault.redeem_senior_all(&alice, &alice, &0);
        }
        world.advance(CONFIRM_DELAY_SECS);
        assert_eq!(world.eusd.sync_rebase(), SyncOutcome::Applied);
        if !leaves_early {
            world.vault.redeem_senior_all(&alice, &alice, &0);
        }
        world.vault.sync_epoch();
        (world.weusd_value(&alice), world.junior_value(&bob))
    };
    let is_about = |value: i128, target: i128| (value - target).abs() <= 2;
    // Equities are 40% of the basket, so these move weUSD by 10%. Staying earns 60%
    // of a rise and nothing of a fall; leaving takes all of either.
    for (equity_bps, if_stayed, if_left) in
        [(2_500, 53 * USD, 55 * USD), (-2_500, 50 * USD, 45 * USD)]
    {
        let (stayed, bob_then) = run(equity_bps, false);
        let (left, bob_now) = run(equity_bps, true);
        assert!(is_about(stayed, if_stayed), "{stayed}");
        assert!(is_about(left, if_left), "{left}");
        // Bob owns half of the xBASKET.
        let cost = (if_left - if_stayed) / 2;
        assert!(is_about(bob_then - bob_now, cost), "{bob_then} {bob_now}");
    }
}

/// Rounding `weusd_out` against a rounded-down NAV can return dust worth less
/// than one stroop. Nobody's NAV falls by even one.
#[test]
fn rounding_never_moves_a_whole_stroop() {
    let (world, _) = world_with_bob();
    let vault = &world.vault;
    let user = world.funded_user(10 * DOLLAR);
    // Collateral worth just under a whole stroop more than NAV shows.
    world.weusd.transfer(&user, &vault.address, &999_999);
    let before = (world.weusd.balance(&user), vault.tranche_state());
    for _ in 0..20 {
        vault.mint_senior(&user, &(9 * DOLLAR), &0);
        vault.redeem_senior_all(&user, &user, &0);
    }
    let gained = world.weusd.balance(&user) - before.0;
    assert!((1..1_000_000).contains(&gained), "{gained}");
    let after = vault.tranche_state();
    assert_eq!(after.junior_nav_usd, before.1.junior_nav_usd);
    assert_eq!(after.senior_nav_usd, before.1.senior_nav_usd);
    assert_eq!(
        vault.try_redeem_senior_all(&user, &user, &0),
        Err(Ok(Error::InvalidAmount))
    );
}

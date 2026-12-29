//! While eUSD's valuation is not `Live`, the pool only lets sUSD holders leave.

use elastic_vault::{SyncOutcome, ValuationStatus as EusdStatus, CONFIRM_DELAY_SECS};
use soroban_sdk::{vec, Address};

use super::common::*;
use crate::{EpochOutcome, Error, ValuationStatus};

struct Holders {
    world: World,
    alice: Address,
    bob: Address,
}

/// Alice holds sUSD, Bob holds xBASKET, and both have weUSD to spend.
fn holders() -> Holders {
    let world = World::new();
    let bob = world.junior_holder(5 * DOLLAR);
    let alice = world.senior_holder(10 * DOLLAR);
    world.fund(&alice, DOLLAR);
    world.fund(&bob, DOLLAR);
    Holders { world, alice, bob }
}

fn assert_only_senior_can_leave(holders: &Holders, status: ValuationStatus) {
    let Holders { world, alice, bob } = holders;
    let vault = &world.vault;
    let not_live = Err(Ok(Error::UnderlyingValuationNotLive));
    assert_eq!(vault.try_mint_senior(alice, &DOLLAR, &0), not_live);
    assert_eq!(vault.try_mint_junior(bob, &DOLLAR, &0), not_live);
    assert_eq!(vault.try_redeem_junior(bob, &DOLLAR, bob, &0), not_live);
    assert_eq!(vault.try_preview_mint_senior(&DOLLAR), not_live);
    assert_eq!(vault.preview_redeem_senior(&DOLLAR), DOLLAR);
    assert_eq!(vault.try_preview_mint_junior(&DOLLAR), not_live);
    assert_eq!(vault.try_preview_redeem_junior(&DOLLAR), not_live);
    assert_eq!(
        vault.try_sync_epoch(),
        Err(Ok(Error::UnderlyingValuationNotLive))
    );
    assert_eq!(
        vault.try_preview_sync_epoch(),
        Err(Ok(Error::UnderlyingValuationNotLive))
    );

    let state = vault.tranche_state();
    assert_eq!(state.underlying_status, status);
    assert!(!state.mint_senior_allowed && !state.redeem_junior_allowed);

    // Both tokens keep moving, by every route.
    let to = world.user();
    let balance = vault.balance(alice);
    vault.transfer(alice, &to, &USD);
    vault.transfer_shares(alice, &to, &DOLLAR);
    vault.approve(alice, bob, &USD, &(world.env.ledger().sequence() + 10));
    vault.transfer_from(bob, alice, &to, &USD);
    assert_eq!(vault.balance(&to), 3 * USD);
    vault.transfer_all_shares(&to, alice);
    assert_eq!(vault.balance(alice), balance);
    world.xbasket.transfer(bob, &to, &DOLLAR);
    world.xbasket.transfer(&to, bob, &DOLLAR);
}

#[test]
fn a_tripped_breaker_holds_junior_until_the_crash_is_confirmed() {
    let holders = holders();
    let world = &holders.world;
    world.shock_equities(-2_500);
    world.eusd.sync_rebase();
    assert_eq!(
        world.eusd.valuation_status(),
        EusdStatus::CircuitBreakerTripped
    );
    // Valuation is frozen too, so no balance moves yet.
    assert_eq!(world.vault.balance(&holders.alice), 10 * USD);
    assert_eq!(world.vault.tranche_state().total_nav_usd, 165 * USD);
    assert_only_senior_can_leave(&holders, ValuationStatus::CircuitBreakerTripped);

    world.advance(CONFIRM_DELAY_SECS);
    assert_only_senior_can_leave(&holders, ValuationStatus::CircuitBreakerTripped);
    world.eusd.sync_rebase();
    assert_eq!(world.eusd.valuation_status(), EusdStatus::Live);
    assert_eq!(world.vault.sync_epoch(), EpochOutcome::Buffered);
    world
        .vault
        .redeem_senior_all(&holders.alice, &holders.alice, &0);
}

#[test]
fn a_partial_valuation_holds_junior_until_the_feed_returns() {
    let holders = holders();
    let world = &holders.world;
    let feed = world.lose_a_feed();
    assert_only_senior_can_leave(&holders, ValuationStatus::Partial);

    world.eusd.update_asset_oracle(&feed);
    world.settle();
    world.vault.mint_senior(&holders.alice, &DOLLAR, &0);
    world.vault.mint_junior(&holders.bob, &DOLLAR, &0);
}

#[test]
fn an_admin_confirmed_crash_reopens_the_pool_at_the_new_price() {
    let holders = holders();
    let world = &holders.world;
    world.shock_equities(-2_500);
    world.eusd.sync_rebase();
    let pending = world.eusd.pending_snapshot().unwrap().new_nav;
    world.eusd.confirm_pending_snapshot(&pending);
    assert_eq!(world.vault.sync_epoch(), EpochOutcome::Buffered);
    assert_eq!(world.vault.balance(&holders.alice), 10 * USD);
    assert_eq!(world.vault.tranche_state().cr_bps, 13_500);
}

/// Leaves by every route, and returns what each paid.
fn redeem_every_way(holders: &Holders) -> [i128; 3] {
    let Holders { world, alice, .. } = holders;
    let vault = &world.vault;
    let before = world.weusd.balance(alice);
    let paid = [
        vault.redeem_senior(alice, &DOLLAR, alice, &0),
        vault.redeem_senior_amount(alice, &(2 * USD), alice, &0),
        vault.redeem_senior_all(alice, alice, &0),
    ];
    assert_eq!(
        world.weusd.balance(alice) - before,
        paid.iter().sum::<i128>()
    );
    assert_eq!(vault.balance(alice), 0);
    paid
}

#[test]
fn senior_leaves_at_the_accepted_price_whatever_the_status() {
    let calm = holders();
    // A gain first, so one weUSD is not simply one dollar.
    calm.world.move_equities(500);
    calm.world.vault.sync_epoch();
    let expected = redeem_every_way(&calm);

    for status in [EusdStatus::CircuitBreakerTripped, EusdStatus::Partial] {
        let holders = holders();
        let world = &holders.world;
        world.move_equities(500);
        world.vault.sync_epoch();
        if status == EusdStatus::Partial {
            world.lose_a_feed();
        } else {
            world.shock_equities(-2_500);
            world.eusd.sync_rebase();
        }
        assert_eq!(world.eusd.valuation_status(), status);
        assert_eq!(redeem_every_way(&holders), expected);
        // Bob still waits, although the collateral ratio only went up.
        assert_eq!(
            world
                .vault
                .try_redeem_junior(&holders.bob, &DOLLAR, &holders.bob, &0),
            Err(Ok(Error::UnderlyingValuationNotLive))
        );
        assert!(!world.vault.tranche_state().redeem_junior_allowed);
    }
}

/// An issuer can overflow eUSD's valuation by flooding the basket with its own
/// token. That trips the breaker, so sUSD still leaves at the accepted price, all
/// the way back to the basket's tokens.
#[test]
fn senior_leaves_a_vault_flooded_by_an_issuer() {
    let setup = || {
        // Native, so that this runs against the eUSD source beside it.
        let world = World::build(demo_basket(), Wasm::None);
        world.seed(100 * DOLLAR, 50 * DOLLAR);
        let bob = world.junior_holder(5 * DOLLAR);
        let alice = world.senior_holder(10 * DOLLAR);
        Holders { world, alice, bob }
    };
    let expected = redeem_every_way(&setup());

    let holders = setup();
    let Holders { world, alice, bob } = &holders;
    let (usdc, aapl) = (&world.tokens[0], &world.tokens[3]);
    let held = aapl.balance(&world.eusd.address);
    aapl.faucet_mint(&world.eusd.address, &(i128::MAX - held));
    assert_eq!(world.eusd.sync_rebase(), SyncOutcome::Tripped);
    assert_eq!(redeem_every_way(&holders), expected);
    assert_eq!(
        world.vault.try_redeem_junior(bob, &DOLLAR, bob, &0),
        Err(Ok(Error::UnderlyingValuationNotLive))
    );

    let shares = world.weusd.balance(alice);
    world.weusd.unwrap(alice, &shares);
    let min_out = vec![&world.env, 1, 1, 1, 1, 1];
    world.eusd.redeem_shares(alice, &shares, alice, &min_out);
    assert!(usdc.balance(alice) > 0);
}

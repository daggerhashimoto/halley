//! Three counterexamples of `Elastic/Tranche/Limits.lean`, run against the real contracts.
use super::common::*;
use crate::{EpochOutcome, Error, SENIOR_YIELD_SHARE_BPS};
use elastic_vault::SyncOutcome;
use soroban_sdk::Address;

/// $100 of sUSD and $50 of xBASKET, all of it locked, and Bob's $50 of xBASKET.
fn world_with_bob() -> (World, Address) {
    let world = World::build(demo_basket(), Wasm::None);
    world.seed(100 * DOLLAR, 50 * DOLLAR);
    let bob = world.junior_holder(50 * DOLLAR);
    (world, bob)
}

/// Alice holds $65 of sUSD and Bob leaves or stays; then weUSD rises 3% and an epoch runs.
fn after_a_rise(bob_leaves: bool) -> (World, Address) {
    let (world, bob) = world_with_bob();
    let alice = world.senior_holder(65 * DOLLAR);
    if bob_leaves {
        let all = world.xbasket.balance(&bob);
        world.vault.redeem_junior(&bob, &all, &bob, &0);
        assert_eq!(world.vault.tranche_state().cr_bps, 13_030);
    }
    world.move_equities(750);
    world.vault.sync_epoch();
    assert_eq!(world.vault.tranche_state().current_weusd_rate, 10_300_000);
    (world, alice)
}

/// sUSD's part of the rise since it was last paid.
fn unpaid_gain(world: &World) -> i128 {
    let state = world.vault.tranche_state();
    let rise = (state.current_weusd_rate - state.hwm_rate).max(0);
    state.senior_nav_usd * rise * i128::from(SENIOR_YIELD_SHARE_BPS) / (state.hwm_rate * 10_000)
}

/// `thin_collateral_withholds_a_payout`: Bob's exit costs sUSD $2.97, $1.17 of it Alice's.
#[test]
fn thin_collateral_withholds_a_payout() {
    for (bob_leaves, paid, alice_gets) in [(true, 0, 65 * USD), (false, 29_700_000, 661_700_000)] {
        let (world, alice) = after_a_rise(bob_leaves);
        let vault = &world.vault;
        assert_eq!(vault.tranche_state().senior_nav_usd, 165 * USD + paid);
        assert_eq!(unpaid_gain(&world), 29_700_000 - paid);
        let owes = vault.try_preview_mint_senior(&DOLLAR) == Err(Ok(Error::SeniorYieldOwed));
        assert_eq!(owes, bob_leaves);

        world.oracle.demo_reset(&world.admin);
        world.settle();
        assert_eq!(vault.sync_epoch(), EpochOutcome::Buffered);
        let fallen = vault.tranche_state();
        assert_eq!(fallen.current_weusd_rate, USD);
        assert_eq!(fallen.senior_nav_usd, 165 * USD + paid);
        assert!(fallen.mint_senior_allowed); // nothing is owed any more
        vault.redeem_senior_all(&alice, &alice, &0);
        assert_eq!(world.weusd_value(&alice), alice_gets);
    }
}

/// `an_xbasket_buyer_pays_for_an_older_gain`: 5.17% if it is unpaid, two stroops if it is paid.
#[test]
fn an_xbasket_buyer_pays_for_an_older_gain() {
    for (bob_leaves, unpaid, eve_gets) in [(true, 29_700_000, 9_767_796), (false, 0, 10_299_998)] {
        let (world, _) = after_a_rise(bob_leaves);
        let eve = world.funded_user(DOLLAR);
        assert_eq!(world.weusd_value(&eve), 10_300_000);
        assert_eq!(unpaid_gain(&world), unpaid);
        let xbasket = world.vault.mint_junior(&eve, &DOLLAR, &0);
        world.vault.redeem_junior(&eve, &xbasket, &eve, &0);
        assert_eq!(world.weusd_value(&eve), eve_gets);
        // Neither the price nor what sUSD is owed has changed.
        assert_eq!(world.vault.tranche_state().current_weusd_rate, 10_300_000);
        assert_eq!(unpaid_gain(&world), unpaid);
    }
}

/// `susd_can_be_bought_before_a_known_fall`: Eve avoids a $2 loss, and Bob bears $1 of it.
#[test]
fn susd_can_be_bought_before_a_known_fall() {
    for (eve_buys, eve_has, eve_worth, bob_worth) in [
        (true, 520_833_333_333_333, 50 * USD - 1, 45 * USD),
        (false, 50 * DOLLAR, 48 * USD, 46 * USD),
    ] {
        let (world, bob) = world_with_bob();
        let eve = world.funded_user(50 * DOLLAR);
        world.shock_equities(-1_000);
        assert_eq!(world.vault.tranche_state().current_weusd_rate, USD);
        if eve_buys {
            world.vault.mint_senior(&eve, &(50 * DOLLAR), &0);
        }
        assert_eq!(world.eusd.sync_rebase(), SyncOutcome::Applied);
        assert_eq!(world.vault.tranche_state().current_weusd_rate, 9_600_000);
        if eve_buys {
            world.vault.redeem_senior_all(&eve, &eve, &0);
        }
        assert_eq!(world.weusd.balance(&eve), eve_has);
        assert_eq!(world.weusd_value(&eve), eve_worth);
        assert_eq!(world.junior_value(&bob), bob_worth);
    }
}

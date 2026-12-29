//! What xBASKET and newcomers can and cannot do to sUSD, shown on the real contracts. Two tests are
//! counterexamples of `Elastic/Tranche/Limits.lean` and bear their names.
use super::common::*;
use crate::{EpochOutcome, Error};
use elastic_vault::SyncOutcome;
use soroban_sdk::Address;

/// $100 of sUSD and $50 of xBASKET, all of it locked, and Bob's $50 of xBASKET.
fn world_with_bob() -> (World, Address) {
    let world = World::build(demo_basket(), Wasm::None);
    world.seed(100 * DOLLAR, 50 * DOLLAR);
    let bob = world.junior_holder(50 * DOLLAR);
    (world, bob)
}

/// Alice holds $65 of sUSD, and Bob stays or redeems all he can. Then weUSD rises 3%.
fn after_a_rise(bob_leaves: bool) -> (World, Address) {
    let (world, bob) = world_with_bob();
    let alice = world.senior_holder(65 * DOLLAR);
    if bob_leaves {
        leave_down_to_the_limit(&world, &bob);
    }
    world.move_equities(750);
    assert_eq!(world.vault.tranche_state().current_weusd_rate, 10_300_000);
    (world, alice)
}

/// Behind $165 of sUSD, 135% is $222.75. Bob may take the $42.25 above that and not a stroop more.
fn leave_down_to_the_limit(world: &World, bob: &Address) {
    let (vault, most) = (&world.vault, 169 * DOLLAR / 4);
    let all = world.xbasket.balance(bob);
    assert_eq!(all, 50 * DOLLAR); // which would leave 130.3%
    for refused in [all, most + 1_000_000] {
        let result = vault.try_redeem_junior(bob, &refused, bob, &0);
        assert_eq!(result, Err(Ok(Error::CollateralRatioTooLow)));
    }
    assert_eq!(vault.redeem_junior(bob, &most, bob, &0), most);
    let state = vault.tranche_state();
    assert_eq!((state.cr_bps, state.total_nav_usd), (13_500, 2_227_500_000));
}

/// Whatever Bob does, an epoch pays the whole $2.97 that the rise earns sUSD, and a fall leaves
/// Alice her part of it: $1.17.
#[test]
fn leaving_xbasket_cannot_hold_back_a_payout() {
    for bob_leaves in [true, false] {
        let (world, alice) = after_a_rise(bob_leaves);
        let vault = &world.vault;
        assert_eq!(vault.sync_epoch(), EpochOutcome::PositiveRebase);
        let paid = vault.tranche_state();
        assert_eq!(paid.senior_nav_usd, 165 * USD + 29_700_000);
        assert_eq!(paid.hwm_rate, paid.current_weusd_rate);

        world.oracle.demo_reset(&world.admin);
        world.settle();
        assert_eq!(vault.sync_epoch(), EpochOutcome::Buffered);
        let fallen = vault.tranche_state();
        assert_eq!(fallen.current_weusd_rate, USD);
        assert_eq!(fallen.senior_nav_usd, paid.senior_nav_usd);
        vault.redeem_senior_all(&alice, &alice, &0);
        assert_eq!(world.weusd_value(&alice), 661_700_000);
    }
}

/// Eve deposits one weUSD ($1.03) right after the rise and leaves at once, two stroops short.
#[test]
fn an_xbasket_buyer_does_not_pay_for_an_older_gain() {
    for (bob_leaves, epoch_first) in [(true, false), (true, true), (false, false), (false, true)] {
        let (world, _) = after_a_rise(bob_leaves);
        let vault = &world.vault;
        if epoch_first {
            vault.sync_epoch();
        }
        let eve = world.funded_user(DOLLAR);
        assert_eq!(world.weusd_value(&eve), 10_300_000);
        let xbasket = vault.mint_junior(&eve, &DOLLAR, &0);
        vault.redeem_junior(&eve, &xbasket, &eve, &0);
        assert_eq!(world.weusd_value(&eve), 10_299_998);
        assert_eq!(vault.tranche_state().senior_nav_usd, 165 * USD + 29_700_000);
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

/// `xbasket_can_be_locked_in`: at exactly 135%, and after a 1% fall from there, Bob cannot redeem
/// even a millionth of a dollar of his xBASKET. Alice can redeem all her sUSD.
#[test]
fn xbasket_can_be_locked_in() {
    let world = World::build(demo_basket(), Wasm::None);
    world.seed(100 * DOLLAR, 50 * DOLLAR);
    let bob = world.junior_holder(20 * DOLLAR);
    let alice = world.senior_holder(100 * DOLLAR);
    let vault = &world.vault;
    assert_eq!(vault.tranche_state().cr_bps, 13_500);
    let locked_in = || {
        assert!(!vault.tranche_state().redeem_junior_allowed);
        for xbasket in [20 * DOLLAR, DOLLAR, DOLLAR / 100, DOLLAR / 1_000_000] {
            let result = vault.try_redeem_junior(&bob, &xbasket, &bob, &0);
            assert_eq!(result, Err(Ok(Error::CollateralRatioTooLow)));
        }
    };
    locked_in();

    world.move_equities(-250);
    let fallen = vault.tranche_state();
    assert_eq!(fallen.current_weusd_rate, 9_900_000);
    assert_eq!(fallen.cr_bps, 13_365);
    assert_eq!(world.junior_value(&bob), 192_285_714);
    locked_in();
    vault.redeem_senior_all(&alice, &alice, &0);
    assert_eq!(world.weusd_value(&alice), 100 * USD - 1);
}

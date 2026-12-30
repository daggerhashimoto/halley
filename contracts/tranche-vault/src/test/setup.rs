//! Deployment, wiring and the locked seed.

use soroban_sdk::{
    testutils::{MockAuth, MockAuthInvoke},
    IntoVal,
};
use xbasket_token::XBasketToken;

use super::common::*;
use super::scripted::ScriptedWorld;
use crate::{
    Error, TrancheVault, TrancheVaultClient, ValuationStatus, MIN_SEED_SENIOR_USD,
    SHARES_PER_STROOP,
};

#[test]
fn the_constructor_pins_every_address() {
    let world = World::unseeded();
    let vault = &world.vault;
    assert_eq!(vault.admin(), world.admin);
    assert_eq!(vault.weusd(), world.weusd.address);
    assert_eq!(vault.eusd(), world.eusd.address);
    assert_eq!(vault.xbasket(), world.xbasket.address);
    assert_eq!(world.xbasket.vault(), vault.address);
}

#[test]
fn initialize_splits_the_seed_and_locks_it() {
    let world = World::unseeded();
    world.fund(&world.admin, 125 * DOLLAR);
    let locked = world.vault.initialize(&(100 * DOLLAR), &(25 * DOLLAR));
    let expected = (100 * USD * SHARES_PER_STROOP, 25 * USD * SHARES_PER_STROOP);
    assert_eq!(locked, expected);
    assert_eq!(world.weusd.balance(&world.admin), 0);

    let state = world.vault.tranche_state();
    assert_eq!(state.weusd_balance, 125 * DOLLAR);
    assert_eq!(state.total_nav_usd, 125 * USD);
    assert_eq!(state.senior_nav_usd, 100 * USD);
    assert_eq!(state.eff_senior_nav_usd, 100 * USD);
    assert_eq!(state.junior_nav_usd, 25 * USD);
    assert_eq!(state.total_senior_shares, expected.0);
    assert_eq!(state.total_junior_shares, expected.1);
    assert_eq!(state.cr_bps, 12_500);
    assert_eq!(state.junior_leverage_bps, 50_000);
    assert_eq!(state.hwm_rate, USD);
    assert_eq!(state.current_weusd_rate, USD);
    assert_eq!(state.last_epoch_ts, NOW);
    assert_eq!(state.underlying_status, ValuationStatus::Live);
    assert_eq!(state.underlying_min_obs_ts, NOW);
    assert!(state.mint_senior_allowed && state.redeem_junior_allowed);

    assert_eq!(world.vault.locked_seed_shares(), expected.0);
    assert_eq!(world.vault.total_senior_shares(), expected.0);
    assert_eq!(world.vault.total_supply(), 100 * USD);
    assert_eq!(world.xbasket.balance(&world.vault.address), expected.1);
    // The senior seed belongs to no address at all.
    assert_eq!(world.vault.shares_of(&world.vault.address), 0);
    assert_eq!(world.vault.shares_of(&world.admin), 0);
}

#[test]
fn initialize_runs_once() {
    let world = World::new();
    world.fund(&world.admin, 150 * DOLLAR);
    assert_eq!(
        world.vault.try_initialize(&(100 * DOLLAR), &(50 * DOLLAR)),
        Err(Ok(Error::AlreadyInitialized))
    );
}

#[test]
fn initialize_needs_the_admin() {
    let world = World::unseeded();
    world.fund(&world.admin, 150 * DOLLAR);
    world.env.set_auths(&[]);
    assert!(world
        .vault
        .try_initialize(&(100 * DOLLAR), &(50 * DOLLAR))
        .is_err());
}

#[test]
fn initialize_rejects_bad_seeds() {
    let world = World::unseeded();
    world.fund(&world.admin, 1_000 * DOLLAR);
    let attempt = |senior: i128, junior: i128| world.vault.try_initialize(&senior, &junior);

    for (senior, junior) in [(0, DOLLAR), (DOLLAR, 0), (-1, DOLLAR), (DOLLAR, i128::MIN)] {
        assert_eq!(attempt(senior, junior), Err(Ok(Error::InvalidAmount)));
    }
    assert_eq!(attempt(i128::MAX, 1), Err(Ok(Error::MathOverflow)));
    // Just under $50 of senior, then exactly $50.
    let min_seed = MIN_SEED_SENIOR_USD * SHARES_PER_STROOP;
    assert_eq!(
        attempt(min_seed - SHARES_PER_STROOP, 50 * DOLLAR),
        Err(Ok(Error::SeedTooSmall))
    );
    // Just under 115%, then exactly 115%: $7.50 behind $50.
    let junior = 15 * DOLLAR / 2;
    assert_eq!(
        attempt(min_seed, junior - SHARES_PER_STROOP),
        Err(Ok(Error::CollateralRatioTooLow))
    );
    assert_eq!(world.weusd.balance(&world.admin), 1_000 * DOLLAR);
    attempt(min_seed, junior).unwrap().unwrap();
    assert_eq!(world.vault.tranche_state().cr_bps, 11_500);
}

#[test]
fn initialize_waits_for_a_live_valuation() {
    let world = World::unseeded();
    world.fund(&world.admin, 150 * DOLLAR);
    let attempt = || world.vault.try_initialize(&(100 * DOLLAR), &(50 * DOLLAR));
    let not_live = Err(Ok(Error::UnderlyingValuationNotLive));

    let feed = world.lose_a_feed();
    assert_eq!(attempt(), not_live);
    world.eusd.update_asset_oracle(&feed);
    world.shock_equities(-2_500);
    world.eusd.sync_rebase();
    assert_eq!(attempt(), not_live);
    world.settle();
    attempt().unwrap().unwrap();
}

#[test]
fn weusd_sent_ahead_of_initialize_is_split_like_the_seed() {
    let world = World::unseeded();
    world.fund(&world.admin, 180 * DOLLAR);
    world
        .weusd
        .transfer(&world.admin, &world.vault.address, &(30 * DOLLAR));
    world.vault.initialize(&(100 * DOLLAR), &(50 * DOLLAR));
    let state = world.vault.tranche_state();
    assert_eq!(state.senior_nav_usd, 120 * USD);
    assert_eq!(state.junior_nav_usd, 60 * USD);
    assert_eq!(state.weusd_balance, 180 * DOLLAR);
}

#[test]
fn an_xbasket_pinned_to_another_vault_cannot_be_used() {
    let world = World::unseeded();
    let elsewhere = world.user();
    let foreign = world.env.register(XBasketToken, (&elsewhere,));
    let args = (&world.admin, &world.weusd.address, &foreign);
    let vault = world.env.register(TrancheVault, args);
    let vault = TrancheVaultClient::new(&world.env, &vault);
    world.fund(&world.admin, 150 * DOLLAR);
    // The admin really signs, so only the xBASKET pin can stop this.
    let transfer = MockAuthInvoke {
        contract: &world.weusd.address,
        fn_name: "transfer",
        args: (&world.admin, &vault.address, 150 * DOLLAR).into_val(&world.env),
        sub_invokes: &[],
    };
    world.env.mock_auths(&[MockAuth {
        address: &world.admin,
        invoke: &MockAuthInvoke {
            contract: &vault.address,
            fn_name: "initialize",
            args: (100 * DOLLAR, 50 * DOLLAR).into_val(&world.env),
            sub_invokes: &[transfer],
        },
    }]);
    assert!(vault
        .try_initialize(&(100 * DOLLAR), &(50 * DOLLAR))
        .is_err());
    assert_eq!(world.weusd.balance(&world.admin), 150 * DOLLAR);
}

#[test]
fn nothing_works_before_initialize() {
    let world = World::unseeded();
    let user = world.funded_user(DOLLAR);
    let vault = &world.vault;
    let uninitialized = Err(Ok(Error::NotInitialized));
    assert_eq!(vault.try_mint_senior(&user, &DOLLAR, &0), uninitialized);
    assert_eq!(vault.try_mint_junior(&user, &DOLLAR, &0), uninitialized);
    assert_eq!(vault.try_redeem_senior(&user, &1, &user, &0), uninitialized);
    assert_eq!(vault.try_redeem_junior(&user, &1, &user, &0), uninitialized);
    assert_eq!(vault.try_total_supply(), Err(Ok(Error::NotInitialized)));
    assert!(vault.try_sync_epoch().is_err());
    assert!(vault.try_tranche_state().is_err());
    assert_eq!(vault.balance(&user), 0);
    assert_eq!(vault.locked_seed_shares(), 0);
}

/// Every route out for the locked seed needs the vault's own signature, which
/// no outside caller can produce.
#[test]
fn nobody_can_spend_the_locked_seed() {
    let world = World::new();
    let thief = world.user();
    let vault = &world.vault;
    let own = &vault.address;
    world.env.set_auths(&[]);
    assert!(vault.try_redeem_junior(own, &DOLLAR, &thief, &0).is_err());
    assert!(world.xbasket.try_transfer(own, &thief, &DOLLAR).is_err());
    assert!(world
        .xbasket
        .try_approve(own, &thief, &DOLLAR, &2_000)
        .is_err());

    // Even with every signature granted, there are no senior shares to take.
    world.env.mock_all_auths();
    for owner in [own, &world.admin, &thief] {
        assert_eq!(
            vault.try_redeem_senior(owner, &1, &thief, &0),
            Err(Ok(Error::InsufficientShares))
        );
        assert_eq!(
            vault.try_transfer_shares(owner, &thief, &1),
            Err(Ok(Error::InsufficientShares))
        );
    }
}

#[test]
fn everyone_can_leave_and_the_seed_stays_whole() {
    let world = World::new();
    let senior = world.senior_holder(40 * DOLLAR);
    let junior = world.junior_holder(30 * DOLLAR);
    world.vault.redeem_senior_all(&senior, &senior, &0);
    let xbasket = world.xbasket.balance(&junior);
    world.vault.redeem_junior(&junior, &xbasket, &junior, &0);

    let state = world.vault.tranche_state();
    assert_eq!(state.total_senior_shares, world.vault.locked_seed_shares());
    assert_eq!(state.senior_nav_usd, 100 * USD);
    assert_eq!(state.junior_nav_usd, 50 * USD);
    assert_eq!(world.weusd.balance(&senior), 40 * DOLLAR);
    assert_eq!(world.weusd.balance(&junior), 30 * DOLLAR);
}

#[test]
fn collateral_that_arrives_short_is_rejected() {
    let world = ScriptedWorld::new(USD, DOLLAR);
    world.weusd.faucet(&world.admin, &(300 * DOLLAR));
    let user = world.funded_user(10 * DOLLAR);
    let seed = || world.vault.try_initialize(&(100 * DOLLAR), &(50 * DOLLAR));
    let mismatch = Err(Ok(Error::TransferMismatch));

    world.weusd.set_skim(&1);
    assert_eq!(seed(), Err(Ok(Error::TransferMismatch)));
    world.weusd.set_skim(&0);
    seed().unwrap().unwrap();
    world.weusd.set_skim(&1);
    assert_eq!(world.vault.try_mint_senior(&user, &DOLLAR, &0), mismatch);
    assert_eq!(world.vault.try_mint_junior(&user, &DOLLAR, &0), mismatch);
    assert_eq!(world.weusd.balance(&user), 10 * DOLLAR);
}

#[test]
fn worthless_collateral_cannot_seed_a_vault() {
    let world = ScriptedWorld::new(0, DOLLAR);
    world.weusd.faucet(&world.admin, &(150 * DOLLAR));
    assert_eq!(
        world.vault.try_initialize(&(100 * DOLLAR), &(50 * DOLLAR)),
        Err(Ok(Error::SeedTooSmall))
    );
    // Worth $50 in bulk, yet one whole weUSD rounds to nothing.
    let raw = 1_000_000 * DOLLAR * DOLLAR / 10;
    let world = ScriptedWorld::new(MIN_SEED_SENIOR_USD, raw);
    world.weusd.faucet(&world.admin, &(2 * raw));
    assert_eq!(
        world.vault.try_initialize(&raw, &raw),
        Err(Ok(Error::ZeroNav))
    );
}

#[test]
fn metadata_and_yield_share_can_be_configured_before_initialize() {
    let world = ScriptedWorld::new(USD, DOLLAR);
    let env = &world.env;
    world.weusd.faucet(&world.admin, &(125 * DOLLAR));

    assert_eq!(
        world.vault.name(),
        soroban_sdk::String::from_str(env, "Senior Elastic USD")
    );
    assert_eq!(
        world.vault.symbol(),
        soroban_sdk::String::from_str(env, "sUSD")
    );
    assert_eq!(world.vault.senior_yield_share_bps(), 6_500);

    let empty = soroban_sdk::String::from_str(env, "");
    let s_name = soroban_sdk::String::from_str(env, "Halley Omnichain Senior Yield");
    let s_sym = soroban_sdk::String::from_str(env, "syUSD");
    let j_name = soroban_sdk::String::from_str(env, "Halley Omnichain Junior Yield");
    let j_sym = soroban_sdk::String::from_str(env, "xYIELD");

    assert_eq!(
        world.vault.try_set_metadata(&empty, &s_sym),
        Err(Ok(Error::InvalidMetadata))
    );
    assert_eq!(
        world.vault.try_set_junior_metadata(&j_name, &empty),
        Err(Ok(Error::InvalidMetadata))
    );
    assert_eq!(
        world.vault.try_set_senior_yield_share_bps(&0),
        Err(Ok(Error::InvalidYieldShare))
    );
    assert_eq!(
        world.vault.try_set_senior_yield_share_bps(&10_001),
        Err(Ok(Error::InvalidYieldShare))
    );

    world.vault.set_metadata(&s_name, &s_sym);
    world.vault.set_junior_metadata(&j_name, &j_sym);
    world.vault.set_senior_yield_share_bps(&7_500);

    assert_eq!(world.vault.name(), s_name);
    assert_eq!(world.vault.symbol(), s_sym);
    assert_eq!(world.xbasket.name(), j_name);
    assert_eq!(world.xbasket.symbol(), j_sym);
    assert_eq!(world.vault.senior_yield_share_bps(), 7_500);

    world.vault.initialize(&(100 * DOLLAR), &(25 * DOLLAR));

    // Frozen after initialize.
    assert_eq!(
        world.vault.try_set_metadata(&s_name, &s_sym),
        Err(Ok(Error::AlreadyInitialized))
    );
    assert_eq!(
        world.vault.try_set_junior_metadata(&j_name, &j_sym),
        Err(Ok(Error::AlreadyInitialized))
    );
    assert_eq!(
        world.vault.try_set_senior_yield_share_bps(&8_000),
        Err(Ok(Error::AlreadyInitialized))
    );

    // +10% collateral appreciation pays exact 75% to senior ($100 -> $107.50)
    // and leaves the rest ($137.50 - $107.50 = $30.00, i.e. +20%!) to junior.
    world.weusd.set_price(&(11 * USD / 10), &DOLLAR);
    assert_eq!(
        world.vault.sync_epoch(),
        crate::EpochOutcome::PositiveRebase
    );
    let state = world.vault.tranche_state();
    assert_eq!(state.senior_nav_usd, 1075 * USD / 10);
    assert_eq!(state.junior_nav_usd, 30 * USD);
}

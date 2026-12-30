//! weUSD against the real vault.

use soroban_sdk::{
    testutils::{AuthorizedFunction, AuthorizedInvocation, MuxedAddress as _},
    IntoVal, MuxedAddress, Symbol,
};

use super::common::*;
use crate::SyncOutcome;

fn assert_solvent(world: &World) {
    assert!(world.vault.shares_of(&world.weusd.address) >= world.weusd.total_supply());
}

#[test]
fn wrapping_is_one_for_one_in_shares() {
    let world = World::new();
    let user = world.holder(10 * DOLLAR_OF_SHARES);
    let weusd = &world.weusd;
    assert_eq!(weusd.decimals(), 13);
    assert_eq!(weusd.asset(), world.vault.address);

    let wrapped = 3 * DOLLAR_OF_SHARES + 1;
    assert_eq!(weusd.wrap_shares(&user, &wrapped), wrapped);
    assert_eq!(weusd.balance(&user), wrapped);
    assert_eq!(weusd.total_supply(), wrapped);
    assert_eq!(world.vault.shares_of(&weusd.address), wrapped);
    assert_eq!(
        world.vault.shares_of(&user),
        10 * DOLLAR_OF_SHARES - wrapped
    );

    assert_eq!(weusd.unwrap(&user, &wrapped), wrapped);
    assert_eq!(weusd.total_supply(), 0);
    assert_eq!(world.vault.shares_of(&user), 10 * DOLLAR_OF_SHARES);
}

#[test]
fn wrapping_takes_one_signature_and_no_allowance() {
    let world = World::new();
    let user = world.holder(DOLLAR_OF_SHARES);
    let env = &world.env;
    world.weusd.wrap_shares(&user, &DOLLAR_OF_SHARES);

    let call = |contract, function: &str, args| {
        AuthorizedFunction::Contract((contract, Symbol::new(env, function), args))
    };
    let nested = AuthorizedInvocation {
        function: call(
            world.vault.address.clone(),
            "transfer_shares",
            (&user, &world.weusd.address, DOLLAR_OF_SHARES).into_val(env),
        ),
        sub_invocations: std::vec![],
    };
    let signed = AuthorizedInvocation {
        function: call(
            world.weusd.address.clone(),
            "wrap_shares",
            (&user, DOLLAR_OF_SHARES).into_val(env),
        ),
        sub_invocations: std::vec![nested],
    };
    assert_eq!(env.auths(), std::vec![(user.clone(), signed)]);
    assert_eq!(world.vault.allowance(&user, &world.weusd.address), 0);
}

#[test]
fn rebases_change_the_value_of_weusd_but_never_its_balances() {
    let world = World::new();
    let user = world.holder(100 * DOLLAR_OF_SHARES);
    let weusd = &world.weusd;
    let wrapped = 40 * DOLLAR_OF_SHARES + 7;
    weusd.wrap_shares(&user, &wrapped);

    // Every asset moves together: +10%, +10%, then -15% of NAV.
    for index in 0..world.specs.len() {
        world.vault.update_asset_oracle(&crate::AssetConfig {
            max_deviation_bps: 1_500,
            ..world.config(index)
        });
    }
    let mut expected_nav = 200 * USD;
    for percent in [110, 110, 85] {
        world.advance(60);
        for index in 0..world.specs.len() {
            world.scale_price(index, percent, 100);
        }
        assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
        expected_nav = expected_nav * percent / 100;
        world.assert_live(expected_nav);

        assert_eq!(weusd.balance(&user), wrapped);
        assert_eq!(weusd.total_supply(), wrapped);
        assert_eq!(world.vault.shares_of(&weusd.address), wrapped);
        assert_eq!(
            weusd.total_assets(),
            world.vault.assets_from_shares(&wrapped)
        );
        assert_solvent(&world);
    }
    assert_eq!(weusd.convert_to_assets(&DOLLAR_OF_SHARES), 10_285_000);

    weusd.unwrap(&user, &wrapped);
    assert_eq!(world.vault.shares_of(&user), 100 * DOLLAR_OF_SHARES);
}

#[test]
fn stray_share_donations_do_not_affect_wrapped_value() {
    let world = World::new();
    let user = world.holder(100 * DOLLAR_OF_SHARES);
    let weusd = &world.weusd;
    weusd.wrap_shares(&user, &(10 * DOLLAR_OF_SHARES));
    let assets = weusd.total_assets();
    let rate = weusd.convert_to_assets(&DOLLAR_OF_SHARES);

    let stray = 50 * DOLLAR_OF_SHARES;
    world.vault.transfer_shares(&user, &weusd.address, &stray);
    assert_eq!(weusd.total_assets(), assets);
    assert_eq!(weusd.convert_to_assets(&DOLLAR_OF_SHARES), rate);
    assert_eq!(weusd.total_supply(), 10 * DOLLAR_OF_SHARES);

    // The surplus cannot be unwrapped by anyone.
    assert!(weusd
        .try_unwrap(&user, &(10 * DOLLAR_OF_SHARES + 1))
        .is_err());
    weusd.unwrap(&user, &(10 * DOLLAR_OF_SHARES));
    assert_eq!(world.vault.shares_of(&weusd.address), stray);
    assert_solvent(&world);
}

#[test]
fn wrapping_by_amount_takes_all_shares_only_for_the_full_balance() {
    let world = World::new();
    assert_eq!(world.sync_with(AAPL, 10_007, 10_000), SyncOutcome::Applied);
    let shares = 32_452_843_000_019;
    let user = world.holder(shares);
    let weusd = &world.weusd;

    let partial = weusd.wrap_amount(&user, &USD);
    assert_eq!(partial, world.vault.shares_from_assets(&USD));
    assert!(world.vault.assets_from_shares(&partial) <= USD);

    let rest = weusd.wrap_amount(&user, &world.vault.balance(&user));
    assert_eq!(world.vault.shares_of(&user), 0);
    assert_eq!(partial + rest, shares);
    assert_eq!(weusd.balance(&user), shares);
}

#[test]
fn bad_amounts_and_missing_balances_are_rejected() {
    let world = World::new();
    let user = world.holder(DOLLAR_OF_SHARES);
    let weusd = &world.weusd;
    for amount in [0, -1, i128::MIN] {
        let invalid = Err(Ok(weusd_wrapper::Error::InvalidAmount));
        assert_eq!(weusd.try_wrap_shares(&user, &amount), invalid);
        assert_eq!(weusd.try_wrap_amount(&user, &amount), invalid);
        assert_eq!(weusd.try_unwrap(&user, &amount), invalid);
    }
    assert!(weusd
        .try_wrap_shares(&user, &(DOLLAR_OF_SHARES + 1))
        .is_err());
    assert!(weusd
        .try_wrap_amount(&user, &(world.vault.balance(&user) + 1))
        .is_err());
    assert!(weusd.try_unwrap(&user, &1).is_err());
    assert_eq!(weusd.total_supply(), 0);
    assert_eq!(world.vault.shares_of(&user), DOLLAR_OF_SHARES);
}

#[test]
fn public_burns_are_disabled() {
    let world = World::new();
    let user = world.holder(DOLLAR_OF_SHARES);
    let spender = world.user();
    let weusd = &world.weusd;
    weusd.wrap_shares(&user, &DOLLAR_OF_SHARES);
    weusd.approve(&user, &spender, &DOLLAR_OF_SHARES, &2_000);

    let disabled = Ok(soroban_sdk::Error::from(weusd_wrapper::Error::UseUnwrap));
    assert_eq!(weusd.try_burn(&user, &1).unwrap_err(), disabled);
    assert_eq!(
        weusd.try_burn_from(&spender, &user, &1).unwrap_err(),
        disabled
    );
    assert_eq!(weusd.total_supply(), DOLLAR_OF_SHARES);
}

#[test]
fn weusd_transfers_are_exact_across_rebases() {
    let world = World::new();
    let user = world.holder(10 * DOLLAR_OF_SHARES);
    let to = MuxedAddress::generate(&world.env).address();
    let weusd = &world.weusd;
    weusd.wrap_shares(&user, &(10 * DOLLAR_OF_SHARES));
    assert_eq!(world.sync_with(NVDA, 10_333, 10_000), SyncOutcome::Applied);

    for amount in [1, 999_983, DOLLAR_OF_SHARES + 1] {
        let before = (weusd.balance(&user), weusd.balance(&to));
        weusd.transfer(&user, &to, &amount);
        assert_eq!(weusd.balance(&user), before.0 - amount);
        assert_eq!(weusd.balance(&to), before.1 + amount);
    }
    let before = weusd.balance(&to);
    weusd.transfer(&user, MuxedAddress::new(to.clone(), 7), &5);
    assert_eq!(weusd.balance(&to), before + 5);

    // A recipient who never touched the vault can unwrap and redeem.
    weusd.unwrap(&to, &weusd.balance(&to));
    world.vault.redeem_all(&to, &to, &world.no_min());
    assert!(world.holdings(&to).iter().all(|&held| held > 0));
}

#[test]
fn wrapper_metadata_can_be_set_once_before_first_wrap() {
    let world = World::new();
    let env = &world.env;
    let weusd = &world.weusd;
    let empty = soroban_sdk::String::from_str(env, "");
    let name = soroban_sdk::String::from_str(env, "Halley Omnichain Yield");
    let symbol = soroban_sdk::String::from_str(env, "hYIELD");

    assert_eq!(
        weusd.name(),
        soroban_sdk::String::from_str(env, "Wrapped Elastic USD")
    );
    assert_eq!(weusd.symbol(), soroban_sdk::String::from_str(env, "weUSD"));
    assert_eq!(
        weusd.try_set_metadata(&empty, &symbol),
        Err(Ok(weusd_wrapper::Error::InvalidMetadata))
    );

    weusd.set_metadata(&name, &symbol);
    assert_eq!(weusd.name(), name);
    assert_eq!(weusd.symbol(), symbol);
    assert_eq!(
        weusd.try_set_metadata(&name, &symbol),
        Err(Ok(weusd_wrapper::Error::MetadataLocked))
    );

    // Even if never explicitly renamed, wrapping permanently locks metadata
    // (including after a full unwrap brings total_supply back to zero).
    let world2 = World::new();
    let user = world2.holder(DOLLAR_OF_SHARES);
    let env2 = &world2.env;
    world2.weusd.wrap_shares(&user, &DOLLAR_OF_SHARES);
    world2.weusd.unwrap(&user, &DOLLAR_OF_SHARES);
    assert_eq!(world2.weusd.total_supply(), 0);
    assert_eq!(
        world2.weusd.try_set_metadata(
            &soroban_sdk::String::from_str(env2, "Late Rename"),
            &soroban_sdk::String::from_str(env2, "LATE"),
        ),
        Err(Ok(weusd_wrapper::Error::MetadataLocked))
    );
}

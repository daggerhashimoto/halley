//! The sUSD SEP-41 surface and share transfers.

use soroban_sdk::{
    map, symbol_short,
    testutils::{Events as _, MuxedAddress as _},
    vec, Address, Event as _, IntoVal, MuxedAddress, String, Symbol, Val, Vec,
};

use super::common::*;
use crate::{events, Error};

/// A pool where one sUSD share is not worth a round number.
fn uneven_world() -> World {
    let world = World::new();
    world.move_equities(737);
    world.vault.sync_epoch();
    world.senior_holder(7_368_787 * 1_299_709);
    world
}

#[test]
fn metadata() {
    let world = World::new();
    let text = |value| String::from_str(&world.env, value);
    assert_eq!(world.vault.decimals(), 7);
    assert_eq!(world.vault.name(), text("Senior Elastic USD"));
    assert_eq!(world.vault.symbol(), text("sUSD"));
}

#[test]
fn sending_the_displayed_balance_moves_every_share() {
    let world = uneven_world();
    let vault = &world.vault;
    for weusd in [DOLLAR + 37, 15_485_863_001, 32_452_843_000_019] {
        let from = world.senior_holder(weusd);
        let to = world.user();
        let shares = vault.shares_of(&from);
        let displayed = vault.balance(&from);
        vault.transfer(&from, &to, &displayed);
        assert_eq!(vault.shares_of(&from), 0);
        assert_eq!(vault.shares_of(&to), shares);
        assert_eq!(vault.balance(&to), displayed);
        assert_eq!(vault.transfer_all_shares(&to, &from), shares);
        assert_eq!(vault.balance(&from), displayed);
    }
}

#[test]
fn a_partial_transfer_conserves_shares_and_credits_at_least_the_amount() {
    let world = uneven_world();
    let vault = &world.vault;
    let from = world.senior_holder(9 * DOLLAR);
    let to = world.user();
    let held = vault.shares_of(&from);
    let total = vault.total_senior_shares();
    for amount in [1, 3, 9_999_991, 2 * USD] {
        let before = vault.balance(&to);
        vault.transfer(&from, &to, &amount);
        assert!((amount..=amount + 1).contains(&(vault.balance(&to) - before)));
    }
    assert_eq!(vault.shares_of(&from) + vault.shares_of(&to), held);
    assert_eq!(vault.total_senior_shares(), total);
}

#[test]
fn over_asking_and_non_positive_amounts_revert() {
    let world = uneven_world();
    let from = world.senior_holder(DOLLAR);
    let to = world.user();
    let vault = &world.vault;
    let (balance, shares) = (vault.balance(&from), vault.shares_of(&from));

    assert_eq!(
        vault.try_transfer(&from, &to, &(balance + 1)).unwrap_err(),
        panicked(Error::InsufficientBalance)
    );
    assert_eq!(
        vault.try_transfer_shares(&from, &to, &(shares + 1)),
        Err(Ok(Error::InsufficientShares))
    );
    vault.approve(&from, &to, &balance, &2_000);
    for amount in [0, -1, i128::MIN] {
        assert_eq!(
            vault.try_transfer(&from, &to, &amount).unwrap_err(),
            panicked(Error::InvalidAmount)
        );
        assert!(vault.try_transfer_from(&to, &from, &to, &amount).is_err());
        assert_eq!(
            vault.try_transfer_shares(&from, &to, &amount),
            Err(Ok(Error::InvalidAmount))
        );
    }
    let invalid = Err(Ok(Error::InvalidAmount));
    assert_eq!(vault.try_assets_from_shares(&-1), invalid);
    assert_eq!(vault.try_shares_from_assets(&-1), invalid);
    assert_eq!(vault.try_transfer_all_shares(&to, &from), invalid);
    assert_eq!(vault.shares_of(&from), shares);
    assert_eq!(vault.allowance(&from, &to), balance);
}

#[test]
fn self_transfers_validate_but_change_nothing() {
    let world = uneven_world();
    let funded = world.senior_holder(DOLLAR);
    // Only Stellar account (G...) addresses can carry a muxed ID.
    let user = MuxedAddress::generate(&world.env).address();
    let vault = &world.vault;
    let shares = vault.transfer_all_shares(&funded, &user);
    let balance = vault.balance(&user);

    vault.transfer(&user, &user, &balance);
    vault.transfer(&user, &user, &1);
    vault.transfer(&user, MuxedAddress::new(user.clone(), 5), &1);
    vault.transfer_shares(&user, &user, &shares);
    vault.transfer_all_shares(&user, &user);
    assert_eq!(vault.shares_of(&user), shares);

    assert!(vault.try_transfer(&user, &user, &(balance + 1)).is_err());
    assert!(vault
        .try_transfer_shares(&user, &user, &(shares + 1))
        .is_err());
    assert_eq!(vault.shares_of(&user), shares);
}

#[test]
fn public_burns_are_disabled() {
    let world = World::new();
    let user = world.senior_holder(DOLLAR);
    let spender = world.user();
    let vault = &world.vault;
    vault.approve(&user, &spender, &USD, &2_000);
    assert_eq!(
        vault.try_burn(&user, &1).unwrap_err(),
        panicked(Error::UseRedeem)
    );
    assert_eq!(
        vault.try_burn_from(&spender, &user, &1).unwrap_err(),
        panicked(Error::UseRedeem)
    );
    assert_eq!(vault.shares_of(&user), DOLLAR);

    let junior = world.junior_holder(DOLLAR);
    world.xbasket.approve(&junior, &spender, &DOLLAR, &2_000);
    let disabled = panicked(xbasket_token::Error::UseRedeem);
    assert_eq!(world.xbasket.try_burn(&junior, &1).unwrap_err(), disabled);
    assert_eq!(
        world
            .xbasket
            .try_burn_from(&spender, &junior, &1)
            .unwrap_err(),
        disabled
    );
    assert_eq!(world.xbasket.balance(&junior), DOLLAR);
}

#[test]
fn allowances_are_nominal_spendable_and_expire() {
    let world = World::new();
    let owner = world.senior_holder(10 * DOLLAR);
    let spender = world.user();
    let to = world.user();
    let vault = &world.vault;
    let expiry = world.env.ledger().sequence() + 100;
    vault.approve(&owner, &spender, &(5 * USD), &expiry);

    vault.transfer_from(&spender, &owner, &to, &(2 * USD));
    assert_eq!(vault.allowance(&owner, &spender), 3 * USD);
    assert_eq!(vault.balance(&to), 2 * USD);
    assert!(vault
        .try_transfer_from(&spender, &owner, &to, &(3 * USD + 1))
        .is_err());

    world.advance(101 * 5);
    assert_eq!(vault.allowance(&owner, &spender), 0);
    assert!(vault.try_transfer_from(&spender, &owner, &to, &1).is_err());
}

#[test]
fn shares_cannot_be_stranded_in_the_vault() {
    let world = World::new();
    let user = world.senior_holder(DOLLAR);
    let own = &world.vault.address;
    assert_eq!(
        world.vault.try_transfer(&user, own, &1).unwrap_err(),
        panicked(Error::InvalidRecipient)
    );
    assert_eq!(
        world.vault.try_transfer_shares(&user, own, &1),
        Err(Ok(Error::InvalidRecipient))
    );
}

#[test]
fn transfers_require_the_owner_or_an_approved_spender() {
    let world = World::new();
    let user = world.senior_holder(DOLLAR);
    let to = world.user();
    let vault = &world.vault;
    world.env.set_auths(&[]);
    assert!(vault.try_transfer(&user, &to, &1).is_err());
    assert!(vault.try_transfer_shares(&user, &to, &1).is_err());
    assert!(vault.try_transfer_all_shares(&user, &to).is_err());
    assert!(vault.try_approve(&user, &to, &1, &2_000).is_err());
    world.env.mock_all_auths();
    assert!(vault.try_transfer_from(&to, &user, &to, &1).is_err());
}

#[test]
fn transfers_emit_sep41_and_share_events() {
    let world = World::new();
    let from = world.senior_holder(10 * DOLLAR);
    let to = MuxedAddress::generate(&world.env).address();
    let env = &world.env;
    let contract = world.vault.address.clone();
    world.vault.transfer(&from, &to, &USD);

    // Spelled out, so a change to our event structs cannot go unnoticed.
    let transfer = (symbol_short!("transfer"), &from, &to);
    let transfer_shares = (Symbol::new(env, "transfer_shares"), &from, &to);
    let share_data = map![
        env,
        (symbol_short!("amount"), USD),
        (symbol_short!("shares"), DOLLAR)
    ];
    let expected: Vec<(Address, Vec<Val>, Val)> = vec![
        env,
        (contract.clone(), transfer.into_val(env), USD.into_val(env)),
        (
            contract.clone(),
            transfer_shares.into_val(env),
            share_data.into_val(env),
        ),
    ];
    assert_eq!(env.events().all(), expected);

    world
        .vault
        .transfer(&from, MuxedAddress::new(to.clone(), 42), &USD);
    let muxed = events::MuxedTransfer {
        from,
        to: to.clone(),
        to_muxed_id: 42,
        amount: USD,
    };
    assert_eq!(env.events().all().events()[0], muxed.to_xdr(env, &contract));
    assert_eq!(world.vault.balance(&to), 2 * USD);
}

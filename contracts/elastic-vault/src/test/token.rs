//! The SEP-41 surface and share transfers.

use soroban_sdk::{
    map, symbol_short,
    testutils::{Events as _, MuxedAddress as _},
    vec, Address, Event as _, IntoVal, MuxedAddress, String, Symbol, Val, Vec,
};

use super::common::*;
use crate::{events, Error, SyncOutcome};

/// A world whose NAV per share is not a round number.
fn uneven_world() -> World {
    let world = World::new();
    assert_eq!(world.sync_with(AAPL, 10_007, 10_000), SyncOutcome::Applied);
    world.holder(7_368_787 * 1_299_709);
    world
}

fn contract_error(error: Error) -> Result<soroban_sdk::Error, soroban_sdk::InvokeError> {
    Ok(soroban_sdk::Error::from(error))
}

#[test]
fn metadata() {
    let world = World::new();
    assert_eq!(world.vault.decimals(), 7);
    assert_eq!(world.vault.symbol(), String::from_str(&world.env, "eUSD"));
    assert_eq!(
        world.vault.name(),
        String::from_str(&world.env, "Elastic USD")
    );
}

#[test]
fn sending_the_displayed_balance_moves_every_share() {
    let world = uneven_world();
    for shares in [DOLLAR_OF_SHARES + 37, 15_485_863_001, 32_452_843_000_019] {
        let from = world.holder(shares);
        let to = world.user();
        let displayed = world.vault.balance(&from);
        world.vault.transfer(&from, &to, &displayed);
        assert_eq!(world.vault.shares_of(&from), 0);
        assert_eq!(world.vault.shares_of(&to), shares);
        assert_eq!(world.vault.balance(&to), displayed);
    }
}

#[test]
fn a_partial_transfer_conserves_shares_and_credits_at_least_the_amount() {
    let world = uneven_world();
    let from = world.holder(9 * DOLLAR_OF_SHARES);
    let to = world.user();
    let total = world.vault.total_shares();
    for amount in [1, 3, 9_999_991, 2 * USD] {
        let received_before = world.vault.balance(&to);
        world.vault.transfer(&from, &to, &amount);
        let received = world.vault.balance(&to) - received_before;
        assert!((amount..=amount + 1).contains(&received));
    }
    assert_eq!(
        world.vault.shares_of(&from) + world.vault.shares_of(&to),
        9 * DOLLAR_OF_SHARES
    );
    assert_eq!(world.vault.total_shares(), total);
}

#[test]
fn over_asking_and_non_positive_amounts_revert() {
    let world = uneven_world();
    let from = world.holder(DOLLAR_OF_SHARES);
    let to = world.user();
    let vault = &world.vault;
    let balance = vault.balance(&from);

    assert_eq!(
        vault.try_transfer(&from, &to, &(balance + 1)).unwrap_err(),
        contract_error(Error::InsufficientBalance)
    );
    assert_eq!(
        vault.try_transfer_shares(&from, &to, &(DOLLAR_OF_SHARES + 1)),
        Err(Ok(Error::InsufficientShares))
    );
    for amount in [0, -1, i128::MIN] {
        assert_eq!(
            vault.try_transfer(&from, &to, &amount).unwrap_err(),
            contract_error(Error::InvalidAmount)
        );
        assert_eq!(
            vault.try_transfer_shares(&from, &to, &amount),
            Err(Ok(Error::InvalidAmount))
        );
    }
    assert_eq!(
        vault.try_assets_from_shares(&-1),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        vault.try_shares_from_assets(&-1),
        Err(Ok(Error::InvalidAmount))
    );
    // An empty account has nothing to send, not even a zero-share "all".
    assert_eq!(
        vault.try_transfer_all_shares(&to, &from),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(vault.shares_of(&from), DOLLAR_OF_SHARES);
}

#[test]
fn self_transfers_validate_but_change_nothing() {
    let world = uneven_world();
    let funded = world.holder(DOLLAR_OF_SHARES);
    // Only Stellar account (G...) addresses can carry a muxed ID.
    let user = MuxedAddress::generate(&world.env).address();
    world
        .vault
        .transfer_shares(&funded, &user, &DOLLAR_OF_SHARES);
    let vault = &world.vault;
    let balance = vault.balance(&user);

    vault.transfer(&user, &user, &balance);
    vault.transfer(&user, &user, &1);
    vault.transfer(&user, MuxedAddress::new(user.clone(), 5), &1);
    vault.transfer_shares(&user, &user, &DOLLAR_OF_SHARES);
    vault.transfer_all_shares(&user, &user);
    assert_eq!(vault.shares_of(&user), DOLLAR_OF_SHARES);

    assert!(vault.try_transfer(&user, &user, &(balance + 1)).is_err());
    assert!(vault
        .try_transfer_shares(&user, &user, &(DOLLAR_OF_SHARES + 1))
        .is_err());
    assert_eq!(vault.shares_of(&user), DOLLAR_OF_SHARES);
}

#[test]
fn public_burns_are_disabled() {
    let world = World::new();
    let user = world.holder(DOLLAR_OF_SHARES);
    let spender = world.user();
    world.vault.approve(&user, &spender, &USD, &2_000);

    let disabled = contract_error(Error::UseRedeem);
    assert_eq!(world.vault.try_burn(&user, &1).unwrap_err(), disabled);
    assert_eq!(
        world.vault.try_burn_from(&spender, &user, &1).unwrap_err(),
        disabled
    );
    assert_eq!(world.vault.shares_of(&user), DOLLAR_OF_SHARES);
    assert_eq!(world.vault.allowance(&user, &spender), USD);
}

#[test]
fn allowances_are_nominal_spendable_and_expire() {
    let world = World::new();
    let owner = world.holder(10 * DOLLAR_OF_SHARES);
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
fn transfer_from_can_move_the_whole_balance_without_dust() {
    let world = uneven_world();
    let owner = world.holder(15_485_863_001);
    let spender = world.user();
    let displayed = world.vault.balance(&owner);
    world.vault.approve(&owner, &spender, &displayed, &2_000);
    world
        .vault
        .transfer_from(&spender, &owner, &spender, &displayed);
    assert_eq!(world.vault.shares_of(&owner), 0);
    assert_eq!(world.vault.shares_of(&spender), 15_485_863_001);
}

#[test]
fn shares_cannot_be_stranded_in_the_vault() {
    let world = World::new();
    let user = world.holder(DOLLAR_OF_SHARES);
    let vault = world.vault.address.clone();
    assert_eq!(
        world.vault.try_transfer(&user, &vault, &1).unwrap_err(),
        contract_error(Error::InvalidRecipient)
    );
    assert_eq!(
        world.vault.try_transfer_shares(&user, &vault, &1),
        Err(Ok(Error::InvalidRecipient))
    );
}

#[test]
fn transfers_require_the_owner_or_an_approved_spender() {
    let world = World::new();
    let user = world.holder(DOLLAR_OF_SHARES);
    let to = world.user();
    world.env.set_auths(&[]);
    assert!(world.vault.try_transfer(&user, &to, &1).is_err());
    assert!(world.vault.try_transfer_shares(&user, &to, &1).is_err());
    assert!(world.vault.try_transfer_all_shares(&user, &to).is_err());
    assert!(world
        .vault
        .try_redeem_all(&user, &to, &world.no_min())
        .is_err());
    world.env.mock_all_auths();
    assert!(world.vault.try_transfer_from(&to, &user, &to, &1).is_err());
}

#[test]
fn transfers_emit_sep41_and_share_events() {
    let world = World::new();
    let from = world.holder(10 * DOLLAR_OF_SHARES);
    let to = world.user();
    world.vault.transfer(&from, &to, &USD);

    // Spelled out, so a change to our event structs cannot go unnoticed.
    let env = &world.env;
    let contract = world.vault.address.clone();
    let transfer = (symbol_short!("transfer"), &from, &to);
    let transfer_shares = (Symbol::new(env, "transfer_shares"), &from, &to);
    let share_data = map![
        env,
        (symbol_short!("amount"), USD),
        (symbol_short!("shares"), DOLLAR_OF_SHARES)
    ];
    let expected: Vec<(Address, Vec<Val>, Val)> = vec![
        env,
        (contract.clone(), transfer.into_val(env), USD.into_val(env)),
        (
            contract,
            transfer_shares.into_val(env),
            share_data.into_val(env),
        ),
    ];
    assert_eq!(env.events().all(), expected);
}

#[test]
fn muxed_recipients_are_credited_and_reported() {
    let world = World::new();
    let from = world.holder(10 * DOLLAR_OF_SHARES);
    let to = MuxedAddress::generate(&world.env).address();
    world
        .vault
        .transfer(&from, MuxedAddress::new(to.clone(), 42), &USD);

    let event = events::MuxedTransfer {
        from,
        to: to.clone(),
        to_muxed_id: 42,
        amount: USD,
    };
    let expected = event.to_xdr(&world.env, &world.vault.address);
    assert_eq!(world.env.events().all().events()[0], expected);
    assert_eq!(world.vault.balance(&to), USD);
}

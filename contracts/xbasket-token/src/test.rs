use soroban_sdk::{
    testutils::{
        storage::Instance as _, Address as _, EnvTestConfig, Ledger as _, MuxedAddress as _,
    },
    Address, Env, MuxedAddress, String,
};

use crate::{Error, XBasketToken, XBasketTokenClient, INSTANCE_EXTEND_TO};

fn token() -> (Env, XBasketTokenClient<'static>) {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.mock_all_auths();
    let vault = Address::generate(&env);
    let token = env.register(XBasketToken, (&vault,));
    let client = XBasketTokenClient::new(&env, &token);
    (env, client)
}

fn panicked(error: Error) -> Result<soroban_sdk::Error, soroban_sdk::InvokeError> {
    Ok(error.into())
}

#[test]
fn metadata_and_pinned_vault() {
    let env = Env::default();
    let vault = Address::generate(&env);
    let token = XBasketTokenClient::new(&env, &env.register(XBasketToken, (&vault,)));
    assert_eq!(token.decimals(), 13);
    assert_eq!(
        token.name(),
        String::from_str(&env, "Elastic Junior Basket")
    );
    assert_eq!(token.symbol(), String::from_str(&env, "xBASKET"));
    assert_eq!(token.vault(), vault);
    assert_eq!(token.total_supply(), 0);
}

#[test]
fn only_the_vault_mints_and_burns() {
    let (env, token) = token();
    let user = Address::generate(&env);
    token.mint(&user, &100);
    // The vault's authority is the only one asked for, even to burn from a user.
    assert_eq!(env.auths()[0].0, token.vault());
    token.burn_by_vault(&user, &30);
    assert_eq!(env.auths().len(), 1);
    assert_eq!(env.auths()[0].0, token.vault());
    assert_eq!(token.balance(&user), 70);
    assert_eq!(token.total_supply(), 70);

    env.set_auths(&[]);
    assert!(token.try_mint(&user, &1).is_err());
    assert!(token.try_burn_by_vault(&user, &1).is_err());
    assert_eq!(token.total_supply(), 70);
}

#[test]
fn mint_and_burn_reject_bad_amounts() {
    let (env, token) = token();
    let user = Address::generate(&env);
    token.mint(&user, &100);
    for amount in [0, -1, i128::MIN] {
        assert_eq!(
            token.try_mint(&user, &amount),
            Err(Ok(Error::InvalidAmount))
        );
        assert_eq!(
            token.try_burn_by_vault(&user, &amount),
            Err(Ok(Error::InvalidAmount))
        );
    }
    assert!(token.try_burn_by_vault(&user, &101).is_err());
    assert!(token.try_mint(&user, &i128::MAX).is_err());
    assert_eq!(token.balance(&user), 100);
    assert_eq!(token.total_supply(), 100);
}

#[test]
fn public_burns_are_disabled() {
    let (env, token) = token();
    let user = Address::generate(&env);
    let spender = Address::generate(&env);
    token.mint(&user, &100);
    token.approve(&user, &spender, &100, &1_000);
    assert_eq!(
        token.try_burn(&user, &1).unwrap_err(),
        panicked(Error::UseRedeem)
    );
    assert_eq!(
        token.try_burn_from(&spender, &user, &1).unwrap_err(),
        panicked(Error::UseRedeem)
    );
    assert_eq!(token.total_supply(), 100);
}

#[test]
fn transfers_are_exact_and_validated() {
    let (env, token) = token();
    let from = Address::generate(&env);
    let spender = Address::generate(&env);
    let to = MuxedAddress::generate(&env).address();
    token.mint(&from, &100);

    token.transfer(&from, &to, &33);
    token.transfer(&from, MuxedAddress::new(to.clone(), 7), &1);
    token.transfer(&from, &from, &66);
    token.approve(&from, &spender, &10, &1_000);
    token.transfer_from(&spender, &from, &to, &9);
    assert_eq!((token.balance(&from), token.balance(&to)), (57, 43));
    assert_eq!(token.allowance(&from, &spender), 1);

    assert!(token.try_transfer(&from, &to, &-1).is_err());
    assert!(token.try_transfer(&from, &to, &58).is_err());
    assert!(token.try_transfer(&from, &from, &58).is_err());
    assert!(token.try_transfer_from(&spender, &from, &to, &2).is_err());
    assert_eq!((token.balance(&from), token.balance(&to)), (57, 43));
    assert_eq!(token.total_supply(), 100);
}

#[test]
fn xbasket_cannot_be_stranded_in_the_vault() {
    let (env, token) = token();
    let from = Address::generate(&env);
    let spender = Address::generate(&env);
    token.mint(&from, &100);
    token.approve(&from, &spender, &100, &1_000);
    let vault = token.vault();
    assert_eq!(
        token.try_transfer(&from, &vault, &1).unwrap_err(),
        panicked(Error::InvalidRecipient)
    );
    assert_eq!(
        token
            .try_transfer_from(&spender, &from, &vault, &1)
            .unwrap_err(),
        panicked(Error::InvalidRecipient)
    );
}

#[test]
fn every_mutating_call_extends_the_instance() {
    let (env, token) = token();
    let user = Address::generate(&env);
    let spender = Address::generate(&env);
    let ttl = || env.as_contract(&token.address, || env.storage().instance().get_ttl());
    let after = |call: &dyn Fn()| {
        env.ledger()
            .with_mut(|ledger| ledger.sequence_number += 2 * 17_280);
        assert!(ttl() < INSTANCE_EXTEND_TO);
        call();
        assert_eq!(ttl(), INSTANCE_EXTEND_TO);
    };
    after(&|| token.mint(&user, &100));
    after(&|| token.burn_by_vault(&user, &1));
    after(&|| token.transfer(&user, &spender, &1));
    let expiry = env.ledger().sequence() + 5 * 17_280;
    after(&|| token.approve(&user, &spender, &10, &expiry));
    after(&|| token.transfer_from(&spender, &user, &spender, &1));
}

#[test]
fn metadata_can_be_set_once_by_vault_before_first_mint() {
    let (env, token) = token();
    let empty = String::from_str(&env, "");
    let name = String::from_str(&env, "Halley Omnichain Junior Yield");
    let symbol = String::from_str(&env, "xYIELD");

    assert_eq!(
        token.try_set_metadata(&empty, &symbol),
        Err(Ok(Error::InvalidMetadata))
    );
    token.set_metadata(&name, &symbol);
    assert_eq!(env.auths()[0].0, token.vault());
    assert_eq!(token.name(), name);
    assert_eq!(token.symbol(), symbol);
    assert_eq!(
        token.try_set_metadata(&name, &symbol),
        Err(Ok(Error::MetadataLocked))
    );

    // Even if never renamed, minting locks metadata permanently (even after burn to 0).
    let (env2, token2) = self::token();
    let user = Address::generate(&env2);
    token2.mint(&user, &100);
    token2.burn_by_vault(&user, &100);
    assert_eq!(token2.total_supply(), 0);
    assert_eq!(
        token2.try_set_metadata(
            &String::from_str(&env2, "Late Rename"),
            &String::from_str(&env2, "LATE"),
        ),
        Err(Ok(Error::MetadataLocked))
    );
}

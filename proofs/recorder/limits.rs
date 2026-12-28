//! The counterexamples of `Elastic/Limits.lean`, run against the real contracts.
use super::common::*;
use crate::{Error, SyncOutcome};
use soroban_sdk::{
    testutils::Address as _,
    token::{StellarAssetClient, TokenClient},
    Address,
};

/// `oversized_pool_stops_valuation`: one issuer's token stops syncs and mints of the whole
/// basket. `redemption_is_always_open`: it does not stop anyone from leaving.
#[test]
fn oversized_pool_stops_valuation_but_not_redemption() {
    let world = World::new();
    let big = world.holder(98 * DOLLAR_OF_SHARES); // 49% of all shares
    let small = world.holder(2 * DOLLAR_OF_SHARES);
    let held = world.tokens[AAPL].balance(&world.vault.address);
    world.tokens[AAPL].faucet_mint(&world.vault.address, &(i128::MAX - held));
    for user in [&big, &small] {
        let shares = world.vault.shares_of(user);
        world.vault.redeem_shares(user, &shares, user, &world.no_min());
    }
    // Neither a new reading nor a price collapse brings valuation back.
    world.refresh_feeds();
    assert_eq!(world.vault.try_sync_rebase(), Err(Ok(Error::MathOverflow)));
    world.scale_price(AAPL, 1, 1_000);
    assert_eq!(world.vault.try_sync_rebase(), Err(Ok(Error::MathOverflow)));
    assert!(world.vault.try_mint_shares(&big, &1, &world.no_max()).is_err());
}

/// A real Stellar Asset Contract lets its issuer credit a contract that much.
#[test]
fn stellar_assets_allow_the_oversized_mint() {
    let env = new_env();
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();
    let holder = env.register(TestOracle, ());
    StellarAssetClient::new(&env, &sac).mint(&holder, &i128::MAX);
    assert_eq!(TokenClient::new(&env, &sac).balance(&holder), i128::MAX);
}

/// `split_with_lagging_feed_is_calm`
#[test]
fn split_with_lagging_feed_is_calm() {
    let world = World::new();
    let user = world.holder(100 * DOLLAR_OF_SHARES);
    world.tokens[AAPL].simulate_split(&10, &1);
    world.refresh_feeds();
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    assert_eq!(world.vault.balance(&user), 280 * USD); // was $100
}

/// `eight_calm_syncs_double_a_price`, all within one ledger second.
#[test]
fn eight_calm_syncs_double_a_price() {
    let world = World::new();
    for _ in 0..8 {
        world.scale_price(AAPL, 11, 10);
        assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    }
    assert!(world.accepted_price(AAPL) > 2 * 200 * USD);
}

/// `clawback_makes_claims_a_race`
#[test]
fn clawback_makes_claims_a_race() {
    let world = World::new();
    let first = world.holder(100 * DOLLAR_OF_SHARES);
    let second = world.holder(100 * DOLLAR_OF_SHARES);
    let cetes = &world.tokens[CETES];
    cetes.set_fail_transfers(&true);
    world.vault.redeem_all(&first, &first, &world.no_min());
    world.vault.redeem_all(&second, &second, &world.no_min());
    cetes.set_fail_transfers(&false);
    let owed = world.vault.claim_of(&first, &cetes.address);
    assert_eq!(world.vault.claim_of(&second, &cetes.address), owed);
    let held = cetes.balance(&world.vault.address);
    cetes.admin_clawback(&world.vault.address, &(held - owed));
    assert_eq!(world.vault.claim(&first, &cetes.address, &first), owed);
    assert!(world.vault.try_claim(&second, &cetes.address, &second).is_err());
}

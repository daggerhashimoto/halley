//! Initialization, configuration checks, admin gates and storage hygiene.

use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        MockAuth, MockAuthInvoke,
    },
    vec, IntoVal, Vec,
};

use super::common::*;
use crate::{Error, ValuationStatus, MIN_SEED_USD, SHARES_PER_SEED_STROOP};

#[test]
fn seeding_locks_one_hundred_dollars_of_shares() {
    let world = World::uninitialized(demo_basket());
    let seed_shares = world.initialize();

    assert_eq!(seed_shares, MIN_SEED_USD * SHARES_PER_SEED_STROOP);
    assert_eq!(world.vault.locked_seed_shares(), seed_shares);
    assert_eq!(world.vault.total_shares(), seed_shares);
    assert_eq!(world.vault.shares_of(&world.admin), 0);
    assert_eq!(world.vault.balance(&world.admin), 0);
    assert_eq!(world.vault.schema_version(), 1);
    world.assert_live(100 * USD);
    world.assert_consistent();
}

#[test]
fn initialize_runs_once() {
    let world = World::new();
    let result = world.vault.try_initialize(&world.configs(), &world.seeds());
    assert_eq!(result, Err(Ok(Error::AlreadyInitialized)));
}

#[test]
fn only_the_deployment_admin_can_initialize() {
    let world = World::uninitialized(demo_basket());
    world.env.set_auths(&[]);
    assert!(world
        .vault
        .try_initialize(&world.configs(), &world.seeds())
        .is_err());
}

#[test]
fn nothing_works_before_initialization() {
    let world = World::uninitialized(demo_basket());
    let user = world.funded_user(1);
    assert_eq!(
        world.vault.try_mint_shares(&user, &1, &world.no_max()),
        Err(Ok(Error::NotInitialized))
    );
    assert_eq!(
        world.vault.try_sync_rebase(),
        Err(Ok(Error::NotInitialized))
    );
}

#[test]
fn the_seed_must_be_complete_and_worth_one_hundred_dollars() {
    let world = World::uninitialized(demo_basket());
    let configs = world.configs();
    let try_seed = |seeds: &Vec<i128>| world.vault.try_initialize(&configs, seeds);

    let mut missing_one = world.seeds();
    missing_one.set(NVDA as u32, 0);
    assert_eq!(try_seed(&missing_one), Err(Ok(Error::InvalidAmount)));

    let mut one_unit_short = world.seeds();
    one_unit_short.set(USDC as u32, 25 * USD - 1);
    assert_eq!(try_seed(&one_unit_short), Err(Ok(Error::SeedTooSmall)));

    assert_eq!(
        try_seed(&vec![&world.env, 25 * USD]),
        Err(Ok(Error::LengthMismatch))
    );
}

#[test]
fn the_basket_holds_one_to_eight_distinct_assets() {
    let world = World::uninitialized(demo_basket());
    let env = &world.env;
    assert_eq!(
        world.vault.try_initialize(&vec![env], &vec![env]),
        Err(Ok(Error::InvalidBasketSize))
    );

    let nine = Vec::from_iter(env, (0..9).map(|_| world.config(USDC)));
    assert_eq!(
        world.vault.try_initialize(&nine, &world.seeds()),
        Err(Ok(Error::InvalidBasketSize))
    );

    let twins = vec![env, world.config(USDC), world.config(USDC)];
    assert_eq!(
        world.vault.try_initialize(&twins, &vec![env, 1, 1]),
        Err(Ok(Error::DuplicateAsset))
    );
}

#[test]
fn asset_configs_are_validated_against_the_real_contracts() {
    let world = World::new();
    let good = world.config(AAPL);
    let bad_configs = [
        // Declared decimals that differ from the contracts' own.
        crate::AssetConfig {
            token_decimals: 8,
            ..good.clone()
        },
        crate::AssetConfig {
            oracle_decimals: 7,
            ..good.clone()
        },
        crate::AssetConfig {
            max_staleness_secs: 0,
            ..good.clone()
        },
        crate::AssetConfig {
            max_deviation_bps: 0,
            ..good.clone()
        },
        crate::AssetConfig {
            min_price_usd: 0,
            ..good.clone()
        },
        crate::AssetConfig {
            min_price_usd: good.max_price_usd + 1,
            ..good.clone()
        },
    ];
    for bad in &bad_configs {
        assert_eq!(
            world.vault.try_update_asset_oracle(bad),
            Err(Ok(Error::InvalidAssetConfig))
        );
    }
    world.vault.update_asset_oracle(&good);
}

#[test]
fn token_decimals_outside_six_to_eighteen_are_rejected() {
    for decimals in [5, 19] {
        let mut basket = demo_basket();
        basket[USDC].decimals = decimals;
        let world = World::uninitialized(basket);
        assert_eq!(
            world.vault.try_initialize(&world.configs(), &world.seeds()),
            Err(Ok(Error::InvalidAssetConfig))
        );
    }
}

#[test]
fn mixed_decimals_are_valued_correctly() {
    let mut basket = demo_basket();
    basket[USDC].decimals = 6;
    basket[USDC].seed = 25_000_000;
    basket[AAPL].decimals = 18;
    basket[AAPL].seed = 100_000_000_000_000_000;
    let world = World::with_basket(basket);
    world.assert_live(100 * USD);
}

#[test]
fn seeding_needs_every_feed_fresh_and_in_bounds() {
    let world = World::uninitialized(demo_basket());
    world.set_samples(AAPL, &[(200 * USD, world.now() - 901)]);
    assert_eq!(
        world.vault.try_initialize(&world.configs(), &world.seeds()),
        Err(Ok(Error::OracleUnavailable))
    );

    world.set_price(AAPL, 200 * USD * 100 + 1);
    assert_eq!(
        world.vault.try_initialize(&world.configs(), &world.seeds()),
        Err(Ok(Error::PriceOutOfBounds))
    );
}

#[test]
fn admin_entrypoints_reject_everyone_else() {
    let world = World::new();
    let outsider = world.user();
    let config = world.config(AAPL);
    let mock_outsider = |fn_name: &'static str, args: Vec<soroban_sdk::Val>| {
        world.env.mock_auths(&[MockAuth {
            address: &outsider,
            invoke: &MockAuthInvoke {
                contract: &world.vault.address,
                fn_name,
                args,
                sub_invokes: &[],
            },
        }]);
    };

    mock_outsider("set_mint_paused", (true,).into_val(&world.env));
    assert!(world.vault.try_set_mint_paused(&true).is_err());
    mock_outsider(
        "update_asset_oracle",
        (config.clone(),).into_val(&world.env),
    );
    assert!(world.vault.try_update_asset_oracle(&config).is_err());
    mock_outsider("confirm_pending_snapshot", (1i128,).into_val(&world.env));
    assert!(world.vault.try_confirm_pending_snapshot(&1).is_err());
    assert!(!world.vault.mint_paused());
}

#[test]
fn an_unknown_asset_has_no_oracle_to_update() {
    let world = World::new();
    let config = crate::AssetConfig {
        token: world.user(),
        ..world.config(AAPL)
    };
    assert_eq!(
        world.vault.try_update_asset_oracle(&config),
        Err(Ok(Error::UnknownAsset))
    );
}

#[test]
fn touched_entries_stay_alive_and_empty_ones_are_deleted() {
    const DAY: u32 = 17_280;
    let world = World::new();
    let holder = world.holder(DOLLAR_OF_SHARES);
    let shares_key = (soroban_sdk::Symbol::new(&world.env, "Shares"), &holder);
    let vault = &world.vault.address;

    let ttls = || {
        world.env.as_contract(vault, || {
            let storage = world.env.storage();
            (
                storage.instance().get_ttl(),
                storage.persistent().get_ttl(&shares_key),
            )
        })
    };
    assert_eq!(ttls(), (30 * DAY, 60 * DAY));

    // Ten days pass (17_280 ledgers each); one self-transfer restores both.
    world.advance(10 * 86_400);
    assert_eq!(ttls(), (20 * DAY, 50 * DAY));
    world.vault.transfer_shares(&holder, &holder, &1);
    assert_eq!(ttls(), (30 * DAY, 60 * DAY));

    world.vault.redeem_all(&holder, &holder, &world.no_min());
    let still_stored = world
        .env
        .as_contract(vault, || world.env.storage().persistent().has(&shares_key));
    assert!(!still_stored);
    assert_eq!(world.vault.valuation_status(), ValuationStatus::Live);
}

#[test]
fn metadata_can_be_customized_before_initialize_and_freezes_after() {
    let world = World::uninitialized(demo_basket());
    let env = &world.env;
    let empty = soroban_sdk::String::from_str(env, "");
    let name = soroban_sdk::String::from_str(env, "Halley Omnichain Yield Reserve");
    let symbol = soroban_sdk::String::from_str(env, "hyUSD");

    assert_eq!(
        world.vault.name(),
        soroban_sdk::String::from_str(env, "Elastic USD")
    );
    assert_eq!(
        world.vault.symbol(),
        soroban_sdk::String::from_str(env, "eUSD")
    );
    assert_eq!(
        world.vault.try_set_metadata(&empty, &symbol),
        Err(Ok(Error::InvalidMetadata))
    );
    assert_eq!(
        world.vault.try_set_metadata(&name, &empty),
        Err(Ok(Error::InvalidMetadata))
    );

    world.vault.set_metadata(&name, &symbol);
    assert_eq!(world.vault.name(), name);
    assert_eq!(world.vault.symbol(), symbol);

    world.initialize();
    assert_eq!(
        world.vault.try_set_metadata(&name, &symbol),
        Err(Ok(Error::AlreadyInitialized))
    );
}

//! Mint, redeem and claims, including hostile balances and broken tokens.

use soroban_sdk::{
    contract, contractimpl, contracttype, testutils::Events as _, vec, Address, Env, Event as _,
    MuxedAddress,
};

use super::common::*;
use crate::{events, AssetConfig, Error, SyncOutcome, ValuationStatus};

#[test]
fn minting_pulls_the_exact_proportional_mix() {
    let world = World::new();
    let user = world.funded_user(1);

    // The user ends up with half of the enlarged basket.
    let shares = 100 * DOLLAR_OF_SHARES;
    assert_eq!(world.vault.preview_mint_shares(&shares), world.seeds());
    assert_eq!(
        world.vault.mint_shares(&user, &shares, &world.seeds()),
        world.seeds()
    );

    assert_eq!(world.vault.shares_of(&user), shares);
    assert_eq!(world.vault.balance(&user), 100 * USD);
    assert_eq!(world.vault.total_supply(), 200 * USD);
    assert!(world.holdings(&user).iter().all(|&held| held == 0));
    world.assert_consistent();
}

#[test]
fn a_round_trip_never_profits_and_loses_at_most_one_unit_per_asset() {
    let world = World::new();
    for shares in [1, 7, 999_983, 1_000_003, 32_452_843, DOLLAR_OF_SHARES / 3] {
        let user = world.funded_user(1);
        let before = world.holdings(&user);
        world.vault.mint_shares(&user, &shares, &world.no_max());
        // A mint this small can be worth less than one unit of everything.
        if world
            .vault
            .preview_redeem_shares(&shares)
            .iter()
            .all(|out| out == 0)
        {
            continue;
        }
        world.vault.redeem_all(&user, &user, &world.no_min());
        for (before, after) in before.iter().zip(world.holdings(&user)) {
            assert!((0..=1).contains(&(before - after)), "shares {shares}");
        }
        world.assert_consistent();
    }
}

#[test]
fn slippage_limits_bind_exactly() {
    let world = World::new();
    let user = world.funded_user(10);
    let shares = DOLLAR_OF_SHARES + 1;
    let needed = world.vault.preview_mint_shares(&shares);

    let mut too_low = needed.clone();
    too_low.set(2, needed.get_unchecked(2) - 1);
    assert_eq!(
        world.vault.try_mint_shares(&user, &shares, &too_low),
        Err(Ok(Error::MaxInExceeded))
    );
    world.vault.mint_shares(&user, &shares, &needed);

    let owed = world.vault.preview_redeem_shares(&shares);
    let mut too_high = owed.clone();
    too_high.set(4, owed.get_unchecked(4) + 1);
    assert_eq!(
        world
            .vault
            .try_redeem_shares(&user, &shares, &user, &too_high),
        Err(Ok(Error::MinOutNotMet))
    );
    assert_eq!(
        world.vault.redeem_shares(&user, &shares, &user, &owed),
        owed
    );
}

#[test]
fn non_positive_and_malformed_requests_are_rejected() {
    let world = World::new();
    let user = world.holder(DOLLAR_OF_SHARES);
    let vault = &world.vault;
    for amount in [0, -1, i128::MIN] {
        let invalid = Err(Ok(Error::InvalidAmount));
        assert_eq!(
            vault.try_mint_shares(&user, &amount, &world.no_max()),
            invalid
        );
        assert_eq!(
            vault.try_redeem_shares(&user, &amount, &user, &world.no_min()),
            invalid
        );
        assert_eq!(
            vault.try_redeem_amount(&user, &amount, &user, &world.no_min()),
            invalid
        );
        assert_eq!(vault.try_preview_mint_shares(&amount), invalid);
        assert_eq!(vault.try_preview_redeem_shares(&amount), invalid);
    }
    assert_eq!(
        vault.try_redeem_shares(&user, &1, &user, &world.amounts(|_| -1)),
        Err(Ok(Error::InvalidAmount))
    );
    let short = vec![&world.env, 0];
    assert_eq!(
        vault.try_redeem_shares(&user, &1, &user, &short),
        Err(Ok(Error::LengthMismatch))
    );
    assert_eq!(
        vault.try_mint_shares(&user, &1, &short),
        Err(Ok(Error::LengthMismatch))
    );
    // One share is far less than one raw unit of anything.
    assert_eq!(
        vault.try_redeem_shares(&user, &1, &user, &world.no_min()),
        Err(Ok(Error::NothingToRedeem))
    );
    assert_eq!(vault.shares_of(&user), DOLLAR_OF_SHARES);
}

#[test]
fn over_asking_reverts_and_never_touches_the_locked_seed() {
    let world = World::new();
    let user = world.holder(DOLLAR_OF_SHARES);
    let over_balance = world.vault.balance(&user) + 1;
    assert_eq!(
        world
            .vault
            .try_redeem_amount(&user, &over_balance, &user, &world.no_min()),
        Err(Ok(Error::InsufficientBalance))
    );
    assert_eq!(
        world
            .vault
            .try_redeem_shares(&user, &(DOLLAR_OF_SHARES + 1), &user, &world.no_min()),
        Err(Ok(Error::InsufficientShares))
    );
    let nobody = world.user();
    assert_eq!(
        world
            .vault
            .try_redeem_shares(&nobody, &1, &nobody, &world.no_min()),
        Err(Ok(Error::InsufficientShares))
    );

    world.vault.redeem_all(&user, &user, &world.no_min());
    assert_eq!(world.vault.total_shares(), world.vault.locked_seed_shares());
    assert!(world.vault.total_supply() >= 100 * USD);
}

#[test]
fn redeeming_the_displayed_balance_leaves_no_dust() {
    // Prime share counts under a NAV that divides nothing evenly.
    let world = World::new();
    assert_eq!(world.sync_with(AAPL, 10_007, 10_000), SyncOutcome::Applied);
    world.holder(7_368_787 * 1_299_709);
    for shares in [DOLLAR_OF_SHARES + 37, 15_485_863_001, 32_452_843_000_019] {
        let user = world.holder(shares);
        let displayed = world.vault.balance(&user);
        world
            .vault
            .redeem_amount(&user, &displayed, &user, &world.no_min());
        assert_eq!(world.vault.shares_of(&user), 0);
        assert_eq!(world.vault.balance(&user), 0);
        world.assert_consistent();
    }
}

#[test]
fn partial_redemption_by_amount_burns_at_least_that_value() {
    let world = World::new();
    world.sync_with(NVDA, 10_333, 10_000);
    let user = world.holder(5 * DOLLAR_OF_SHARES);
    let shares_before = world.vault.shares_of(&user);
    let nav_before = world.vault.total_supply();
    let total_before = world.vault.total_shares();

    let amounts_out = world
        .vault
        .redeem_amount(&user, &(2 * USD), &user, &world.no_min());
    let burned_shares = shares_before - world.vault.shares_of(&user);

    // Pre-redemption value of the shares burned is at least the requested 2 USD.
    let burned_pre_value =
        crate::math::mul_div_floor(&world.env, burned_shares, nav_before, total_before).unwrap();
    assert!(
        (2 * USD..=2 * USD + 1).contains(&burned_pre_value),
        "burned_pre_value {burned_pre_value}"
    );

    // Floored per-asset collateral delivered never exceeds the requested value;
    // the few stroops of rounding dust remain in the pool for all holders.
    let payout_usd: i128 = world
        .specs
        .iter()
        .enumerate()
        .zip(amounts_out.iter())
        .map(|((i, spec), out)| {
            crate::math::usd_value(&world.env, out, world.accepted_price(i), spec.decimals).unwrap()
        })
        .sum();
    assert!(payout_usd <= 2 * USD, "payout_usd {payout_usd}");
    world.assert_consistent();
}

#[test]
fn a_million_dollar_donation_costs_the_next_depositor_nothing() {
    let world = World::new();
    let attacker = world.holder(DOLLAR_OF_SHARES);
    let donation = 1_000_000 * USD;
    world.tokens[USDC].faucet_mint(&attacker, &donation);
    world.tokens[USDC].transfer(&attacker, &world.vault.address, &donation);

    // The victim deposits after the donation has inflated the share price.
    let victim = world.funded_user(1_000_000);
    let before = world.holdings(&victim);
    let shares = DOLLAR_OF_SHARES / 100;
    world.vault.mint_shares(&victim, &shares, &world.no_max());
    assert_eq!(world.vault.shares_of(&victim), shares);
    assert!(world.vault.balance(&victim) > 99 * USD);
    world.vault.redeem_all(&victim, &victim, &world.no_min());
    for (before, after) in before.iter().zip(world.holdings(&victim)) {
        assert!((0..=1).contains(&(before - after)));
    }

    // The attacker's own share of the donation is all they get back.
    let usdc_before = world.tokens[USDC].balance(&attacker);
    world
        .vault
        .redeem_all(&attacker, &attacker, &world.no_min());
    let recovered = world.tokens[USDC].balance(&attacker) - usdc_before;
    assert!(recovered < donation / 100, "recovered {recovered}");
    world.assert_consistent();
}

#[test]
fn a_donation_is_not_mistaken_for_a_price_anomaly() {
    let world = World::new();
    world.tokens[USDC].faucet_mint(&world.vault.address, &(1_000_000 * USD));
    world.refresh_feeds();
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    world.assert_live(1_000_100 * USD);
}

/// Has AAPL's issuer credit the vault with so much that NAV overflows an `i128`.
fn flood_with_aapl(world: &World) {
    world.flood(AAPL, i128::MAX);
    let basket = world.vault.basket_state();
    assert_eq!(basket.get_unchecked(AAPL as u32).value_usd, i128::MAX);
    assert!(basket.get_unchecked(USDC as u32).value_usd < 1_000 * USD);
}

#[test]
fn an_issuer_flooding_the_vault_cannot_block_redemption() {
    let world = World::new();
    let bystander = world.holder(100 * DOLLAR_OF_SHARES);
    let large = world.holder(97 * DOLLAR_OF_SHARES);
    let small = world.holder(3 * DOLLAR_OF_SHARES + 7);
    flood_with_aapl(&world);

    for user in [&large, &small] {
        let displayed = world.vault.balance(&bystander);
        let held = world.holdings(user);
        let shares = world.vault.shares_of(user);
        let owed = world.vault.preview_redeem_shares(&shares);
        assert!(owed.iter().all(|amount| amount > 0));
        let was_live = world.vault.valuation_status() == ValuationStatus::Live;
        assert_eq!(was_live, *user == large);

        assert_eq!(
            world
                .vault
                .redeem_shares(user, &shares, user, &world.no_min()),
            owed
        );
        let emitted = world.env.events().all();
        // The first redemption reports the frozen valuation; the second need not.
        let frozen = events::CircuitBreakerTripped {
            accepted_nav_usd: world.vault.total_supply(),
            pending_nav_usd: i128::MAX,
            tripped_at: world.now(),
        }
        .to_xdr(&world.env, &world.vault.address);
        assert_eq!(emitted.events().contains(&frozen), was_live);
        assert_eq!(
            world.vault.valuation_status(),
            ValuationStatus::CircuitBreakerTripped
        );
        assert_eq!(world.vault.pending_snapshot(), None);

        assert_eq!(world.vault.shares_of(user), 0);
        for ((before, after), owed) in held.iter().zip(world.holdings(user)).zip(owed.iter()) {
            assert_eq!(after - before, owed);
        }
        // Everyone else's display holds, to within a stroop in their favour.
        let drift = world.vault.balance(&bystander) - displayed;
        assert!((0..=1).contains(&drift), "drift {drift}");
    }

    // Nominal amounts and weUSD keep working at the frozen valuation.
    let heir = world.user();
    world.vault.transfer(&bystander, &heir, &(10 * USD));
    world
        .weusd
        .wrap_shares(&heir, &world.vault.shares_of(&heir));
    let wrapped = world.weusd.balance(&heir);
    let value = world.weusd.convert_to_assets(&wrapped);
    assert!((10 * USD..=10 * USD + 1).contains(&value), "value {value}");
    let usdc = world
        .vault
        .redeem_amount(&bystander, &(40 * USD), &bystander, &world.no_min())
        .get_unchecked(USDC as u32);
    // The seven odd shares rounded every pool up, so a dollar buys a hair less.
    assert!((10 * USD - 20..=10 * USD).contains(&usdc), "usdc {usdc}");
}

#[test]
fn a_flooded_leg_that_cannot_be_delivered_becomes_a_claim() {
    let world = World::new();
    let user = world.holder(50 * DOLLAR_OF_SHARES);
    let other = world.holder(50 * DOLLAR_OF_SHARES);
    flood_with_aapl(&world);
    let aapl = &world.tokens[AAPL];
    aapl.set_fail_transfers(&true);

    let owed = world.vault.redeem_all(&user, &user, &world.no_min());
    let locked = owed.get_unchecked(AAPL as u32);
    assert_eq!(world.vault.claim_of(&user, &aapl.address), locked);
    world.vault.redeem_all(&other, &other, &world.no_min());

    aapl.set_fail_transfers(&false);
    assert_eq!(world.vault.claim(&user, &aapl.address, &user), locked);
}

#[test]
fn valuation_recovers_once_the_flood_is_clawed_back() {
    let world = World::new();
    let stays = world.holder(100 * DOLLAR_OF_SHARES);
    let leaves = world.holder(200 * DOLLAR_OF_SHARES);
    flood_with_aapl(&world);
    world.vault.redeem_all(&leaves, &leaves, &world.no_min());

    // Half of the shares are left, so half of the original AAPL belongs here.
    let aapl = &world.tokens[AAPL];
    let excess = aapl.balance(&world.vault.address) - 2 * world.specs[AAPL].seed;
    aapl.admin_clawback(&world.vault.address, &excess);
    world.refresh_feeds();
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    world.assert_live(200 * USD);
    assert_eq!(world.vault.balance(&stays), 100 * USD);
    world.assert_consistent();
}

#[test]
fn a_ten_for_one_split_leaves_nav_flat_and_offers_no_arbitrage() {
    let world = World::new();
    let user = world.holder(100 * DOLLAR_OF_SHARES);
    let nav = world.vault.total_supply();
    let owed_before = world.vault.preview_redeem_shares(&DOLLAR_OF_SHARES);

    world.tokens[AAPL].simulate_split(&10, &1);
    world.refresh_feeds();
    world.scale_price(AAPL, 1, 10);

    // Mid-split, a share still buys the same slice of the company.
    let owed = world.vault.preview_redeem_shares(&DOLLAR_OF_SHARES);
    for (index, (before, now)) in owed_before.iter().zip(owed.iter()).enumerate() {
        let factor = if index == AAPL { 10 } else { 1 };
        assert_eq!(now, before * factor);
    }

    // -90% on one print must trip, and the frozen valuation stays correct.
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Tripped);
    assert_eq!(world.vault.total_supply(), nav);
    let pending = world.vault.pending_snapshot().unwrap();
    assert_eq!(pending.new_nav, nav);

    assert_eq!(world.vault.confirm_pending_snapshot(&nav), nav);
    world.assert_live(nav);
    assert_eq!(world.vault.balance(&user), 100 * USD);
    world.assert_consistent();
}

#[test]
fn a_fifty_percent_clawback_flows_straight_into_nav() {
    let world = World::new();
    let user = world.holder(100 * DOLLAR_OF_SHARES);
    let pool = world.tokens[CETES].balance(&world.vault.address);
    world.tokens[CETES].admin_clawback(&world.vault.address, &(pool / 2));

    let cetes = world.vault.basket_state().get_unchecked(CETES as u32);
    assert_eq!(cetes.pool_balance, pool / 2);

    world.refresh_feeds();
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    world.assert_live(185 * USD);
    assert_eq!(world.vault.balance(&user), 92 * USD + USD / 2);

    let received = world.vault.redeem_all(&user, &user, &world.no_min());
    assert_eq!(received.get_unchecked(CETES as u32), pool / 4);
    world.assert_consistent();
}

#[test]
fn a_total_clawback_of_one_asset_blocks_minting_but_not_redeeming() {
    let world = World::new();
    let user = world.holder(100 * DOLLAR_OF_SHARES);
    let pool = world.tokens[CETES].balance(&world.vault.address);
    world.tokens[CETES].admin_clawback(&world.vault.address, &pool);

    assert_eq!(
        world.vault.try_mint_shares(&user, &1_000, &world.no_max()),
        Err(Ok(Error::EmptyPool))
    );
    let received = world.vault.redeem_all(&user, &user, &world.no_min());
    assert_eq!(received.get_unchecked(CETES as u32), 0);
    assert_eq!(received.get_unchecked(USDC as u32), 25 * USD);
}

#[test]
fn losing_the_whole_basket_disables_nominal_amounts_not_shares() {
    let world = World::new();
    let user = world.holder(DOLLAR_OF_SHARES);
    for token in &world.tokens {
        token.admin_clawback(&world.vault.address, &token.balance(&world.vault.address));
    }
    world.refresh_feeds();
    world.vault.sync_rebase();

    assert_eq!(world.vault.balance(&user), 0);
    assert_eq!(
        world.vault.try_shares_from_assets(&1),
        Err(Ok(Error::ZeroNav))
    );
    assert_eq!(
        world
            .vault
            .try_redeem_amount(&user, &1, &user, &world.no_min()),
        Err(Ok(Error::ZeroNav))
    );
    let heir = world.user();
    assert_eq!(
        world.vault.transfer_all_shares(&user, &heir),
        DOLLAR_OF_SHARES
    );
}

#[test]
fn a_frozen_asset_becomes_a_claim_while_the_rest_pay_out() {
    let world = World::new();
    let user = world.holder(100 * DOLLAR_OF_SHARES);
    let recipient = world.user();
    let aapl = &world.tokens[AAPL];
    aapl.set_fail_transfers(&true);

    let owed = world.vault.redeem_all(&user, &recipient, &world.no_min());
    let event = events::ClaimCreated {
        user: recipient.clone(),
        asset: aapl.address.clone(),
        amount: owed.get_unchecked(AAPL as u32),
    }
    .to_xdr(&world.env, &world.vault.address);
    assert!(world.env.events().all().events().contains(&event));

    let locked = owed.get_unchecked(AAPL as u32);
    for (index, (held, owed)) in world
        .holdings(&recipient)
        .iter()
        .zip(owed.iter())
        .enumerate()
    {
        let delivered = if index == AAPL { 0 } else { owed };
        assert_eq!(*held, delivered);
    }
    assert_eq!(world.vault.claim_of(&recipient, &aapl.address), locked);
    assert_eq!(world.vault.claim_of(&user, &aapl.address), 0);
    let state = world.vault.basket_state().get_unchecked(AAPL as u32);
    assert_eq!(state.reserved_claims, locked);
    assert_eq!(state.pool_balance, world.specs[AAPL].seed);
    assert_eq!(world.vault.total_supply(), 100 * USD);
    world.assert_consistent();

    // Still frozen: the claim survives the failed attempt.
    assert!(world
        .vault
        .try_claim(&recipient, &aapl.address, &recipient)
        .is_err());
    assert_eq!(world.vault.claim_of(&recipient, &aapl.address), locked);

    aapl.set_fail_transfers(&false);
    let elsewhere = world.user();
    assert_eq!(
        world.vault.claim(&recipient, &aapl.address, &elsewhere),
        locked
    );
    assert_eq!(aapl.balance(&elsewhere), locked);
    assert_eq!(
        world.vault.try_claim(&recipient, &aapl.address, &elsewhere),
        Err(Ok(Error::NoClaim))
    );
    assert_eq!(world.vault.total_supply(), 100 * USD);
    world.assert_consistent();
}

#[test]
fn reserved_claims_accumulate_and_stay_out_of_reach_of_other_redeemers() {
    let world = World::new();
    let first = world.holder(100 * DOLLAR_OF_SHARES);
    let second = world.holder(100 * DOLLAR_OF_SHARES);
    let aapl = &world.tokens[AAPL];
    aapl.set_fail_transfers(&true);
    for _ in 0..2 {
        world
            .vault
            .redeem_shares(&first, &(50 * DOLLAR_OF_SHARES), &first, &world.no_min());
    }
    let claimed = world.vault.claim_of(&first, &aapl.address);
    assert_eq!(claimed, world.specs[AAPL].seed);
    aapl.set_fail_transfers(&false);

    // Everyone else redeems from the pool alone.
    let received = world.vault.redeem_all(&second, &second, &world.no_min());
    assert_eq!(received.get_unchecked(AAPL as u32), world.specs[AAPL].seed);
    assert_eq!(world.vault.claim(&first, &aapl.address, &first), claimed);
    world.assert_consistent();
}

#[test]
fn a_clawback_that_reaches_reserved_funds_does_not_block_redemptions() {
    let world = World::new();
    let user = world.holder(100 * DOLLAR_OF_SHARES);
    let aapl = &world.tokens[AAPL];
    aapl.set_fail_transfers(&true);
    world
        .vault
        .redeem_shares(&user, &(50 * DOLLAR_OF_SHARES), &user, &world.no_min());
    let reserved = world.vault.claim_of(&user, &aapl.address);
    let held = aapl.balance(&world.vault.address);
    aapl.admin_clawback(&world.vault.address, &(held - reserved / 2));

    let state = world.vault.basket_state().get_unchecked(AAPL as u32);
    assert_eq!(state.pool_balance, 0);
    let received = world.vault.redeem_all(&user, &user, &world.no_min());
    assert_eq!(received.get_unchecked(AAPL as u32), 0);
    assert!(received.get_unchecked(USDC as u32) > 0);
}

#[test]
fn pausing_stops_minting_only() {
    let world = World::new();
    let user = world.holder(DOLLAR_OF_SHARES);
    world.vault.set_mint_paused(&true);
    assert_eq!(
        world.vault.try_mint_shares(&user, &1_000, &world.no_max()),
        Err(Ok(Error::MintPaused))
    );
    world.vault.redeem_all(&user, &user, &world.no_min());

    world.vault.set_mint_paused(&false);
    world.vault.mint_shares(&user, &1_000, &world.no_max());
}

#[test]
fn collateral_and_claims_cannot_be_sent_to_the_vault_itself() {
    let world = World::new();
    let user = world.holder(DOLLAR_OF_SHARES);
    let vault = &world.vault.address;
    let invalid = Err(Ok(Error::InvalidRecipient));
    assert_eq!(
        world.vault.try_redeem_all(&user, vault, &world.no_min()),
        invalid
    );
    assert_eq!(
        world
            .vault
            .try_claim(&user, &world.tokens[USDC].address, vault),
        Err(Ok(Error::InvalidRecipient))
    );
}

#[test]
fn an_asset_outside_the_basket_has_no_claims() {
    let world = World::new();
    let user = world.user();
    assert_eq!(
        world.vault.try_claim(&user, &world.user(), &user),
        Err(Ok(Error::UnknownAsset))
    );
}

/// Collateral that starts taking a 1% transfer fee after it was listed.
#[contract]
struct FeeToken;

#[contracttype]
enum FeeKey {
    Balance(Address),
    FeeOn,
}

#[contractimpl]
impl FeeToken {
    pub fn decimals(_env: Env) -> u32 {
        7
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&FeeKey::Balance(id))
            .unwrap_or(0)
    }

    pub fn mint(env: Env, to: Address, amount: i128) {
        let balance = Self::balance(env.clone(), to.clone()) + amount;
        env.storage()
            .persistent()
            .set(&FeeKey::Balance(to), &balance);
    }

    pub fn enable_fee(env: Env) {
        env.storage().persistent().set(&FeeKey::FeeOn, &true);
    }

    pub fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        let fee = if env.storage().persistent().has(&FeeKey::FeeOn) {
            amount / 100
        } else {
            0
        };
        Self::mint(env.clone(), from, -amount);
        Self::mint(env, to.address(), amount - fee);
    }
}

#[test]
fn fee_on_transfer_collateral_cannot_mint() {
    let world = World::uninitialized(demo_basket());
    let fee_token = FeeTokenClient::new(&world.env, &world.env.register(FeeToken, ()));
    fee_token.mint(&world.admin, &(25 * USD));
    let mut configs = world.configs();
    configs.set(
        USDC as u32,
        AssetConfig {
            token: fee_token.address.clone(),
            ..world.config(USDC)
        },
    );
    world.vault.initialize(&configs, &world.seeds());

    let user = world.funded_user(1);
    fee_token.mint(&user, &(25 * USD));
    fee_token.enable_fee();
    assert_eq!(
        world
            .vault
            .try_mint_shares(&user, &DOLLAR_OF_SHARES, &world.no_max()),
        Err(Ok(Error::TransferMismatch))
    );
    assert_eq!(fee_token.balance(&user), 25 * USD);
}

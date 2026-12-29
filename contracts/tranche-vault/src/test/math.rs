//! Rounding, limits, and pools far too large for `i128` products.

use num_bigint::BigInt;

use super::common::*;
use super::scripted::ScriptedWorld;
use crate::math::*;
use crate::{EpochOutcome, Error};
use core::cmp::Ordering;

fn floor(a: i128, b: i128, denominator: i128) -> i128 {
    i128::try_from(BigInt::from(a) * b / denominator).unwrap()
}

#[test]
fn division_rounds_as_named_and_checks_its_range() {
    let env = &new_env();
    assert_eq!(mul_div_floor(env, 7, 3, 2), Ok(10));
    assert_eq!(mul_div_ceil(env, 7, 3, 2), Ok(11));
    assert_eq!(mul_div_ceil(env, 7, 4, 2), Ok(14));
    assert_eq!(mul_div_ceil(env, 0, 4, 2), Ok(0));
    for mul_div in [mul_div_floor, mul_div_ceil] {
        assert_eq!(mul_div(env, i128::MAX, i128::MAX, i128::MAX), Ok(i128::MAX));
        assert_eq!(mul_div(env, i128::MAX, 2, 1), Err(Error::MathOverflow));
        assert_eq!(mul_div(env, 1, 1, 0), Err(Error::MathOverflow));
        assert_eq!(mul_div(env, -1, 1, 1), Err(Error::MathOverflow));
        assert_eq!(mul_div(env, 1, 1, -1), Err(Error::MathOverflow));
    }
}

#[test]
fn scaling_by_bps_is_exact_at_any_size() {
    let env = &new_env();
    let sizes = [
        1,
        7,
        9_999,
        10_001,
        10i128.pow(19) + 3,
        i128::MAX / 3,
        i128::MAX,
    ];
    for (a, b, denominator) in sizes
        .into_iter()
        .flat_map(|a| sizes.map(|b| (a, b)))
        .flat_map(|(a, b)| sizes.map(|denominator| (a, b, denominator)))
    {
        let unscaled = BigInt::from(a) * b / denominator;
        let exact = BigInt::from(a) * b * 6_500 / (BigInt::from(denominator) * 10_000);
        let expected = match i128::try_from(unscaled) {
            Ok(_) => Ok(i128::try_from(exact).unwrap()),
            Err(_) => Err(Error::MathOverflow),
        };
        assert_eq!(mul_bps_div_floor(env, a, b, 6_500, denominator), expected);
    }
    assert_eq!(mul_bps_div_floor(env, 1, 1, 1, 0), Err(Error::MathOverflow));
}

#[test]
fn ratios_compare_exactly_at_any_size() {
    let env = &new_env();
    assert_eq!(compare_bps(env, 115, 100, 11_500), Ok(Ordering::Equal));
    assert_eq!(
        compare_bps(env, 1_149_999, 1_000_000, 11_500),
        Ok(Ordering::Less)
    );
    assert_eq!(compare_bps(env, 1, 0, 11_500), Ok(Ordering::Greater));
    let half = i128::MAX / 2;
    assert_eq!(
        compare_bps(env, i128::MAX, half, 20_000),
        Ok(Ordering::Greater)
    );
    assert_eq!(ratio_bps(env, 3, 2), 15_000);
    assert_eq!(ratio_bps(env, 1, 0), u32::MAX);
    assert_eq!(ratio_bps(env, i128::MAX, 1), u32::MAX);
}

/// Pools of about $10^19, where amounts times shares pass 10^58, twenty orders of
/// magnitude beyond `i128`. Every output is checked against `BigInt`.
#[test]
fn enormous_pools_trade_exactly() {
    let raw = DOLLAR + 1;
    let world = ScriptedWorld::new(USD, raw);
    let vault = &world.vault;
    let value = |weusd: i128| floor(weusd, USD, raw);
    let unit = 1_000_000_000_000_000_000 * DOLLAR;
    world.weusd.faucet(&world.admin, &(15 * unit));
    vault.initialize(&(10 * unit), &(5 * unit));

    let user = world.funded_user(4 * unit + 3);
    let state = vault.tranche_state();
    let shares = vault.mint_senior(&user, &(unit + 1), &0);
    let usd = value(unit + 1);
    assert_eq!(
        shares,
        floor(usd, state.total_senior_shares, state.senior_nav_usd)
    );
    let state = vault.tranche_state();
    let xbasket = vault.mint_junior(&user, &(3 * unit + 1), &0);
    let usd = value(3 * unit + 1);
    assert_eq!(
        xbasket,
        floor(usd, state.total_junior_shares, state.junior_nav_usd)
    );

    world.weusd.set_price(&(3 * USD), &(2 * raw));
    let state = vault.tranche_state();
    let rate = state.current_weusd_rate;
    let raw_yield = BigInt::from(state.senior_nav_usd) * (rate - state.hwm_rate) * 6_500
        / (BigInt::from(state.hwm_rate) * 10_000);
    assert_eq!(vault.sync_epoch(), EpochOutcome::PositiveRebase);
    let gained = vault.total_supply() - state.senior_nav_usd;
    assert_eq!(BigInt::from(gained), raw_yield);

    let state = vault.tranche_state();
    let owed = floor(state.senior_nav_usd, shares, state.total_senior_shares);
    assert_eq!(
        vault.redeem_senior_all(&user, &user, &0),
        floor(state.weusd_balance, owed, state.total_nav_usd)
    );
    let state = vault.tranche_state();
    let owed = floor(state.junior_nav_usd, xbasket, state.total_junior_shares);
    assert_eq!(
        vault.redeem_junior(&user, &xbasket, &user, &0),
        floor(state.weusd_balance, owed, state.total_nav_usd)
    );
    assert_eq!(vault.total_senior_shares(), vault.locked_seed_shares());
}

#[test]
fn values_beyond_i128_fail_cleanly() {
    let world = ScriptedWorld::new(USD, DOLLAR);
    let vault = &world.vault;
    world.weusd.faucet(&world.admin, &(150 * DOLLAR));
    vault.initialize(&(100 * DOLLAR), &(50 * DOLLAR));
    let user = world.funded_user(2 * DOLLAR);
    vault.mint_junior(&user, &DOLLAR, &0);
    vault.mint_senior(&user, &DOLLAR, &0);
    let whale = world.funded_user(100 * DOLLAR);

    // One weUSD worth 10^36 stroops: the pool's NAV is just below `i128::MAX`.
    world.weusd.set_price(&10i128.pow(36), &DOLLAR);
    assert_eq!(vault.tranche_state().total_nav_usd, 152 * 10i128.pow(36));
    // More would not fit, but paying sUSD its gains and leaving still work.
    assert_eq!(
        vault.try_mint_junior(&whale, &(100 * DOLLAR), &0),
        Err(Ok(Error::MathOverflow))
    );
    vault.redeem_junior(&user, &DOLLAR, &user, &0);
    assert_eq!(vault.tranche_state().hwm_rate, 10i128.pow(36));
    vault.redeem_senior_all(&user, &user, &0);
    assert_eq!(vault.sync_epoch(), EpochOutcome::Buffered);
}

#[test]
fn collateral_worth_nothing_blocks_trades_but_not_share_transfers() {
    let world = ScriptedWorld::new(USD, DOLLAR);
    let vault = &world.vault;
    world.weusd.faucet(&world.admin, &(150 * DOLLAR));
    vault.initialize(&(100 * DOLLAR), &(50 * DOLLAR));
    let user = world.funded_user(3 * DOLLAR);
    vault.mint_senior(&user, &(2 * DOLLAR), &0);

    world.weusd.set_price(&0, &DOLLAR);
    assert_eq!(vault.balance(&user), 0);
    assert_eq!(vault.total_supply(), 0);
    assert_eq!(vault.tranche_state().cr_bps, 0);
    let zero_nav = Err(Ok(Error::ZeroNav));
    assert_eq!(vault.try_redeem_senior(&user, &DOLLAR, &user, &0), zero_nav);
    assert_eq!(vault.try_shares_from_assets(&1), zero_nav);
    assert_eq!(
        vault.try_mint_senior(&user, &DOLLAR, &0),
        Err(Ok(Error::SeniorInsolvent))
    );
    vault.transfer_shares(&user, &world.admin, &DOLLAR);

    // sUSD's claim outlives even that: a full recovery makes everyone whole.
    assert_eq!(vault.sync_epoch(), EpochOutcome::Shortfall);
    world.weusd.set_price(&USD, &DOLLAR);
    let state = vault.tranche_state();
    assert_eq!(state.senior_nav_usd, 102 * USD);
    assert_eq!(state.junior_nav_usd, 50 * USD);
    assert_eq!(vault.balance(&user), USD);
    vault.mint_senior(&user, &DOLLAR, &0);
}

/// The mark and a further rise are both so large that their product with sUSD's
/// NAV and its share exceeds 256 bits.
#[test]
fn no_representable_price_stops_senior_from_leaving() {
    let world = ScriptedWorld::new(USD, DOLLAR);
    let vault = &world.vault;
    world.weusd.faucet(&world.admin, &(68 * DOLLAR));
    vault.initialize(&(50 * DOLLAR), &(18 * DOLLAR));
    let user = world.funded_user(DOLLAR);
    vault.mint_senior(&user, &DOLLAR, &0);
    let mut gain = BigInt::from(0);
    for price in [10i128.pow(36), 24 * 10i128.pow(35)] {
        world.weusd.set_price(&price, &DOLLAR);
        let state = vault.tranche_state();
        gain = BigInt::from(state.senior_nav_usd) * (price - state.hwm_rate) * 6_500;
        vault.redeem_senior(&user, &(DOLLAR / 4), &user, &0);
        assert_eq!(vault.tranche_state().hwm_rate, price);
    }
    assert!(gain > BigInt::from(1) << 256);
    vault.redeem_senior_all(&user, &user, &0);
}

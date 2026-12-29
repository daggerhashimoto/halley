//! Minting and redeeming both tranches.

use soroban_sdk::{
    testutils::{AuthorizedFunction, AuthorizedInvocation, Events as _},
    Address, Event as _, IntoVal, Symbol,
};

use super::common::*;
use crate::{events, Error, SHARES_PER_STROOP};

/// A pool where neither share price nor the weUSD rate is a round number.
fn uneven_world() -> World {
    let world = World::new();
    world.move_equities(737);
    world.vault.sync_epoch();
    world.senior_holder(13 * DOLLAR + 7_368_787);
    world.junior_holder(29 * DOLLAR + 1_299_709);
    world.move_equities(-91);
    world
}

#[test]
fn senior_trades_at_par() {
    let world = World::new();
    let user = world.funded_user(20 * DOLLAR);
    let vault = &world.vault;

    let shares = vault.mint_senior(&user, &(20 * DOLLAR), &(20 * DOLLAR));
    assert_eq!(shares, 20 * DOLLAR);
    assert_eq!(vault.shares_of(&user), shares);
    assert_eq!(vault.balance(&user), 20 * USD);
    assert_eq!(vault.total_supply(), 120 * USD);
    assert_eq!(world.weusd.balance(&user), 0);
    let state = vault.tranche_state();
    assert_eq!(state.senior_nav_usd, 120 * USD);
    assert_eq!(state.junior_nav_usd, 50 * USD);

    let to = world.user();
    let paid = vault.redeem_senior(&user, &(5 * DOLLAR), &to, &(5 * DOLLAR));
    assert_eq!(paid, 5 * DOLLAR);
    assert_eq!(world.weusd.balance(&to), 5 * DOLLAR);
    assert_eq!(vault.balance(&user), 15 * USD);
    assert_eq!(vault.tranche_state().junior_nav_usd, 50 * USD);
}

#[test]
fn junior_trades_at_its_share_of_junior_nav() {
    let world = World::new();
    let user = world.funded_user(20 * DOLLAR);
    let vault = &world.vault;

    let minted = vault.mint_junior(&user, &(20 * DOLLAR), &(20 * DOLLAR));
    assert_eq!(minted, 20 * DOLLAR);
    assert_eq!(world.xbasket.balance(&user), minted);
    assert_eq!(world.xbasket.total_supply(), 70 * DOLLAR);
    let state = vault.tranche_state();
    assert_eq!(state.senior_nav_usd, 100 * USD);
    assert_eq!(state.junior_nav_usd, 70 * USD);

    let to = world.user();
    let paid = vault.redeem_junior(&user, &(5 * DOLLAR), &to, &(5 * DOLLAR));
    assert_eq!(paid, 5 * DOLLAR);
    assert_eq!(world.weusd.balance(&to), 5 * DOLLAR);
    assert_eq!(world.xbasket.balance(&user), 15 * DOLLAR);
    assert_eq!(world.xbasket.total_supply(), 65 * DOLLAR);
}

#[test]
fn guarded_trades_stop_exactly_at_135_percent() {
    // At $150 / $100, x more senior leaves (150 + x) / (100 + x) = 135% at x = $42.86.
    let world = World::new();
    let user = world.funded_user(100 * DOLLAR);
    let vault = &world.vault;
    let too_low = Err(Ok(Error::CollateralRatioTooLow));
    let room = 428_571_428 * SHARES_PER_STROOP;
    assert_eq!(
        vault.try_mint_senior(&user, &(room + SHARES_PER_STROOP), &0),
        too_low
    );
    vault.mint_senior(&user, &room, &0);
    assert_eq!(vault.tranche_state().cr_bps, 13_500);

    // At $180 / $100, junior can take $45 before reaching 135%.
    let world = World::new();
    let vault = &world.vault;
    let user = world.junior_holder(30 * DOLLAR);
    assert_eq!(
        vault.try_redeem_junior(&user, &(30 * DOLLAR), &user, &0),
        Ok(Ok(30 * DOLLAR))
    );
    let user = world.junior_holder(7 * DOLLAR);
    world.senior_holder(60 * DOLLAR);
    // $217 / $160 leaves $1 of room.
    assert_eq!(
        vault.try_redeem_junior(&user, &(DOLLAR + SHARES_PER_STROOP), &user, &0),
        too_low
    );
    vault.redeem_junior(&user, &DOLLAR, &user, &0);
    let state = vault.tranche_state();
    assert_eq!(state.total_nav_usd * 100, state.senior_nav_usd * 135);
    assert!(!state.mint_senior_allowed && !state.redeem_junior_allowed);
}

#[test]
fn trades_that_raise_the_ratio_work_below_135_percent() {
    // $192 / $140 is 137%, until the basket loses 4%.
    let world = World::new();
    let senior = world.senior_holder(40 * DOLLAR);
    let junior = world.junior_holder(2 * DOLLAR);
    world.move_equities(-1_000);
    let vault = &world.vault;
    let state = vault.tranche_state();
    assert_eq!(state.cr_bps, 13_165);
    assert!(!state.mint_senior_allowed && !state.redeem_junior_allowed);

    let newcomer = world.funded_user(20 * DOLLAR);
    let too_low = Err(Ok(Error::CollateralRatioTooLow));
    assert_eq!(vault.try_mint_senior(&newcomer, &DOLLAR, &0), too_low);
    assert_eq!(vault.try_preview_mint_senior(&DOLLAR), too_low);
    assert_eq!(
        vault.try_redeem_junior(&junior, &DOLLAR, &junior, &0),
        too_low
    );
    assert_eq!(vault.try_preview_redeem_junior(&DOLLAR), too_low);

    vault.redeem_senior(&senior, &(10 * DOLLAR), &senior, &0);
    let after_redeem = vault.tranche_state().cr_bps;
    assert!(after_redeem > state.cr_bps && after_redeem < 13_500);
    vault.mint_junior(&newcomer, &(20 * DOLLAR), &0);
    let state = vault.tranche_state();
    assert!(state.cr_bps > 13_500);
    assert!(state.mint_senior_allowed && state.redeem_junior_allowed);
    vault.redeem_junior(&junior, &DOLLAR, &junior, &0);
}

#[test]
fn previews_match_execution() {
    let world = uneven_world();
    let vault = &world.vault;
    let user = world.funded_user(100 * DOLLAR);
    for weusd in [30_000_007, 777_777_777_777, 9 * DOLLAR + 1] {
        let shares = vault.preview_mint_senior(&weusd);
        assert_eq!(vault.mint_senior(&user, &weusd, &shares), shares);
        let xbasket = vault.preview_mint_junior(&weusd);
        assert_eq!(vault.mint_junior(&user, &weusd, &xbasket), xbasket);
        let out = vault.preview_redeem_senior(&(shares / 3));
        assert_eq!(vault.redeem_senior(&user, &(shares / 3), &user, &out), out);
        let out = vault.preview_redeem_junior(&(xbasket / 3));
        assert_eq!(vault.redeem_junior(&user, &(xbasket / 3), &user, &out), out);
    }
}

#[test]
fn slippage_limits_hold() {
    let world = uneven_world();
    let vault = &world.vault;
    let user = world.funded_user(10 * DOLLAR);
    let too_little = Err(Ok(Error::MinOutNotMet));

    let shares = vault.preview_mint_senior(&DOLLAR);
    assert_eq!(
        vault.try_mint_senior(&user, &DOLLAR, &(shares + 1)),
        too_little
    );
    vault.mint_senior(&user, &DOLLAR, &shares);
    let out = vault.preview_redeem_senior(&shares);
    assert_eq!(
        vault.try_redeem_senior(&user, &shares, &user, &(out + 1)),
        too_little
    );
    assert_eq!(
        vault.try_redeem_senior_all(&user, &user, &(out + 1)),
        too_little
    );

    let xbasket = vault.preview_mint_junior(&DOLLAR);
    assert_eq!(
        vault.try_mint_junior(&user, &DOLLAR, &(xbasket + 1)),
        too_little
    );
    vault.mint_junior(&user, &DOLLAR, &xbasket);
    let out = vault.preview_redeem_junior(&xbasket);
    assert_eq!(
        vault.try_redeem_junior(&user, &xbasket, &user, &(out + 1)),
        too_little
    );
}

#[test]
fn bad_amounts_are_rejected() {
    let world = World::new();
    let vault = &world.vault;
    let user = world.senior_holder(DOLLAR);
    world.fund(&user, DOLLAR);
    vault.mint_junior(&user, &DOLLAR, &0);
    for amount in [0, -1, i128::MIN] {
        let invalid = Err(Ok(Error::InvalidAmount));
        assert_eq!(vault.try_mint_senior(&user, &amount, &0), invalid);
        assert_eq!(vault.try_mint_junior(&user, &amount, &0), invalid);
        assert_eq!(vault.try_redeem_senior(&user, &amount, &user, &0), invalid);
        assert_eq!(
            vault.try_redeem_senior_amount(&user, &amount, &user, &0),
            invalid
        );
        assert_eq!(vault.try_redeem_junior(&user, &amount, &user, &0), invalid);
        assert_eq!(vault.try_preview_mint_senior(&amount), invalid);
        assert_eq!(vault.try_preview_redeem_senior(&amount), invalid);
        assert_eq!(vault.try_preview_mint_junior(&amount), invalid);
        assert_eq!(vault.try_preview_redeem_junior(&amount), invalid);
    }
    let nobody = world.user();
    assert_eq!(
        vault.try_redeem_senior_all(&nobody, &nobody, &0),
        Err(Ok(Error::InvalidAmount))
    );
    // Worth less than one stroop of USD.
    let dust = Err(Ok(Error::ZeroOutput));
    assert_eq!(
        vault.try_mint_senior(&user, &(SHARES_PER_STROOP - 1), &0),
        dust
    );
    assert_eq!(
        vault.try_mint_junior(&user, &(SHARES_PER_STROOP - 1), &0),
        dust
    );
    assert_eq!(vault.try_redeem_senior(&user, &1, &user, &0), dust);
    assert_eq!(vault.try_redeem_junior(&user, &1, &user, &0), dust);
}

#[test]
fn nobody_redeems_more_than_they_hold_or_pays_the_vault() {
    let world = World::new();
    let vault = &world.vault;
    let user = world.senior_holder(10 * DOLLAR);
    let junior = world.junior_holder(10 * DOLLAR);
    let short = Err(Ok(Error::InsufficientShares));
    assert_eq!(
        vault.try_redeem_senior(&user, &(10 * DOLLAR + 1), &user, &0),
        short
    );
    assert_eq!(
        vault.try_redeem_senior_amount(&user, &(10 * USD + 1), &user, &0),
        Err(Ok(Error::InsufficientBalance))
    );
    assert!(vault
        .try_redeem_junior(&junior, &(10 * DOLLAR + 1), &junior, &0)
        .is_err());
    assert_eq!(vault.try_preview_redeem_senior(&(110 * DOLLAR + 1)), short);
    assert_eq!(vault.try_preview_redeem_junior(&(60 * DOLLAR + 1)), short);
    assert!(vault.try_mint_senior(&world.user(), &DOLLAR, &0).is_err());

    let own = &vault.address;
    let invalid = Err(Ok(Error::InvalidRecipient));
    assert_eq!(vault.try_redeem_senior(&user, &DOLLAR, own, &0), invalid);
    assert_eq!(
        vault.try_redeem_senior_amount(&user, &USD, own, &0),
        invalid
    );
    assert_eq!(vault.try_redeem_senior_all(&user, own, &0), invalid);
    assert_eq!(vault.try_redeem_junior(&junior, &DOLLAR, own, &0), invalid);
}

#[test]
fn redeeming_the_displayed_balance_leaves_no_dust() {
    let world = uneven_world();
    let vault = &world.vault;
    for weusd in [15_485_863_001, DOLLAR + 37, 32_452_843_000_019] {
        let user = world.senior_holder(weusd);
        let total = vault.total_senior_shares();
        let shares = vault.shares_of(&user);
        vault.redeem_senior_amount(&user, &vault.balance(&user), &user, &0);
        assert_eq!(vault.shares_of(&user), 0);
        assert_eq!(vault.total_senior_shares(), total - shares);

        // Out and back costs or gains only rounding dust.
        let kept = world.weusd.balance(&user);
        assert!((weusd - kept).abs() <= 3 * SHARES_PER_STROOP);

        let user = world.senior_holder(weusd);
        vault.redeem_senior_all(&user, &user, &0);
        assert_eq!(vault.shares_of(&user), 0);
    }
}

#[test]
fn redeeming_a_partial_amount_rounds_against_the_redeemer() {
    let world = uneven_world();
    let vault = &world.vault;
    let user = world.senior_holder(9 * DOLLAR);
    for amount in [1, 3, 9_999_991, 2 * USD] {
        let before = (vault.shares_of(&user), vault.balance(&user));
        let state = vault.tranche_state();
        vault.redeem_senior_amount(&user, &amount, &user, &0);
        let burned = before.0 - vault.shares_of(&user);
        let exact = amount * state.total_senior_shares;
        assert!(burned * state.senior_nav_usd >= exact);
        assert!((burned - 1) * state.senior_nav_usd < exact);
        assert!((amount..=amount + 1).contains(&(before.1 - vault.balance(&user))));
    }
}

#[test]
fn donated_weusd_belongs_to_junior() {
    let world = World::new();
    let alice = world.senior_holder(10 * DOLLAR);
    let bob = world.junior_holder(10 * DOLLAR);
    let donor = world.funded_user(60 * DOLLAR);
    world
        .weusd
        .transfer(&donor, &world.vault.address, &(60 * DOLLAR));
    assert_eq!(world.vault.balance(&alice), 10 * USD);
    assert_eq!(world.junior_value(&bob), 20 * USD);

    // The inflated price still cannot round a newcomer's deposit away.
    let carol = world.junior_holder(DOLLAR);
    assert!((USD - 1..=USD).contains(&world.junior_value(&carol)));
}

fn call(
    world: &World,
    contract: &Address,
    function: &str,
    args: soroban_sdk::Vec<soroban_sdk::Val>,
) -> AuthorizedFunction {
    AuthorizedFunction::Contract((contract.clone(), Symbol::new(&world.env, function), args))
}

#[test]
fn deposits_take_one_signature_and_no_allowance() {
    let world = World::new();
    let user = world.funded_user(4 * DOLLAR);
    let env = &world.env;
    let vault = &world.vault;
    let nested = AuthorizedInvocation {
        function: call(
            &world,
            &world.weusd.address,
            "transfer",
            (&user, &vault.address, DOLLAR).into_val(env),
        ),
        sub_invocations: std::vec![],
    };
    let signed = |function| AuthorizedInvocation {
        function: call(
            &world,
            &vault.address,
            function,
            (&user, DOLLAR, 1i128).into_val(env),
        ),
        sub_invocations: std::vec![nested.clone()],
    };
    vault.mint_senior(&user, &DOLLAR, &1);
    assert_eq!(
        env.auths(),
        std::vec![(user.clone(), signed("mint_senior"))]
    );
    vault.mint_junior(&user, &DOLLAR, &1);
    assert_eq!(
        env.auths(),
        std::vec![(user.clone(), signed("mint_junior"))]
    );
}

#[test]
fn redemptions_take_one_plain_signature() {
    let world = World::new();
    let user = world.senior_holder(4 * DOLLAR);
    world.fund(&user, 4 * DOLLAR);
    let env = &world.env;
    let vault = &world.vault;
    vault.mint_junior(&user, &(4 * DOLLAR), &1);
    let signed = |function| AuthorizedInvocation {
        function: call(
            &world,
            &vault.address,
            function,
            (&user, DOLLAR, &user, 1i128).into_val(env),
        ),
        sub_invocations: std::vec![],
    };
    vault.redeem_senior(&user, &DOLLAR, &user, &1);
    assert_eq!(
        env.auths(),
        std::vec![(user.clone(), signed("redeem_senior"))]
    );
    // `burn_by_vault` asks the user for nothing more.
    vault.redeem_junior(&user, &DOLLAR, &user, &1);
    assert_eq!(
        env.auths(),
        std::vec![(user.clone(), signed("redeem_junior"))]
    );
}

#[test]
fn trades_require_the_user() {
    let world = World::new();
    let user = world.senior_holder(4 * DOLLAR);
    world.fund(&user, 8 * DOLLAR);
    let vault = &world.vault;
    vault.mint_junior(&user, &(4 * DOLLAR), &1);
    let thief = world.user();
    world.env.set_auths(&[]);
    assert!(vault.try_mint_senior(&user, &DOLLAR, &0).is_err());
    assert!(vault.try_mint_junior(&user, &DOLLAR, &0).is_err());
    assert!(vault.try_redeem_senior(&user, &DOLLAR, &thief, &0).is_err());
    assert!(vault
        .try_redeem_senior_amount(&user, &USD, &thief, &0)
        .is_err());
    assert!(vault.try_redeem_senior_all(&user, &thief, &0).is_err());
    assert!(vault.try_redeem_junior(&user, &DOLLAR, &thief, &0).is_err());
    assert_eq!(world.weusd.balance(&thief), 0);
}

#[test]
fn trades_emit_sep41_and_tranche_events() {
    let world = World::new();
    let user = world.funded_user(20 * DOLLAR);
    let to = world.user();
    let env = &world.env;
    let vault = &world.vault;
    let emitted = || env.events().all().filter_by_contract(&vault.address);

    vault.mint_senior(&user, &(10 * DOLLAR), &1);
    let mint = events::Mint {
        to: user.clone(),
        amount: 10 * USD,
    };
    let mint_senior = events::MintSenior {
        user: user.clone(),
        weusd_in: 10 * DOLLAR,
        deposit_usd: 10 * USD,
        shares: 10 * DOLLAR,
    };
    assert_eq!(
        emitted(),
        std::vec![
            mint.to_xdr(env, &vault.address),
            mint_senior.to_xdr(env, &vault.address)
        ]
    );

    vault.redeem_senior(&user, &(3 * DOLLAR), &to, &1);
    let burn = events::Burn {
        from: user.clone(),
        amount: 3 * USD,
    };
    let redeem_senior = events::RedeemSenior {
        user: user.clone(),
        to: to.clone(),
        shares: 3 * DOLLAR,
        usd_owed: 3 * USD,
        weusd_out: 3 * DOLLAR,
    };
    assert_eq!(
        emitted(),
        std::vec![
            burn.to_xdr(env, &vault.address),
            redeem_senior.to_xdr(env, &vault.address)
        ]
    );

    vault.mint_junior(&user, &(10 * DOLLAR), &1);
    let mint_junior = events::MintJunior {
        user: user.clone(),
        weusd_in: 10 * DOLLAR,
        deposit_usd: 10 * USD,
        xbasket: 10 * DOLLAR,
    };
    assert_eq!(
        emitted(),
        std::vec![mint_junior.to_xdr(env, &vault.address)]
    );

    vault.redeem_junior(&user, &(3 * DOLLAR), &to, &1);
    let redeem_junior = events::RedeemJunior {
        user,
        to,
        xbasket: 3 * DOLLAR,
        usd_owed: 3 * USD,
        weusd_out: 3 * DOLLAR,
    };
    assert_eq!(
        emitted(),
        std::vec![redeem_junior.to_xdr(env, &vault.address)]
    );
}

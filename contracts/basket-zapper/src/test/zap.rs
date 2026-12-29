use elastic_vault::{AssetConfig, ElasticVault, ElasticVaultClient, Sep40Asset};
use mock_rwa_faucet::{
    mock_token::{MockToken, MockTokenClient},
    stress_oracle::{Asset, Feed, Quote, ShockGroup, Source, StressOracle},
};
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation, MockAuth, MockAuthInvoke},
    Address, Env, IntoVal, String, Symbol, Vec,
};
use weusd_wrapper::WeUsd;

use super::{common::*, mock_dex::MockAquariusPool};
use crate::{
    AquariusRoute, BasketZapper, BasketZapperClient, Error, PoolRoute, SushiV3Route, Target,
};

// ---- Core Roundtrips Across All 4 Targets ----

#[test]
fn zap_in_and_out_all_four_targets_exact_preview_and_zero_dust() {
    let w = World::new();

    for target in [Target::Eusd, Target::WeUsd, Target::SUsd, Target::XBasket] {
        let shares_out = 500 * SHARE; // ~$500
        let quote = w.zapper.preview_zap_in(&target, &shares_out);
        assert!(quote.total_usdc_in > 495 * USDC_UNIT && quote.total_usdc_in < 505 * USDC_UNIT);

        let max_usdc_in = quote.total_usdc_in + 5 * USDC_UNIT;
        let leg_caps = w.leg_caps(&quote.usdc_per_leg, 100);
        // Tranche mints run after `ElasticVault::mint_shares` ceil rounding, which
        // can shift `junior_nav` by 1–2 stroops of USD; allow 1 bps on sUSD and xBASKET.
        let min_target = match target {
            Target::Eusd | Target::WeUsd => quote.target_out,
            Target::SUsd | Target::XBasket => quote.target_out * 9_999 / 10_000,
        };
        let alice = w.funded_usdc_user(max_usdc_in);

        let res = w.zapper.zap_in(
            &alice,
            &target,
            &shares_out,
            &max_usdc_in,
            &leg_caps,
            &min_target,
            &(NOW + 60),
        );

        // Preview matches USDC spent & per-leg spend to the exact single stroop.
        assert_eq!(res.usdc_spent, quote.total_usdc_in);
        assert_eq!(res.usdc_refunded, max_usdc_in - quote.total_usdc_in);
        assert_eq!(res.usdc_per_leg, quote.usdc_per_leg);
        assert_eq!(res.eusd_shares, shares_out);
        match target {
            Target::Eusd | Target::WeUsd => assert_eq!(res.target_out, quote.target_out),
            Target::SUsd | Target::XBasket => {
                let diff = (res.target_out - quote.target_out).abs();
                assert!(diff * 10_000 <= quote.target_out, "diff={diff}");
            }
        }
        assert_eq!(w.usdc.balance(&alice), res.usdc_refunded);
        w.assert_zapper_empty();
        w.assert_user_holds_no_reserve_dust(&alice);

        // Verify user actually holds the delivered target position.
        match target {
            Target::Eusd => assert_eq!(w.eusd.shares_of(&alice), res.target_out),
            Target::WeUsd => assert_eq!(w.weusd.balance(&alice), res.target_out),
            Target::SUsd => assert_eq!(w.tranche.shares_of(&alice), res.target_out),
            Target::XBasket => assert_eq!(w.xbasket.balance(&alice), res.target_out),
        }

        // Now zap_out the full position back to USDC.
        let out_quote = w.zapper.preview_zap_out(&target, &res.target_out);
        let leg_floors = w.leg_floors(&out_quote.usdc_per_leg, 50);
        let usdc_before = w.usdc.balance(&alice);

        let out_res = w.zapper.zap_out(
            &alice,
            &target,
            &res.target_out,
            &out_quote.total_usdc_out,
            &leg_floors,
            &(NOW + 60),
        );

        assert_eq!(out_res.usdc_out, out_quote.total_usdc_out);
        assert_eq!(out_res.usdc_per_leg, out_quote.usdc_per_leg);
        assert_eq!(w.usdc.balance(&alice), usdc_before + out_res.usdc_out);
        // Round-trip pays AMM fees (strictly less USDC out than spent).
        assert!(out_res.usdc_out < res.usdc_spent);
        assert!(out_res.usdc_out > res.usdc_spent * 995 / 1000);
        w.assert_zapper_empty();
        w.assert_user_holds_no_reserve_dust(&alice);
    }
}

// ---- REAL Non-Mocked Soroban Nested Authorization Verification ----

#[test]
fn real_soroban_auth_without_mock_all_auths_for_zap_in_and_out() {
    let w = World::compiled();
    let shares_out = 200 * SHARE;

    for target in [Target::Eusd, Target::WeUsd, Target::SUsd, Target::XBasket] {
        // Compute quote & fund user while mock_all_auths is active for faucet setup.
        let quote = w.zapper.preview_zap_in(&target, &shares_out);
        let max_usdc_in = quote.total_usdc_in + 2 * USDC_UNIT;
        let leg_caps = w.leg_caps(&quote.usdc_per_leg, 100);
        let min_target = match target {
            Target::Eusd | Target::WeUsd => quote.target_out,
            Target::SUsd | Target::XBasket => quote.target_out * 9_999 / 10_000,
        };
        let alice = w.funded_usdc_user(max_usdc_in);

        // Switch off `mock_all_auths` completely: only authorize `alice`'s single
        // top-level `zap_in` + nested `usdc.transfer(alice, zapper, max_usdc_in)`.
        // Every cross-contract auth by `BasketZapper` (Sushi V3 x2, Aquarius,
        // ElasticVault, WeUsd, TrancheVault) is enforced by the REAL Soroban host!
        w.env.set_auths(&[]);
        let res = w
            .zapper
            .mock_auths(&[MockAuth {
                address: &alice,
                invoke: &MockAuthInvoke {
                    contract: &w.zapper.address,
                    fn_name: "zap_in",
                    args: (
                        &alice,
                        target,
                        shares_out,
                        max_usdc_in,
                        &leg_caps,
                        min_target,
                        NOW + 60,
                    )
                        .into_val(&w.env),
                    sub_invokes: &[MockAuthInvoke {
                        contract: &w.usdc.address,
                        fn_name: "transfer",
                        args: (&alice, &w.zapper.address, max_usdc_in).into_val(&w.env),
                        sub_invokes: &[],
                    }],
                },
            }])
            .zap_in(
                &alice,
                &target,
                &shares_out,
                &max_usdc_in,
                &leg_caps,
                &min_target,
                &(NOW + 60),
            );
        assert!(res.target_out >= min_target);
        w.assert_zapper_empty();

        // Also prove real non-mocked auth for `zap_out`!
        let out_quote = w.zapper.preview_zap_out(&target, &res.target_out);
        let leg_floors = w.leg_floors(&out_quote.usdc_per_leg, 50);
        let (pull_contract, pull_fn) = match target {
            Target::Eusd => (&w.eusd.address, "transfer_shares"),
            Target::WeUsd => (&w.weusd.address, "transfer"),
            Target::SUsd => (&w.tranche.address, "transfer_shares"),
            Target::XBasket => (&w.xbasket.address, "transfer"),
        };

        let out_res = w
            .zapper
            .mock_auths(&[MockAuth {
                address: &alice,
                invoke: &MockAuthInvoke {
                    contract: &w.zapper.address,
                    fn_name: "zap_out",
                    args: (
                        &alice,
                        target,
                        res.target_out,
                        out_quote.total_usdc_out,
                        &leg_floors,
                        NOW + 60,
                    )
                        .into_val(&w.env),
                    sub_invokes: &[MockAuthInvoke {
                        contract: pull_contract,
                        fn_name: pull_fn,
                        args: (&alice, &w.zapper.address, res.target_out).into_val(&w.env),
                        sub_invokes: &[],
                    }],
                },
            }])
            .zap_out(
                &alice,
                &target,
                &res.target_out,
                &out_quote.total_usdc_out,
                &leg_floors,
                &(NOW + 60),
            );
        assert_eq!(out_res.usdc_out, out_quote.total_usdc_out);
        w.assert_zapper_empty();

        // Re-enable mock_all_auths for the next iteration's faucet setup.
        w.env.mock_all_auths();
    }
}

// ---- Generous Per-Leg Caps + Tight Global Budget (Aquarius Upfront Pull Safety) ----

#[test]
fn generous_per_leg_caps_above_global_max_never_starve_aquarius_pull() {
    let w = World::new();
    let shares_out = 1_000 * SHARE;
    let quote = w.zapper.preview_zap_in(&Target::Eusd, &shares_out);

    // Give each leg a generous +20% cap whose sum far exceeds `max_usdc_in`,
    // while setting `max_usdc_in` to the exact quoted total (+1 stroop).
    let max_usdc_in = quote.total_usdc_in + 1;
    let leg_caps = w.leg_caps(&quote.usdc_per_leg, 2_000);
    let alice = w.funded_usdc_user(max_usdc_in);

    let res = w.zapper.zap_in(
        &alice,
        &Target::Eusd,
        &shares_out,
        &max_usdc_in,
        &leg_caps,
        &shares_out,
        &(NOW + 60),
    );
    assert_eq!(res.usdc_spent, quote.total_usdc_in);
    assert_eq!(res.usdc_refunded, 1);
    assert_eq!(w.usdc.balance(&alice), 1);
    w.assert_zapper_empty();
}

// ---- DirectInput Route (Basket Containing USDC Itself) ----

#[test]
fn direct_input_route_earmarks_usdc_safely_before_aquarius_swap() {
    let env = new_env();
    let admin = Address::generate(&env);
    let reg = |sym: &str| {
        let s = String::from_str(&env, sym);
        let id = env.register(MockToken, (&admin, 7u32, &s, &s));
        MockTokenClient::new(&env, &id)
    };
    let usdc = reg("USDC");
    let cetes = reg("CETES");

    let feeds = Vec::from_array(
        &env,
        [
            Feed {
                asset: Asset::Other(Symbol::new(&env, "USDC")),
                group: ShockGroup::None,
                base_price: 10_000_000 * 10_000_000,
                source: Source::Simulated,
                quote: Quote::Usd,
            },
            Feed {
                asset: Asset::Other(Symbol::new(&env, "CETES")),
                group: ShockGroup::Bond,
                base_price: 10_000_000 * 10_000_000,
                source: Source::Simulated,
                quote: Quote::Usd,
            },
        ],
    );
    let oracle_id = env.register(StressOracle, (&admin, feeds));
    usdc.faucet_mint(&admin, &(50 * USDC_UNIT));
    cetes.faucet_mint(&admin, &(50 * USDC_UNIT));

    let mk_cfg = |tok: &Address, sym: &str| AssetConfig {
        token: tok.clone(),
        token_decimals: 7,
        oracle: oracle_id.clone(),
        oracle_asset: Sep40Asset::Other(Symbol::new(&env, sym)),
        oracle_decimals: 14,
        use_median: false,
        max_staleness_secs: 3600,
        max_deviation_bps: 1_000,
        min_price_usd: 1,
        max_price_usd: 100 * USDC_UNIT,
    };
    let eusd_id = env.register(ElasticVault, (&admin,));
    let eusd = ElasticVaultClient::new(&env, &eusd_id);
    eusd.initialize(
        &Vec::from_array(
            &env,
            [
                mk_cfg(&usdc.address, "USDC"),
                mk_cfg(&cetes.address, "CETES"),
            ],
        ),
        &Vec::from_array(&env, [50 * USDC_UNIT, 50 * USDC_UNIT]),
    );
    let weusd_id = env.register(WeUsd, (&eusd_id,));

    let aqua_id = env.register(MockAquariusPool, (&cetes.address, &usdc.address, 10u32));
    usdc.faucet_mint(&aqua_id, &(1_000_000 * USDC_UNIT));
    cetes.faucet_mint(&aqua_id, &(1_000_000 * USDC_UNIT));

    let routes = Vec::from_array(
        &env,
        [
            PoolRoute::DirectInput,
            PoolRoute::Aquarius(AquariusRoute {
                pool: aqua_id,
                usdc_idx: 1,
                asset_idx: 0,
            }),
        ],
    );
    let none_tv: Option<Address> = None;
    let zapper_id = env.register(
        BasketZapper,
        (
            &admin,
            &usdc.address,
            &eusd_id,
            &weusd_id,
            &none_tv,
            &routes,
        ),
    );
    let zapper = BasketZapperClient::new(&env, &zapper_id);

    // A zapper without a tranche vault rejects sUSD and xBASKET cleanly.
    let alice = Address::generate(&env);
    usdc.faucet_mint(&alice, &(200 * USDC_UNIT));
    let err = zapper.try_zap_in(
        &alice,
        &Target::SUsd,
        &(100 * SHARE),
        &(120 * USDC_UNIT),
        &Vec::from_array(&env, [60 * USDC_UNIT, 60 * USDC_UNIT]),
        &1,
        &(NOW + 60),
    );
    assert_eq!(err, Err(Ok(Error::TrancheNotConfigured)));

    // Zap in with generous Aquarius leg cap (100 USDC) while total budget is tight:
    // DirectInput's 50 USDC must remain untouched when Aquarius pulls `eff_max_i`.
    let q = zapper.preview_zap_in(&Target::Eusd, &(100 * SHARE));
    let tight_max = q.total_usdc_in + 5;
    let res = zapper.zap_in(
        &alice,
        &Target::Eusd,
        &(100 * SHARE),
        &tight_max,
        &Vec::from_array(&env, [60 * USDC_UNIT, 100 * USDC_UNIT]),
        &(100 * SHARE),
        &(NOW + 60),
    );
    assert_eq!(res.usdc_spent, q.total_usdc_in);
    assert_eq!(eusd.shares_of(&alice), 100 * SHARE);
    assert_eq!(usdc.balance(&zapper_id), 0);
    assert_eq!(cetes.balance(&zapper_id), 0);

    // Zap out back to USDC.
    let q_out = zapper.preview_zap_out(&Target::Eusd, &(100 * SHARE));
    let out = zapper.zap_out(
        &alice,
        &Target::Eusd,
        &(100 * SHARE),
        &q_out.total_usdc_out,
        &Vec::from_array(&env, [0, 0]),
        &(NOW + 60),
    );
    assert_eq!(out.usdc_out, q_out.total_usdc_out);
    assert_eq!(usdc.balance(&zapper_id), 0);
    assert_eq!(cetes.balance(&zapper_id), 0);
}

// ---- Stray Donation Immunity ----

#[test]
fn stray_donations_to_zapper_never_skew_accounting_or_brick_zaps() {
    let w = World::new();
    // Donate stray tokens directly to BasketZapper before any user zaps.
    w.usdc.faucet_mint(&w.zapper.address, &(77 * USDC_UNIT));
    w.dejaaa.faucet_mint(&w.zapper.address, &(3 * E18));
    w.dejtrsy.faucet_mint(&w.zapper.address, &(2 * E18));
    w.cetes.faucet_mint(&w.zapper.address, &(50 * USDC_UNIT));

    let shares_out = 250 * SHARE;
    let q = w.zapper.preview_zap_in(&Target::SUsd, &shares_out);
    let max_in = q.total_usdc_in + 10 * USDC_UNIT;
    let alice = w.funded_usdc_user(max_in);

    let res = w.zapper.zap_in(
        &alice,
        &Target::SUsd,
        &shares_out,
        &max_in,
        &w.leg_caps(&q.usdc_per_leg, 100),
        &q.target_out,
        &(NOW + 60),
    );
    assert_eq!(res.usdc_spent, q.total_usdc_in);
    assert_eq!(w.usdc.balance(&alice), max_in - q.total_usdc_in);
    // Zapper retains exact pre-existing donations, nothing more, nothing less.
    assert_eq!(w.usdc.balance(&w.zapper.address), 77 * USDC_UNIT);
    assert_eq!(w.dejaaa.balance(&w.zapper.address), 3 * E18);
    assert_eq!(w.dejtrsy.balance(&w.zapper.address), 2 * E18);
    assert_eq!(w.cetes.balance(&w.zapper.address), 50 * USDC_UNIT);

    // Zap out also accounts via strict balance delta.
    let q_out = w.zapper.preview_zap_out(&Target::SUsd, &res.target_out);
    let alice_usdc_before = w.usdc.balance(&alice);
    let out = w.zapper.zap_out(
        &alice,
        &Target::SUsd,
        &res.target_out,
        &q_out.total_usdc_out,
        &w.leg_floors(&q_out.usdc_per_leg, 50),
        &(NOW + 60),
    );
    assert_eq!(out.usdc_out, q_out.total_usdc_out);
    assert_eq!(w.usdc.balance(&alice), alice_usdc_before + out.usdc_out);
    assert_eq!(w.usdc.balance(&w.zapper.address), 77 * USDC_UNIT);
    assert_eq!(w.dejaaa.balance(&w.zapper.address), 3 * E18);
    assert_eq!(w.dejtrsy.balance(&w.zapper.address), 2 * E18);
    assert_eq!(w.cetes.balance(&w.zapper.address), 50 * USDC_UNIT);
}

// ---- Security & Error Guards ----

#[test]
fn guards_reject_deadline_pause_slippage_partial_fill_and_invalid_user() {
    let w = World::new();
    let shares_out = 100 * SHARE;
    let q = w.zapper.preview_zap_in(&Target::Eusd, &shares_out);
    let max_in = q.total_usdc_in + 5 * USDC_UNIT;
    let caps = w.leg_caps(&q.usdc_per_leg, 100);
    let alice = w.funded_usdc_user(max_in);

    // 1. Expired deadline
    assert_eq!(
        w.zapper.try_zap_in(
            &alice,
            &Target::Eusd,
            &shares_out,
            &max_in,
            &caps,
            &shares_out,
            &(NOW - 1),
        ),
        Err(Ok(Error::DeadlineExpired))
    );

    // 2. Paused zapper
    w.zapper.set_paused(&true);
    assert!(w.zapper.paused());
    assert_eq!(
        w.zapper.try_zap_in(
            &alice,
            &Target::Eusd,
            &shares_out,
            &max_in,
            &caps,
            &shares_out,
            &(NOW + 60),
        ),
        Err(Ok(Error::Paused))
    );
    w.zapper.set_paused(&false);

    // 3. Invalid user (zapper itself or vault)
    assert_eq!(
        w.zapper.try_zap_in(
            &w.zapper.address,
            &Target::Eusd,
            &shares_out,
            &max_in,
            &caps,
            &shares_out,
            &(NOW + 60),
        ),
        Err(Ok(Error::InvalidUser))
    );

    // 4. Leg max USDC exceeded
    let mut tight_caps = caps.clone();
    tight_caps.set(0, q.usdc_per_leg.get_unchecked(0) - 1);
    assert_eq!(
        w.zapper.try_zap_in(
            &alice,
            &Target::Eusd,
            &shares_out,
            &max_in,
            &tight_caps,
            &shares_out,
            &(NOW + 60),
        ),
        Err(Ok(Error::LegMaxUsdcExceeded))
    );

    // 5. Global max USDC exceeded
    assert_eq!(
        w.zapper.try_zap_in(
            &alice,
            &Target::Eusd,
            &shares_out,
            &(q.total_usdc_in - 1),
            &caps,
            &shares_out,
            &(NOW + 60),
        ),
        Err(Ok(Error::MaxUsdcExceeded))
    );

    // 6. Min target out not met
    assert_eq!(
        w.zapper.try_zap_in(
            &alice,
            &Target::Eusd,
            &shares_out,
            &max_in,
            &caps,
            &(shares_out + 1),
            &(NOW + 60),
        ),
        Err(Ok(Error::MinTargetOutNotMet))
    );

    // 7. Partial fill on Sushi V3 must revert cleanly
    w.sushi_jaaa.set_partial_fill(&true);
    assert_eq!(
        w.zapper.try_zap_in(
            &alice,
            &Target::Eusd,
            &shares_out,
            &max_in,
            &caps,
            &shares_out,
            &(NOW + 60),
        ),
        Err(Ok(Error::InsufficientSwapOutput))
    );
    w.sushi_jaaa.set_partial_fill(&false);

    // Complete a valid zap_in, then verify zap_out slippage & deadline guards
    let res = w.zapper.zap_in(
        &alice,
        &Target::Eusd,
        &shares_out,
        &max_in,
        &caps,
        &shares_out,
        &(NOW + 60),
    );
    let q_out = w.zapper.preview_zap_out(&Target::Eusd, &res.target_out);
    let floors = w.leg_floors(&q_out.usdc_per_leg, 0);

    // Global min_usdc_out not met
    assert_eq!(
        w.zapper.try_zap_out(
            &alice,
            &Target::Eusd,
            &res.target_out,
            &(q_out.total_usdc_out + 1),
            &floors,
            &(NOW + 60),
        ),
        Err(Ok(Error::MinUsdcNotMet))
    );

    // Per-leg min_usdc not met (Sushi V3 leg)
    let mut strict_floors = floors.clone();
    strict_floors.set(0, q_out.usdc_per_leg.get_unchecked(0) + 1);
    assert_eq!(
        w.zapper.try_zap_out(
            &alice,
            &Target::Eusd,
            &res.target_out,
            &0,
            &strict_floors,
            &(NOW + 60),
        ),
        Err(Ok(Error::LegMinUsdcNotMet))
    );
}

// ---- Claim-Safe Zap Out (Never Strands Unpaid Claims Under Zapper) ----

#[contract]
pub struct FreezableToken;

#[soroban_sdk::contracttype]
enum FreezeKey {
    Bal(Address),
    Blocked(Address),
}

#[contractimpl]
impl FreezableToken {
    pub fn decimals(_env: Env) -> u32 {
        7
    }

    pub fn mint(env: Env, to: Address, amt: i128) {
        let cur: i128 = env
            .storage()
            .persistent()
            .get(&FreezeKey::Bal(to.clone()))
            .unwrap_or(0);
        env.storage()
            .persistent()
            .set(&FreezeKey::Bal(to), &(cur + amt));
    }

    pub fn set_blocked(env: Env, who: Address, blocked: bool) {
        env.storage()
            .persistent()
            .set(&FreezeKey::Blocked(who), &blocked);
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&FreezeKey::Bal(id))
            .unwrap_or(0)
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        let blocked: bool = env
            .storage()
            .persistent()
            .get(&FreezeKey::Blocked(to.clone()))
            .unwrap_or(false);
        assert!(!blocked, "recipient frozen");
        let fb = Self::balance(env.clone(), from.clone());
        assert!(fb >= amount, "insufficient");
        env.storage()
            .persistent()
            .set(&FreezeKey::Bal(from), &(fb - amount));
        let tb = Self::balance(env.clone(), to.clone());
        env.storage()
            .persistent()
            .set(&FreezeKey::Bal(to), &(tb + amount));
    }
}

#[test]
fn zap_out_reverts_on_partial_redemption_instead_of_stranding_claim() {
    let env = new_env();
    let admin = Address::generate(&env);
    let usdc_id = env.register(
        MockToken,
        (
            &admin,
            7u32,
            &String::from_str(&env, "USDC"),
            &String::from_str(&env, "USDC"),
        ),
    );
    let usdc = MockTokenClient::new(&env, &usdc_id);
    let tok_id = env.register(FreezableToken, ());
    let tok = FreezableTokenClient::new(&env, &tok_id);

    let feeds = Vec::from_array(
        &env,
        [Feed {
            asset: Asset::Other(Symbol::new(&env, "FRZ")),
            group: ShockGroup::None,
            base_price: 10_000_000 * 10_000_000,
            source: Source::Simulated,
            quote: Quote::Usd,
        }],
    );
    let oracle_id = env.register(StressOracle, (&admin, feeds));
    tok.mint(&admin, &(100 * USDC_UNIT));

    let eusd_id = env.register(ElasticVault, (&admin,));
    let eusd = ElasticVaultClient::new(&env, &eusd_id);
    eusd.initialize(
        &Vec::from_array(
            &env,
            [AssetConfig {
                token: tok_id.clone(),
                token_decimals: 7,
                oracle: oracle_id,
                oracle_asset: Sep40Asset::Other(Symbol::new(&env, "FRZ")),
                oracle_decimals: 14,
                use_median: false,
                max_staleness_secs: 3600,
                max_deviation_bps: 1_000,
                min_price_usd: 1,
                max_price_usd: 100 * USDC_UNIT,
            }],
        ),
        &Vec::from_array(&env, [100 * USDC_UNIT]),
    );
    let weusd_id = env.register(WeUsd, (&eusd_id,));
    let pool_id = env.register(MockAquariusPool, (&tok_id, &usdc_id, 10u32));
    usdc.faucet_mint(&pool_id, &(100_000 * USDC_UNIT));
    tok.mint(&pool_id, &(100_000 * USDC_UNIT));

    let routes = Vec::from_array(
        &env,
        [PoolRoute::Aquarius(AquariusRoute {
            pool: pool_id,
            usdc_idx: 1,
            asset_idx: 0,
        })],
    );
    let none_tv: Option<Address> = None;
    let zapper_id = env.register(
        BasketZapper,
        (&admin, &usdc_id, &eusd_id, &weusd_id, &none_tv, &routes),
    );
    let zapper = BasketZapperClient::new(&env, &zapper_id);

    // Alice zaps into 50 eUSD shares.
    let alice = Address::generate(&env);
    usdc.faucet_mint(&alice, &(60 * USDC_UNIT));
    let q = zapper.preview_zap_in(&Target::Eusd, &(50 * SHARE));
    zapper.zap_in(
        &alice,
        &Target::Eusd,
        &(50 * SHARE),
        &(q.total_usdc_in + USDC_UNIT),
        &Vec::from_array(&env, [q.total_usdc_in + USDC_UNIT]),
        &(50 * SHARE),
        &(NOW + 60),
    );

    // Issuer freezes transfers to `zapper`: ElasticVault::redeem_shares creates a
    // Claim instead of delivering `FRZ`. `zap_out` MUST revert with PartialRedemption!
    tok.set_blocked(&zapper_id, &true);
    let err = zapper.try_zap_out(
        &alice,
        &Target::Eusd,
        &(50 * SHARE),
        &0,
        &Vec::from_array(&env, [0]),
        &(NOW + 60),
    );
    assert_eq!(err, Err(Ok(Error::PartialRedemption)));
    // Alice kept all her eUSD shares and zero claim was stranded under zapper!
    assert_eq!(eusd.shares_of(&alice), 50 * SHARE);
    assert_eq!(eusd.claim_of(&zapper_id, &tok_id), 0);
}

// ---- Route & Admin Validation ----

#[test]
fn route_validation_rejects_misconfigured_pools_and_supports_pool_migration() {
    let w = World::new();

    // Wrong `usdc_is_token0` flag for deJAAA pool must be rejected!
    let bad_sushi = Vec::from_array(
        &w.env,
        [
            PoolRoute::SushiV3(SushiV3Route {
                pool: w.sushi_jaaa.address.clone(),
                usdc_is_token0: false, // actual is true
            }),
            PoolRoute::SushiV3(SushiV3Route {
                pool: w.sushi_trsy.address.clone(),
                usdc_is_token0: false,
            }),
            PoolRoute::Aquarius(AquariusRoute {
                pool: w.aqua_cetes.address.clone(),
                usdc_idx: 1,
                asset_idx: 0,
            }),
        ],
    );
    assert_eq!(
        w.zapper.try_set_routes(&bad_sushi),
        Err(Ok(Error::InvalidRouteConfig))
    );

    // Swapped Aquarius indices must be rejected!
    let bad_aqua = Vec::from_array(
        &w.env,
        [
            PoolRoute::SushiV3(SushiV3Route {
                pool: w.sushi_jaaa.address.clone(),
                usdc_is_token0: true,
            }),
            PoolRoute::SushiV3(SushiV3Route {
                pool: w.sushi_trsy.address.clone(),
                usdc_is_token0: false,
            }),
            PoolRoute::Aquarius(AquariusRoute {
                pool: w.aqua_cetes.address.clone(),
                usdc_idx: 0, // actual is 1
                asset_idx: 1,
            }),
        ],
    );
    assert_eq!(
        w.zapper.try_set_routes(&bad_aqua),
        Err(Ok(Error::InvalidRouteConfig))
    );

    // Migrate CETES leg to a brand-new Aquarius pool with lower fee (5 bps) and zap cleanly.
    let new_aqua_id = w
        .env
        .register(MockAquariusPool, (&w.cetes.address, &w.usdc.address, 5u32));
    w.usdc.faucet_mint(&new_aqua_id, &(2_000_000 * USDC_UNIT));
    w.cetes.faucet_mint(&new_aqua_id, &(33_075_000 * USDC_UNIT));

    let migrated = Vec::from_array(
        &w.env,
        [
            PoolRoute::SushiV3(SushiV3Route {
                pool: w.sushi_jaaa.address.clone(),
                usdc_is_token0: true,
            }),
            PoolRoute::SushiV3(SushiV3Route {
                pool: w.sushi_trsy.address.clone(),
                usdc_is_token0: false,
            }),
            PoolRoute::Aquarius(AquariusRoute {
                pool: new_aqua_id.clone(),
                usdc_idx: 1,
                asset_idx: 0,
            }),
        ],
    );
    w.zapper.set_routes(&migrated);
    // Verify admin auth was checked on `set_routes` before any subsequent view call.
    let auths = w.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, w.admin);
    assert_eq!(
        auths[0].1,
        AuthorizedInvocation {
            function: AuthorizedFunction::Contract((
                w.zapper.address.clone(),
                Symbol::new(&w.env, "set_routes"),
                (&migrated,).into_val(&w.env),
            )),
            sub_invocations: std::vec![],
        }
    );
    assert_eq!(w.zapper.routes(), migrated);
}

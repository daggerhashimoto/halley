extern crate std;

use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, EnvTestConfig, Ledger as _},
    vec, Address, Env, String, Vec,
};

use crate::{
    basket_faucet::{BasketFaucet, BasketFaucetClient, FaucetError, PackItem, MAX_PACKS},
    mock_token::{MockToken, MockTokenClient},
    stress_oracle::{
        Asset, Feed, LiveSource, OracleError, PriceData, Quote, ShockGroup, Source, StressOracle,
        StressOracleClient, DECIMALS,
    },
};

const NOW: u64 = 1_798_000_000;
const SCALE: i128 = 100_000_000_000_000; // 10^14

#[contract]
struct StubUpstream;

#[contractimpl]
impl StubUpstream {
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        Self::prices(env, asset, 1)?.first()
    }

    pub fn prices(env: Env, asset: Asset, _records: u32) -> Option<Vec<PriceData>> {
        if asset == Asset::Other(symbol_short!("MXN")) {
            Some(vec![
                &env,
                PriceData {
                    price: 5_000_000_000_000, // $0.05 in 14 dec
                    timestamp: env.ledger().timestamp() - 10,
                },
            ])
        } else {
            None
        }
    }
}

fn new_env() -> Env {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.ledger().set_timestamp(NOW);
    env.mock_all_auths();
    env
}

#[test]
fn independent_asset_moves_respect_auth_limits_and_reset() {
    let env = new_env();
    let admin = Address::generate(&env);
    let user = Address::generate(&env);
    let mut feeds = Vec::new(&env);
    for group in [
        ShockGroup::Credit,
        ShockGroup::Treasury,
        ShockGroup::Peso,
        ShockGroup::Gold,
    ] {
        feeds.push_back(Feed {
            asset: Asset::Stellar(Address::generate(&env)),
            quote: Quote::Usd,
            base_price: SCALE,
            group,
            source: Source::Simulated,
        });
    }
    let id = env.register(StressOracle, (&admin, &feeds));
    let oracle = StressOracleClient::new(&env, &id);
    let gold = feeds.last().unwrap().asset;
    assert_eq!(
        oracle.try_move_asset(&user, &gold, &100),
        Err(Ok(OracleError::NotAuthorized))
    );
    oracle.set_public_demo(&true);
    for bps in [0, -9901, 9901, i32::MIN, i32::MAX] {
        assert_eq!(
            oracle.try_move_asset(&user, &gold, &bps),
            Err(Ok(OracleError::ShockOutOfRange))
        );
    }
    assert_eq!(
        oracle.try_move_asset(&user, &Asset::Stellar(Address::generate(&env)), &1),
        Err(Ok(OracleError::UnknownFeed))
    );
    for (index, feed) in feeds.iter().enumerate() {
        let bps = [-300, 200, -500, 800][index];
        assert_eq!(oracle.lastprice(&feed.asset).unwrap().price, SCALE);
        oracle.move_asset(&user, &feed.asset, &bps);
        assert_eq!(
            oracle.lastprice(&feed.asset).unwrap().price,
            SCALE * (10000 + i128::from(bps)) / 10000
        );
    }
    oracle.move_asset(&user, &gold, &100);
    assert_eq!(
        oracle.lastprice(&gold).unwrap().price,
        SCALE * 10908 / 10000
    );
    oracle.demo_reset(&user);
    for feed in feeds.iter() {
        assert_eq!(oracle.lastprice(&feed.asset).unwrap().price, SCALE);
    }
}

#[test]
fn mock_token_mint_freeze_clawback_and_split() {
    let env = new_env();
    let admin = Address::generate(&env);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let id = env.register(
        MockToken,
        (
            &admin,
            7u32,
            String::from_str(&env, "Test NVDA"),
            String::from_str(&env, "tNVDA"),
        ),
    );
    let token = MockTokenClient::new(&env, &id);

    token.faucet_mint(&alice, &1_000_000_000);
    assert_eq!(token.balance(&alice), 1_000_000_000);

    token.simulate_split(&10, &1);
    assert_eq!(token.balance(&alice), 10_000_000_000);

    token.admin_clawback(&alice, &2_500_000_000);
    assert_eq!(token.balance(&alice), 7_500_000_000);

    token.set_fail_transfers(&true);
    assert!(token.try_transfer(&alice, &bob, &1).is_err());

    token.set_fail_transfers(&false);
    token.transfer(&alice, &bob, &500_000_000);
    assert_eq!(token.balance(&alice), 7_000_000_000);
    assert_eq!(token.balance(&bob), 500_000_000);
}

#[test]
fn basket_faucet_mints_exact_multiplied_pack() {
    let env = new_env();
    let admin = Address::generate(&env);
    let user = Address::generate(&env);

    let tok_a = env.register(
        MockToken,
        (
            &admin,
            7u32,
            String::from_str(&env, "A"),
            String::from_str(&env, "A"),
        ),
    );
    let tok_b = env.register(
        MockToken,
        (
            &admin,
            7u32,
            String::from_str(&env, "B"),
            String::from_str(&env, "B"),
        ),
    );
    let pack = vec![
        &env,
        PackItem {
            token: tok_a.clone(),
            amount: 25_0000000,
        },
        PackItem {
            token: tok_b.clone(),
            amount: 16_0000000,
        },
    ];
    let faucet_id = env.register(BasketFaucet, (&pack,));
    let faucet = BasketFaucetClient::new(&env, &faucet_id);

    assert_eq!(
        faucet.try_mint_basket_pack(&user, &0),
        Err(Ok(FaucetError::InvalidMultiplier))
    );
    assert_eq!(
        faucet.try_mint_basket_pack(&user, &(MAX_PACKS + 1)),
        Err(Ok(FaucetError::InvalidMultiplier))
    );

    faucet.mint_basket_pack(&user, &3);
    assert_eq!(
        MockTokenClient::new(&env, &tok_a).balance(&user),
        75_0000000
    );
    assert_eq!(
        MockTokenClient::new(&env, &tok_b).balance(&user),
        48_0000000
    );
}

#[contract]
struct StubLatestOnlyUpstream;

#[contractimpl]
impl StubLatestOnlyUpstream {
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        if asset == Asset::Other(symbol_short!("NVDA")) {
            Some(PriceData {
                price: 175_0000000, // 7 decimals, like pyth-price-adapter
                timestamp: env.ledger().timestamp() - 5,
            })
        } else {
            None
        }
    }
}

#[test]
fn stress_oracle_falls_back_to_lastprice_for_latest_only_upstreams() {
    let env = new_env();
    let admin = Address::generate(&env);
    let latest_only = env.register(StubLatestOnlyUpstream, ());
    let feeds = vec![
        &env,
        Feed {
            asset: Asset::Other(symbol_short!("NVDA")),
            group: ShockGroup::Equity,
            base_price: 160 * SCALE,
            source: Source::Live(LiveSource {
                oracle: latest_only,
                asset: Asset::Other(symbol_short!("NVDA")),
                decimals: 7,
            }),
            quote: Quote::Usd,
        },
    ];
    let oracle_id = env.register(StressOracle, (&admin, &feeds));
    let oracle = StressOracleClient::new(&env, &oracle_id);

    assert!(oracle.is_live(&Asset::Other(symbol_short!("NVDA"))));
    let multi = oracle
        .prices(&Asset::Other(symbol_short!("NVDA")), &3)
        .unwrap();
    assert_eq!(multi.len(), 1);
    assert_eq!(multi.first().unwrap().price, 175 * SCALE);
}

#[test]
fn stress_oracle_composite_bond_pricing_shocks_and_public_demo_gate() {
    let env = new_env();
    let admin = Address::generate(&env);
    let visitor = Address::generate(&env);
    let upstream = env.register(StubUpstream, ());

    let feeds = vec![
        &env,
        Feed {
            asset: Asset::Other(symbol_short!("MXN")),
            group: ShockGroup::None,
            base_price: 6_000_000_000_000, // fallback $0.06
            source: Source::Live(LiveSource {
                oracle: upstream.clone(),
                asset: Asset::Other(symbol_short!("MXN")),
                decimals: DECIMALS,
            }),
            quote: Quote::Usd,
        },
        Feed {
            asset: Asset::Other(symbol_short!("CETES")),
            group: ShockGroup::Bond,
            base_price: 108_000_000_000_000, // 1.08 MXN per CETES
            source: Source::Simulated,
            quote: Quote::Local(Asset::Other(symbol_short!("MXN"))),
        },
        Feed {
            asset: Asset::Other(symbol_short!("AAPL")),
            group: ShockGroup::Equity,
            base_price: 200 * SCALE,
            source: Source::Live(LiveSource {
                oracle: upstream,
                asset: Asset::Other(symbol_short!("AAPL")), // upstream returns None -> fallback
                decimals: DECIMALS,
            }),
            quote: Quote::Usd,
        },
    ];
    let oracle_id = env.register(StressOracle, (&admin, &feeds));
    let oracle = StressOracleClient::new(&env, &oracle_id);

    assert!(oracle.is_live(&Asset::Other(symbol_short!("MXN"))));
    assert!(!oracle.is_live(&Asset::Other(symbol_short!("AAPL"))));

    // Composite: 1.08 MXN * $0.05 live MXN/USD = $0.054 (5_400_000_000_000 in 14 dec)
    let cetes = oracle
        .lastprice(&Asset::Other(symbol_short!("CETES")))
        .unwrap();
    assert_eq!(cetes.price, 5_400_000_000_000);
    assert_eq!(cetes.timestamp, NOW - 10); // min(bond_ts, fx_ts)

    // Visitor blocked until public demo is enabled.
    assert_eq!(
        oracle.try_equity_rally(&visitor, &500),
        Err(Ok(OracleError::NotAuthorized))
    );
    oracle.set_public_demo(&true);

    // +500 bps equity rally -> AAPL $200 -> $210
    oracle.equity_rally(&visitor, &500);
    assert_eq!(
        oracle
            .lastprice(&Asset::Other(symbol_short!("AAPL")))
            .unwrap()
            .price,
        210 * SCALE
    );

    // +1000 bps FX bond carry tick -> CETES $0.054 -> $0.0594
    oracle.fx_carry_tick(&visitor, &1_000);
    assert_eq!(
        oracle
            .lastprice(&Asset::Other(symbol_short!("CETES")))
            .unwrap()
            .price,
        5_940_000_000_000
    );

    // Reset restores both groups.
    oracle.demo_reset(&visitor);
    assert_eq!(
        oracle
            .lastprice(&Asset::Other(symbol_short!("AAPL")))
            .unwrap()
            .price,
        200 * SCALE
    );
    assert_eq!(
        oracle
            .lastprice(&Asset::Other(symbol_short!("CETES")))
            .unwrap()
            .price,
        5_400_000_000_000
    );
}

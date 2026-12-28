//! The vault consuming the compiled `pyth-price-adapter` WASM, which is built in
//! its own workspace against soroban-sdk 26.

use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, symbol_short, vec, Address, Bytes, Env,
    Symbol,
};
use std::vec::Vec as StdVec;

use super::common::*;
use crate::{AssetConfig, SyncOutcome};

/// Mirrors the adapter's `FeedConfig`; a mismatch fails its constructor.
#[contracttype]
struct FeedConfig {
    symbol: Symbol,
    feed_id: u32,
    expected_channel: u32,
    expected_exponent: i32,
    max_conf_bps: u32,
    max_age_secs: u64,
}

#[contractclient(name = "PythAdapterClient")]
#[allow(dead_code)]
trait PythAdapter {
    fn update_prices(env: Env, payload: Bytes) -> u32;
}

/// Accepts everything. Signature checks belong to the real Lazer verifier.
#[contract]
struct EchoVerifier;

#[contractimpl]
impl EchoVerifier {
    pub fn verify_update(_env: Env, data: Bytes) -> Bytes {
        data
    }
}

const FEED_IDS: [u32; 2] = [11, 22];
const FIXED_RATE_200MS: u8 = 3;

/// A Lazer payload with one `(price at exponent -5)` per feed.
fn payload(world: &World, prices: [i64; 2], updated_at: u64) -> Bytes {
    let mut wire = StdVec::new();
    wire.extend(2_479_346_549u32.to_le_bytes());
    wire.extend((world.now() * 1_000_000).to_le_bytes());
    wire.extend([FIXED_RATE_200MS, FEED_IDS.len() as u8]);
    for (feed_id, price) in FEED_IDS.iter().zip(prices) {
        wire.extend(feed_id.to_le_bytes());
        wire.extend([4, 0]);
        wire.extend(price.to_le_bytes());
        wire.push(4);
        wire.extend((-5i16).to_le_bytes());
        wire.push(5);
        wire.extend((price / 10_000).to_le_bytes());
        wire.extend([12, 1]);
        wire.extend((updated_at * 1_000_000).to_le_bytes());
    }
    Bytes::from_slice(&world.env, &wire)
}

fn deploy_adapter(world: &World) -> Address {
    let feed = |symbol, feed_id| FeedConfig {
        symbol,
        feed_id,
        expected_channel: FIXED_RATE_200MS.into(),
        expected_exponent: -5,
        max_conf_bps: 50,
        max_age_secs: 300,
    };
    let feeds = vec![
        &world.env,
        feed(symbol_short!("AAPL"), FEED_IDS[0]),
        feed(symbol_short!("NVDA"), FEED_IDS[1]),
    ];
    let verifier = world.env.register(EchoVerifier, ());
    let code = wasm("pyth_price_adapter");
    world
        .env
        .register(code.as_slice(), (&world.admin, verifier, feeds))
}

#[test]
fn the_vault_prices_equities_through_the_compiled_adapter() {
    let world = World::new();
    let adapter = PythAdapterClient::new(&world.env, &deploy_adapter(&world));
    for index in [AAPL, NVDA] {
        world.vault.update_asset_oracle(&AssetConfig {
            oracle: adapter.address.clone(),
            oracle_decimals: 7,
            ..world.config(index)
        });
    }

    // Nothing relayed yet: both equities keep their accepted prices.
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Partial);
    assert_eq!(world.vault.total_supply(), 100 * USD);

    world.advance(60);
    world.refresh_feeds();
    let updated_at = world.now() - 2;
    let relayed = adapter.update_prices(&payload(&world, [21_000_000, 15_200_000], updated_at));
    assert_eq!(relayed, 2);
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Applied);
    assert_eq!(world.accepted_price(AAPL), 210 * USD);
    assert_eq!(world.accepted_price(NVDA), 152 * USD);
    assert_eq!(world.vault.snapshot_min_obs_ts(), updated_at);
    world.assert_live(100 * USD);

    // A fresh signature around readings from an hour ago does not get through.
    world.advance(3_600);
    let old_readings = payload(&world, [30_000_000, 30_000_000], world.now() - 3_000);
    assert!(adapter.try_update_prices(&old_readings).is_err());
    world.refresh_feeds();
    assert_eq!(world.vault.sync_rebase(), SyncOutcome::Partial);
    assert_eq!(world.accepted_price(AAPL), 210 * USD);
}

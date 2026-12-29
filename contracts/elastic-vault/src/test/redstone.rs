//! The All-Weather basket on RedStone's Stellar price feeds.
//!
//! `redstone_prices.csv` holds RedStone's Mainnet updates for the four tokens
//! from 21 to 29 December 2026. The feed below answers as RedStone's SEP-40
//! contract does: 8 decimals, assets named by token address, and the last 10
//! records, oldest first.

use soroban_sdk::{contract, contractimpl, contracttype, testutils::Ledger as _, Env, Vec};
use std::vec::Vec as StdVec;

use super::common::*;
use crate::{AssetConfig, PriceData, Sep40Asset, SyncOutcome, ValuationStatus};

const UPDATES: &str = include_str!("redstone_prices.csv");
const FEED_DECIMALS: u32 = 8;
const FEED_RECORDS: u32 = 10;
const MAX_STALENESS_SECS: u64 = 36 * 3_600;
const XAUM: usize = 3;

#[contract]
struct RedStoneFeed;

#[contracttype]
enum FeedKey {
    Records(Sep40Asset),
}

#[contractimpl]
impl RedStoneFeed {
    pub fn decimals(_env: Env) -> u32 {
        FEED_DECIMALS
    }

    pub fn write(env: Env, asset: Sep40Asset, record: PriceData) {
        let key = FeedKey::Records(asset);
        let storage = env.storage().persistent();
        let mut records: Vec<PriceData> = storage.get(&key).unwrap_or(Vec::new(&env));
        if records.len() == FEED_RECORDS {
            records.pop_front();
        }
        records.push_back(record);
        storage.set(&key, &records);
    }

    pub fn lastprice(env: Env, asset: Sep40Asset) -> Option<PriceData> {
        Self::prices(env, asset, 1)?.last()
    }

    pub fn prices(env: Env, asset: Sep40Asset, records: u32) -> Option<Vec<PriceData>> {
        let stored: Vec<PriceData> = env.storage().persistent().get(&FeedKey::Records(asset))?;
        Some(stored.slice(stored.len().saturating_sub(records)..))
    }
}

struct Update {
    asset: usize,
    observed_at: u64,
    written_at: u64,
    /// 8-decimal USD.
    price: i128,
}

/// Every recorded update, in the order it was written.
fn updates() -> StdVec<Update> {
    let symbols: StdVec<_> = all_weather().iter().map(|spec| spec.symbol).collect();
    let rows = UPDATES.lines().filter(|line| !line.starts_with('#'));
    rows.map(|line| {
        let fields: StdVec<_> = line.split(',').collect();
        Update {
            asset: symbols.iter().position(|s| *s == fields[0]).unwrap(),
            observed_at: fields[1].parse().unwrap(),
            written_at: fields[2].parse().unwrap(),
            price: fields[3].parse().unwrap(),
        }
    })
    .collect()
}

/// The deployed basket and its $200 seed: 55 / 25 / 12 / 8, with real decimals
/// and limits.
fn all_weather() -> StdVec<AssetSpec> {
    let asset = |symbol, decimals, price, seed, max_deviation_bps| AssetSpec {
        symbol,
        decimals,
        price,
        seed,
        use_median: false,
        max_staleness_secs: MAX_STALENESS_SECS,
        max_deviation_bps,
    };
    std::vec![
        asset("deJAAA", 18, 10_605_265, 103_722_066_351_005_844_740, 300),
        asset("deJTRSY", 18, 10_459_994, 47_801_174_646_945_304_176, 200),
        asset("CETES", 7, 604_260, 3_971_800_220, 500),
        asset("XAUM", 9, 36_358_300_000, 4_400_646, 1_000),
    ]
}

struct Replay {
    world: World,
    feed: RedStoneFeedClient<'static>,
    updates: StdVec<Update>,
    /// Latest published 8-decimal price of each asset.
    latest: [Option<i128>; 4],
    next: usize,
}

impl Replay {
    /// Starts the vault as soon as all four feeds have published.
    fn start(use_median: bool) -> Self {
        let world = World::uninitialized(all_weather());
        let feed = RedStoneFeedClient::new(&world.env, &world.env.register(RedStoneFeed, ()));
        let mut replay = Self {
            world,
            feed,
            updates: updates(),
            latest: [None; 4],
            next: 0,
        };
        while replay.latest.contains(&None) {
            replay.publish_next();
        }
        let configs = replay.configs(use_median);
        let world = &replay.world;
        world.vault.initialize(&configs, &world.seeds());
        replay
    }

    fn configs(&self, use_median: bool) -> Vec<AssetConfig> {
        let configs = (0..self.latest.len()).map(|index| AssetConfig {
            oracle: self.feed.address.clone(),
            oracle_asset: self.feed_asset(index),
            oracle_decimals: FEED_DECIMALS,
            use_median,
            ..self.world.config(index)
        });
        Vec::from_iter(&self.world.env, configs)
    }

    fn feed_asset(&self, index: usize) -> Sep40Asset {
        Sep40Asset::Stellar(self.world.tokens[index].address.clone())
    }

    fn set_time(&self, timestamp: u64) {
        self.world.env.ledger().set_timestamp(timestamp);
    }

    /// Writes the next recorded update at the time RedStone wrote it.
    fn publish_next(&mut self) {
        let update = &self.updates[self.next];
        self.set_time(update.written_at);
        let record = PriceData {
            price: update.price,
            timestamp: update.observed_at,
        };
        self.feed.write(&self.feed_asset(update.asset), &record);
        self.latest[update.asset] = Some(update.price);
        self.next += 1;
    }

    fn assert_accepts_latest(&self) {
        // A misread feed would count as stale, so `Partial` must fail here too.
        assert_eq!(self.world.vault.sync_rebase(), SyncOutcome::Applied);
        assert_eq!(self.world.vault.valuation_status(), ValuationStatus::Live);
        for (index, price) in self.latest.iter().enumerate() {
            assert_eq!(self.world.accepted_price(index), price.unwrap() / 10);
        }
    }
}

#[test]
fn a_recorded_week_of_redstone_prices_stays_live() {
    let mut replay = Replay::start(false);
    let mut replayed = 0;
    while replay.next < replay.updates.len() {
        // The moment before each update is when the prices are oldest.
        replay.set_time(replay.updates[replay.next].written_at - 1);
        replay.assert_accepts_latest();
        replay.publish_next();
        replay.assert_accepts_latest();
        replayed += 1;
    }
    assert!(replayed > 200);
    replay.world.assert_consistent();
}

#[test]
fn the_median_reads_redstone_history_oldest_first() {
    let mut replay = Replay::start(true);
    let mut gold = StdVec::new();
    while replay.next < replay.updates.len() {
        let update = &replay.updates[replay.next];
        if update.asset == XAUM {
            gold.push(update.price);
        }
        replay.publish_next();
    }
    assert_eq!(replay.world.vault.sync_rebase(), SyncOutcome::Applied);
    let mut last_three = gold[gold.len() - 3..].to_vec();
    last_three.sort_unstable();
    assert_eq!(replay.world.accepted_price(XAUM), last_three[1] / 10);
}

/// The outage is made up; the recorded week has no gap this long.
#[test]
fn prices_are_kept_when_redstone_stops_for_36_hours() {
    let mut replay = Replay::start(false);
    while replay.next < replay.updates.len() {
        replay.publish_next();
    }
    replay.assert_accepts_latest();
    let nav = replay.world.vault.total_supply();

    let oldest = replay.world.vault.snapshot_min_obs_ts();
    replay.set_time(oldest + MAX_STALENESS_SECS);
    replay.assert_accepts_latest();

    replay.set_time(oldest + MAX_STALENESS_SECS + 1);
    assert_eq!(replay.world.vault.sync_rebase(), SyncOutcome::Partial);
    assert_eq!(replay.world.vault.total_supply(), nav);
}

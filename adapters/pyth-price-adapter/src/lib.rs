#![no_std]
//! Pyth Lazer prices, verified on chain and served as 7-decimal USD.
//!
//! Anyone may relay a signed payload. Every feed in it is checked against its
//! pinned id, channel and exponent, and is dated by its own
//! `feed_update_timestamp`. The payload's `timestamp` only says when the message
//! was signed: it stays fresh even while a feed inside it has stopped updating.

mod normalize;

#[cfg(test)]
mod test;

use pyth_lazer_stellar_sdk::{Channel as LazerChannel, Feed, PythLazerClient, VerifyError};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, Bytes, Env,
    Symbol, Vec,
};

/// Decimals of every price this contract returns.
pub const DECIMALS: u32 = 7;

const DAY_IN_LEDGERS: u32 = 17_280;
const EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const EXTEND_THRESHOLD: u32 = EXTEND_TO - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The Lazer verifier rejected the payload, or it did not decode.
    VerificationFailed = 1,
    /// The payload holds a feed that is not pinned here.
    UnknownFeed = 2,
    WrongChannel = 3,
    WrongExponent = 4,
    /// Price, exponent, confidence or feed timestamp is absent.
    MissingField = 5,
    InvalidPrice = 6,
    ConfidenceTooWide = 7,
    FutureTimestamp = 8,
    StaleFeed = 9,
    /// Nothing in the payload is newer than what is already stored.
    NonMonotonicTimestamp = 10,
    MathOverflow = 11,

    InvalidFeedConfig = 20,
    DuplicateFeed = 21,
}

impl From<VerifyError> for Error {
    fn from(_: VerifyError) -> Self {
        Error::VerificationFailed
    }
}

/// Lazer delivery channel, numbered as on the wire.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Channel {
    RealTime = 1,
    FixedRate50ms = 2,
    FixedRate200ms = 3,
    FixedRate1000ms = 4,
}

impl From<&LazerChannel> for Channel {
    fn from(channel: &LazerChannel) -> Self {
        match channel {
            LazerChannel::RealTime => Channel::RealTime,
            LazerChannel::FixedRate50ms => Channel::FixedRate50ms,
            LazerChannel::FixedRate200ms => Channel::FixedRate200ms,
            LazerChannel::FixedRate1000ms => Channel::FixedRate1000ms,
        }
    }
}

/// Everything a payload must match before a price for `symbol` is stored.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FeedConfig {
    pub symbol: Symbol,
    pub feed_id: u32,
    pub expected_channel: Channel,
    pub expected_exponent: i32,
    /// Largest accepted `confidence / price`.
    pub max_conf_bps: u32,
    /// Oldest accepted `feed_update_timestamp`.
    pub max_age_secs: u64,
}

/// SEP-40 asset identifier. Only `Other(symbol)` is ever priced here.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// SEP-40 price record, timestamp in unix seconds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
struct StoredPrice {
    price: i128,
    /// Lazer's native microsecond resolution, so ordering is never lost.
    updated_at_us: u64,
}

#[contracttype]
enum DataKey {
    LazerVerifier,
    Admin,
    FeedConfigs,
    LatestPrice(Symbol),
}

#[contractevent]
pub struct PriceUpdated {
    #[topic]
    pub symbol: Symbol,
    pub price: i128,
    pub timestamp: u64,
}

#[contract]
pub struct PythPriceAdapter;

#[contractimpl]
impl PythPriceAdapter {
    pub fn __constructor(
        env: Env,
        admin: Address,
        lazer: Address,
        feeds: Vec<FeedConfig>,
    ) -> Result<(), Error> {
        validate_feeds(&feeds)?;
        let instance = env.storage().instance();
        instance.set(&DataKey::Admin, &admin);
        instance.set(&DataKey::LazerVerifier, &lazer);
        instance.set(&DataKey::FeedConfigs, &feeds);
        Ok(())
    }

    /// Verifies a signed Lazer payload and stores its prices. Permissionless.
    ///
    /// One bad feed rejects the whole payload. A feed that has not moved since
    /// the last update (a halted stock, say) is skipped, so it cannot block the
    /// others, but a payload with nothing new is rejected as a replay. Returns
    /// the number of prices stored.
    pub fn update_prices(env: Env, payload: Bytes) -> Result<u32, Error> {
        let lazer: Address = env
            .storage()
            .instance()
            .get(&DataKey::LazerVerifier)
            .expect("set by the constructor");
        let update = PythLazerClient::new(&env, &lazer).verify_update(&payload)?;

        let configs = Self::feeds(env.clone());
        let channel = Channel::from(&update.channel);
        let mut stored = 0;
        for feed in &update.feeds {
            let config = configs
                .iter()
                .find(|config| config.feed_id == feed.feed_id)
                .ok_or(Error::UnknownFeed)?;
            if channel != config.expected_channel {
                return Err(Error::WrongChannel);
            }
            if store_if_newer(&env, &config, feed)? {
                stored += 1;
            }
        }
        if stored == 0 {
            return Err(Error::NonMonotonicTimestamp);
        }
        env.storage()
            .instance()
            .extend_ttl(EXTEND_THRESHOLD, EXTEND_TO);
        Ok(stored)
    }

    /// Latest verified price. Callers must check `timestamp` for staleness.
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let Asset::Other(symbol) = asset else {
            return None;
        };
        let latest: StoredPrice = env
            .storage()
            .persistent()
            .get(&DataKey::LatestPrice(symbol))?;
        Some(PriceData {
            price: latest.price,
            timestamp: normalize::micros_to_secs(latest.updated_at_us),
        })
    }

    pub fn decimals(_env: Env) -> u32 {
        DECIMALS
    }

    pub fn feeds(env: Env) -> Vec<FeedConfig> {
        env.storage()
            .instance()
            .get(&DataKey::FeedConfigs)
            .expect("set by the constructor")
    }

    /// Adds a feed, or re-pins the one with the same symbol. The symbol's stored
    /// price is dropped because it was checked against the old pin.
    pub fn set_feed(env: Env, feed: FeedConfig) -> Result<(), Error> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .expect("set by the constructor");
        admin.require_auth();

        let mut feeds = Self::feeds(env.clone());
        let existing = feeds.iter().position(|other| other.symbol == feed.symbol);
        let latest = DataKey::LatestPrice(feed.symbol.clone());
        match existing {
            Some(index) => feeds.set(index as u32, feed),
            None => feeds.push_back(feed),
        }
        validate_feeds(&feeds)?;
        env.storage().persistent().remove(&latest);
        env.storage().instance().set(&DataKey::FeedConfigs, &feeds);
        env.storage()
            .instance()
            .extend_ttl(EXTEND_THRESHOLD, EXTEND_TO);
        Ok(())
    }
}

/// Validates one verified feed against its pin and stores it. Returns false for
/// a reading that is already stored.
fn store_if_newer(env: &Env, config: &FeedConfig, feed: &Feed) -> Result<bool, Error> {
    // Never substitute the payload timestamp for a missing feed timestamp.
    let updated_at_us = feed.feed_update_timestamp.ok_or(Error::MissingField)?;
    let exponent = i32::from(feed.exponent.ok_or(Error::MissingField)?);
    let raw_price = i128::from(feed.price.ok_or(Error::MissingField)?);
    let confidence = i128::from(feed.confidence.ok_or(Error::MissingField)?);

    if exponent != config.expected_exponent {
        return Err(Error::WrongExponent);
    }
    let timestamp = normalize::micros_to_secs(updated_at_us);
    let age = env
        .ledger()
        .timestamp()
        .checked_sub(timestamp)
        .ok_or(Error::FutureTimestamp)?;
    if age > config.max_age_secs {
        return Err(Error::StaleFeed);
    }

    let key = DataKey::LatestPrice(config.symbol.clone());
    let storage = env.storage().persistent();
    if let Some(latest) = storage.get::<_, StoredPrice>(&key) {
        if updated_at_us < latest.updated_at_us {
            return Err(Error::NonMonotonicTimestamp);
        }
        if updated_at_us == latest.updated_at_us {
            return Ok(false);
        }
    }

    if raw_price <= 0 {
        return Err(Error::InvalidPrice);
    }
    if !normalize::confidence_within(raw_price, confidence, config.max_conf_bps) {
        return Err(Error::ConfidenceTooWide);
    }
    let price = normalize::to_usd(raw_price, exponent).ok_or(Error::MathOverflow)?;
    if price == 0 {
        return Err(Error::InvalidPrice);
    }

    storage.set(
        &key,
        &StoredPrice {
            price,
            updated_at_us,
        },
    );
    storage.extend_ttl(&key, EXTEND_THRESHOLD, EXTEND_TO);
    PriceUpdated {
        symbol: config.symbol.clone(),
        price,
        timestamp,
    }
    .publish(env);
    Ok(true)
}

fn validate_feeds(feeds: &Vec<FeedConfig>) -> Result<(), Error> {
    for (index, feed) in feeds.iter().enumerate() {
        let duplicated = feeds
            .iter()
            .skip(index + 1)
            .any(|other| other.symbol == feed.symbol || other.feed_id == feed.feed_id);
        if duplicated {
            return Err(Error::DuplicateFeed);
        }
        let valid = (-18..=0).contains(&feed.expected_exponent)
            && (1..=10_000).contains(&feed.max_conf_bps)
            && feed.max_age_secs > 0;
        if !valid {
            return Err(Error::InvalidFeedConfig);
        }
    }
    Ok(())
}

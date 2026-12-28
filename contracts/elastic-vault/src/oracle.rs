//! SEP-40 price consumption and the non-reverting circuit breaker.
//!
//! Mint and redeem are proportional in kind and never read this module. Prices
//! only drive the displayed eUSD balances, so an anomalous reading freezes the
//! valuation instead of reverting (a revert would also roll back the freeze).

use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol, Vec};

use crate::errors::Error;
use crate::events;
use crate::math;
use crate::storage::{self, AssetConfig, PendingSnapshot, Snapshot, ValuationStatus};

/// Largest basket-wide move, from price changes alone, one sync may accept.
pub const MAX_AGG_DELTA_BPS: u32 = 1_500;
/// How long a tripped reading must hold before a second sync confirms it.
pub const CONFIRM_DELAY_SECS: u64 = 15 * 60;
/// How closely the confirming prices must match the pending ones.
pub const CONFIRM_TOLERANCE_BPS: u32 = 200;
/// How long the admin may commit a pending snapshot's stored prices.
pub const PENDING_EXPIRY_SECS: u64 = 60 * 60;

/// Samples requested from, and used of, a median feed.
const MEDIAN_SAMPLES: usize = 3;

/// SEP-40 asset identifier.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Sep40Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// The part of SEP-40 the vault consumes.
#[contractclient(name = "PriceFeedClient")]
pub trait PriceFeed {
    fn decimals(env: Env) -> u32;
    fn lastprice(env: Env, asset: Sep40Asset) -> Option<PriceData>;
    fn prices(env: Env, asset: Sep40Asset, records: u32) -> Option<Vec<PriceData>>;
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum SyncOutcome {
    /// Every feed was fresh and the new snapshot is live.
    Applied = 0,
    /// Applied, with at least one stale feed carrying its last price forward.
    Partial = 1,
    /// Not applied. The reading is pending confirmation and valuation is frozen.
    Tripped = 2,
}

/// A usable feed reading: positive, fresh, and in 7-decimal USD.
#[derive(Copy, Clone)]
struct Reading {
    price: i128,
    obs_ts: u64,
}

/// Returns `None` when the feed is unreachable or has no fresh positive price.
fn read_price(env: &Env, config: &AssetConfig) -> Option<Reading> {
    let feed = PriceFeedClient::new(env, &config.oracle);
    if config.use_median {
        let samples = feed
            .try_prices(&config.oracle_asset, &(MEDIAN_SAMPLES as u32))
            .ok()?
            .ok()??;
        median_reading(env, config, &samples)
    } else {
        let sample = feed.try_lastprice(&config.oracle_asset).ok()?.ok()??;
        usable_reading(env, config, &sample)
    }
}

fn usable_reading(env: &Env, config: &AssetConfig, sample: &PriceData) -> Option<Reading> {
    let age = env.ledger().timestamp().checked_sub(sample.timestamp)?;
    if sample.price <= 0 || age > config.max_staleness_secs {
        return None;
    }
    let price = math::to_usd_decimals(sample.price, config.oracle_decimals)?;
    (price > 0).then_some(Reading {
        price,
        obs_ts: sample.timestamp,
    })
}

/// Median of the 3 newest usable samples, dated by the newest of them.
///
/// Feeds may return more records than requested (Reflector returns `N + 1`).
/// With two usable samples this takes the lower one; it never averages.
fn median_reading(env: &Env, config: &AssetConfig, samples: &Vec<PriceData>) -> Option<Reading> {
    let mut newest: [Option<Reading>; MEDIAN_SAMPLES] = [None; MEDIAN_SAMPLES];
    for sample in samples.iter() {
        let Some(reading) = usable_reading(env, config, &sample) else {
            continue;
        };
        insert_newest(&mut newest, reading);
    }

    let obs_ts = newest[0]?.obs_ts;
    let mut prices = [0i128; MEDIAN_SAMPLES];
    let mut count = 0;
    for reading in newest.iter().flatten() {
        prices[count] = reading.price;
        count += 1;
    }
    let prices = &mut prices[..count];
    prices.sort_unstable();
    Some(Reading {
        price: prices[(count - 1) / 2],
        obs_ts,
    })
}

/// Inserts into a newest-first list, ignoring a repeated timestamp.
fn insert_newest(newest: &mut [Option<Reading>; MEDIAN_SAMPLES], reading: Reading) {
    for slot in 0..MEDIAN_SAMPLES {
        match newest[slot] {
            Some(existing) if existing.obs_ts == reading.obs_ts => return,
            Some(existing) if existing.obs_ts > reading.obs_ts => continue,
            _ => {
                newest[slot..].rotate_right(1);
                newest[slot] = Some(reading);
                return;
            }
        }
    }
}

fn within_bounds(config: &AssetConfig, price: i128) -> bool {
    (config.min_price_usd..=config.max_price_usd).contains(&price)
}

/// NAV of live pool `quantities` (raw units) at 7-decimal USD `prices`.
pub fn basket_nav(
    env: &Env,
    assets: &Vec<AssetConfig>,
    quantities: &Vec<i128>,
    prices: &Vec<i128>,
) -> Result<i128, Error> {
    let mut nav = 0;
    for ((asset, quantity), price) in assets.iter().zip(quantities.iter()).zip(prices.iter()) {
        nav = math::add(
            nav,
            math::usd_value(env, quantity, price, asset.token_decimals)?,
        )?;
    }
    Ok(nav)
}

/// As [`basket_nav`], but `None` when NAV does not fit in an `i128`. The issuer of
/// one asset can cause that by crediting the vault with enough of it.
fn representable_nav(
    env: &Env,
    assets: &Vec<AssetConfig>,
    quantities: &Vec<i128>,
    prices: &Vec<i128>,
) -> Result<Option<i128>, Error> {
    match basket_nav(env, assets, quantities, prices) {
        Err(Error::MathOverflow) => Ok(None),
        nav => nav.map(Some),
    }
}

/// First snapshot: every feed must be fresh and within bounds.
pub fn initial_snapshot(env: &Env, assets: &Vec<AssetConfig>) -> Result<Snapshot, Error> {
    let mut prices = Vec::new(env);
    let mut obs_ts = Vec::new(env);
    for asset in assets.iter() {
        let reading = read_price(env, &asset).ok_or(Error::OracleUnavailable)?;
        if !within_bounds(&asset, reading.price) {
            return Err(Error::PriceOutOfBounds);
        }
        prices.push_back(reading.price);
        obs_ts.push_back(reading.obs_ts);
    }
    Ok(Snapshot { prices, obs_ts })
}

/// What a sync would accept, and which checks it fails.
struct Candidate {
    snapshot: Snapshot,
    /// `None` when it does not fit in an `i128`, which no sync may accept.
    nav: Option<i128>,
    /// Some feed was stale and carried its accepted price forward.
    partial: bool,
    out_of_bounds: bool,
    /// Some asset, or the basket as a whole, moved more than one sync may accept.
    deviates: bool,
}

fn build_candidate(
    env: &Env,
    assets: &Vec<AssetConfig>,
    quantities: &Vec<i128>,
    accepted: &Snapshot,
) -> Result<Candidate, Error> {
    let mut prices = Vec::new(env);
    let mut obs_ts = Vec::new(env);
    let mut partial = false;
    let mut out_of_bounds = false;
    let mut deviates = false;

    let accepted_readings = accepted.prices.iter().zip(accepted.obs_ts.iter());
    for (asset, (accepted_price, accepted_ts)) in assets.iter().zip(accepted_readings) {
        // A feed that runs backwards in time is treated like a stale one.
        let fresh = read_price(env, &asset).filter(|reading| reading.obs_ts >= accepted_ts);
        match fresh {
            Some(reading) => {
                out_of_bounds |= !within_bounds(&asset, reading.price);
                deviates |= math::deviates_beyond(
                    env,
                    accepted_price,
                    reading.price,
                    asset.max_deviation_bps,
                )?;
                prices.push_back(reading.price);
                obs_ts.push_back(reading.obs_ts);
            }
            None => {
                partial = true;
                prices.push_back(accepted_price);
                obs_ts.push_back(accepted_ts);
            }
        }
    }

    // Both sides use live quantities, so donations, splits and clawbacks do not
    // count as price moves.
    let nav = representable_nav(env, assets, quantities, &prices)?;
    deviates |= match (
        representable_nav(env, assets, quantities, &accepted.prices)?,
        nav,
    ) {
        (Some(old), Some(new)) => math::deviates_beyond(env, old, new, MAX_AGG_DELTA_BPS)?,
        _ => true,
    };

    Ok(Candidate {
        snapshot: Snapshot { prices, obs_ts },
        nav,
        partial,
        out_of_bounds,
        deviates,
    })
}

fn agrees_with_pending(
    env: &Env,
    pending: &PendingSnapshot,
    candidate: &Candidate,
) -> Result<bool, Error> {
    let pairs = pending.prices.iter().zip(candidate.snapshot.prices.iter());
    for (pending_price, price) in pairs {
        if math::deviates_beyond(env, pending_price, price, CONFIRM_TOLERANCE_BPS)? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// True when every materially moved price has been observed again since the trip.
///
/// Without this, one bad print that is still within its staleness limit would
/// confirm itself 15 minutes later.
fn independently_observed(
    env: &Env,
    assets: &Vec<AssetConfig>,
    accepted: &Snapshot,
    pending: &PendingSnapshot,
    candidate: &Snapshot,
) -> Result<bool, Error> {
    for (index, asset) in assets.iter().enumerate() {
        let index = index as u32;
        let threshold = asset.max_deviation_bps.min(CONFIRM_TOLERANCE_BPS);
        let moved = math::deviates_beyond(
            env,
            accepted.prices.get_unchecked(index),
            candidate.prices.get_unchecked(index),
            threshold,
        )?;
        if moved && candidate.obs_ts.get_unchecked(index) <= pending.obs_ts.get_unchecked(index) {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Reads every feed and applies, partially applies, or trips.
pub fn sync(
    env: &Env,
    assets: &Vec<AssetConfig>,
    quantities: &Vec<i128>,
) -> Result<SyncOutcome, Error> {
    let accepted = storage::accepted(env)?;
    let candidate = build_candidate(env, assets, quantities, &accepted)?;

    if let Some(nav) = candidate.nav.filter(|_| !candidate.out_of_bounds) {
        if !candidate.deviates {
            return apply(env, candidate, nav);
        }
        if let Some(pending) = storage::pending(env) {
            if agrees_with_pending(env, &pending, &candidate)? {
                let waited = env.ledger().timestamp().saturating_sub(pending.tripped_at);
                if waited >= CONFIRM_DELAY_SECS
                    && independently_observed(
                        env,
                        assets,
                        &accepted,
                        &pending,
                        &candidate.snapshot,
                    )?
                {
                    return apply(env, candidate, nav);
                }
                // Same anomaly, not yet confirmed: keep the original clock running.
                return Ok(SyncOutcome::Tripped);
            }
        }
    }
    trip(env, candidate)
}

fn apply(env: &Env, candidate: Candidate, nav: i128) -> Result<SyncOutcome, Error> {
    commit(env, &candidate.snapshot, nav, candidate.partial)?;
    Ok(if candidate.partial {
        SyncOutcome::Partial
    } else {
        SyncOutcome::Applied
    })
}

fn commit(env: &Env, snapshot: &Snapshot, nav: i128, partial: bool) -> Result<(), Error> {
    let old_nav_usd = storage::nav(env)?;
    storage::set_accepted(env, snapshot);
    storage::set_nav(env, nav);
    storage::clear_pending(env);
    storage::set_status(
        env,
        if partial {
            ValuationStatus::Partial
        } else {
            ValuationStatus::Live
        },
    );
    events::Rebase {
        old_nav_usd,
        new_nav_usd: nav,
        total_shares: storage::total_shares(env)?,
        partial,
    }
    .publish(env);
    Ok(())
}

/// Freezes valuation and records the reading, replacing any earlier pending one.
fn trip(env: &Env, candidate: Candidate) -> Result<SyncOutcome, Error> {
    let new_nav = candidate.nav.unwrap_or(i128::MAX);
    storage::set_pending(
        env,
        &PendingSnapshot {
            prices: candidate.snapshot.prices,
            obs_ts: candidate.snapshot.obs_ts,
            new_nav,
            tripped_at: env.ledger().timestamp(),
            partial: candidate.partial,
        },
    );
    mark_tripped(env, new_nav)?;
    Ok(SyncOutcome::Tripped)
}

/// Reports a valuation that a redemption had to freeze because NAV no longer
/// fits in an `i128`.
///
/// There is no new reading, so nothing becomes pending: a stand-in could let a
/// later price confirm itself without the usual delay.
pub fn freeze(env: &Env) -> Result<(), Error> {
    if storage::status(env)? == ValuationStatus::CircuitBreakerTripped {
        return Ok(());
    }
    mark_tripped(env, i128::MAX)
}

fn mark_tripped(env: &Env, pending_nav_usd: i128) -> Result<(), Error> {
    storage::set_status(env, ValuationStatus::CircuitBreakerTripped);
    events::CircuitBreakerTripped {
        accepted_nav_usd: storage::nav(env)?,
        pending_nav_usd,
        tripped_at: env.ledger().timestamp(),
    }
    .publish(env);
    Ok(())
}

/// Commits the pending prices. `expected_nav` ties the approval to the exact
/// snapshot the admin reviewed; NAV is then recomputed from live quantities.
pub fn confirm_pending(
    env: &Env,
    assets: &Vec<AssetConfig>,
    quantities: &Vec<i128>,
    expected_nav: i128,
) -> Result<i128, Error> {
    let pending = storage::pending(env).ok_or(Error::NoPendingSnapshot)?;
    if pending.new_nav != expected_nav {
        return Err(Error::PendingNavMismatch);
    }
    // Every NAV that overflowed is stored as `i128::MAX`, so approving it would
    // not say which snapshot was reviewed.
    if pending.new_nav == i128::MAX {
        return Err(Error::MathOverflow);
    }
    let age = env.ledger().timestamp().saturating_sub(pending.tripped_at);
    if age > PENDING_EXPIRY_SECS {
        return Err(Error::PendingExpired);
    }
    for (asset, price) in assets.iter().zip(pending.prices.iter()) {
        if !within_bounds(&asset, price) {
            return Err(Error::PriceOutOfBounds);
        }
    }
    let nav = basket_nav(env, assets, quantities, &pending.prices)?;
    let snapshot = Snapshot {
        prices: pending.prices,
        obs_ts: pending.obs_ts,
    };
    commit(env, &snapshot, nav, pending.partial)?;
    Ok(nav)
}

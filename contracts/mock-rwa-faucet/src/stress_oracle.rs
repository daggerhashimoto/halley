//! Testnet SEP-40 oracle: proxies live feeds and layers simulated shocks on top.
//!
//! Each feed answers from its live upstream when one is configured and
//! responding, and from a configured base price otherwise. `is_live` tells which.
//! A bond feed adds an FX leg: `USD per token = bond_nav_mxn * mxn_usd`.

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    symbol_short, Address, Env, Symbol, Vec,
};

use crate::extend_instance;

/// Same scale as Reflector, so a vault can switch between the two unchanged.
pub const DECIMALS: u32 = 14;
const SCALE: i128 = 100_000_000_000_000;
const RESOLUTION_SECS: u32 = 300;

const BPS: i128 = 10_000;
/// Cumulative shocks stay between 0.01x and 100x.
const MIN_FACTOR_BPS: i128 = 100;
const MAX_FACTOR_BPS: i128 = 1_000_000;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "UpstreamClient")]
pub trait Upstream {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>>;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum OracleError {
    NotAuthorized = 1,
    InvalidFeed = 2,
    DuplicateFeed = 3,
    UnknownFeed = 4,
    ShockOutOfRange = 5,
}

/// Which simulated shocks move a feed.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ShockGroup {
    None = 0,
    Bond = 1,
    Equity = 2,
    Credit = 3,
    Treasury = 4,
    Peso = 5,
    Gold = 6,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LiveSource {
    pub oracle: Address,
    pub asset: Asset,
    pub decimals: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Source {
    /// Always the base price.
    Simulated,
    /// The upstream feed, or the base price while it is unavailable.
    Live(LiveSource),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Quote {
    Usd,
    /// Quoted in a local currency that this other feed prices in USD.
    Local(Asset),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Feed {
    pub asset: Asset,
    pub group: ShockGroup,
    /// 14 decimals, in the `quote` currency.
    pub base_price: i128,
    pub source: Source,
    pub quote: Quote,
}

#[contracttype]
enum Key {
    Admin,
    PublicDemo,
    Feeds,
    Factor(ShockGroup),
}

/// Published whenever the simulated multiplier of a group changes.
#[contractevent]
pub struct SimulatedShock {
    pub group: ShockGroup,
    pub factor_bps: i128,
}

#[contract]
pub struct StressOracle;

#[contractimpl]
impl StressOracle {
    pub fn __constructor(env: Env, admin: Address, feeds: Vec<Feed>) -> Result<(), OracleError> {
        validate_feeds(&feeds)?;
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Feeds, &feeds);
        Ok(())
    }

    // ---- SEP-40 ----

    pub fn base(_env: Env) -> Asset {
        Asset::Other(symbol_short!("USD"))
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        let mut assets = Vec::new(&env);
        for feed in feeds(&env).iter() {
            assets.push_back(feed.asset);
        }
        assets
    }

    pub fn decimals(_env: Env) -> u32 {
        DECIMALS
    }

    pub fn resolution(_env: Env) -> u32 {
        RESOLUTION_SECS
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        Self::prices(env, asset, 1)?.first()
    }

    /// Up to `records` samples, newest first. A simulated feed keeps no history
    /// and returns its current price only.
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        if records == 0 {
            return None;
        }
        let feeds = feeds(&env);
        let feed = find(&feeds, &asset)?;
        let samples = shocked_samples(&env, &feed, records)?;
        let Quote::Local(fx_asset) = &feed.quote else {
            return Some(samples);
        };

        // The bond NAV is one current figure; the FX leg supplies the samples.
        let bond = samples.first()?;
        let fx = find(&feeds, fx_asset)?;
        let mut composite = Vec::new(&env);
        for rate in shocked_samples(&env, &fx, records)?.iter() {
            composite.push_back(PriceData {
                price: bond.price.checked_mul(rate.price)? / SCALE,
                timestamp: bond.timestamp.min(rate.timestamp),
            });
        }
        Some(composite)
    }

    /// True when `asset` is currently quoted from its live upstream.
    pub fn is_live(env: Env, asset: Asset) -> bool {
        find(&feeds(&env), &asset).is_some_and(|feed| live_samples(&env, &feed, 1).is_some())
    }

    // ---- Shock simulator ----

    /// Accrues `bps` of simulated local-currency carry on bond feeds.
    pub fn fx_carry_tick(env: Env, caller: Address, bps: u32) -> Result<(), OracleError> {
        shock(&env, caller, ShockGroup::Bond, i128::from(bps))
    }

    pub fn equity_rally(env: Env, caller: Address, bps: u32) -> Result<(), OracleError> {
        shock(&env, caller, ShockGroup::Equity, i128::from(bps))
    }

    pub fn equity_crash(env: Env, caller: Address, bps: u32) -> Result<(), OracleError> {
        shock(&env, caller, ShockGroup::Equity, -i128::from(bps))
    }

    /// Each All-Weather token has its own group. A signed change is in basis points.
    pub fn move_asset(
        env: Env,
        caller: Address,
        asset: Asset,
        bps: i32,
    ) -> Result<(), OracleError> {
        if bps == 0 || !(-9900..=9900).contains(&bps) {
            return Err(OracleError::ShockOutOfRange);
        }
        let group = find(&feeds(&env), &asset)
            .ok_or(OracleError::UnknownFeed)?
            .group;
        match group {
            ShockGroup::Credit | ShockGroup::Treasury | ShockGroup::Peso | ShockGroup::Gold => {
                shock(&env, caller, group, i128::from(bps))
            }
            _ => Err(OracleError::InvalidFeed),
        }
    }

    /// Removes every simulated shock.
    pub fn demo_reset(env: Env, caller: Address) -> Result<(), OracleError> {
        require_operator(&env, &caller)?;
        for feed in feeds(&env).iter() {
            if feed.group != ShockGroup::None && factor(&env, feed.group) != BPS {
                set_factor(&env, feed.group, BPS);
            }
        }
        extend_instance(&env);
        Ok(())
    }

    /// Lets anyone run the shock buttons, for a public demo.
    pub fn set_public_demo(env: Env, public: bool) {
        admin(&env).require_auth();
        env.storage().instance().set(&Key::PublicDemo, &public);
        extend_instance(&env);
    }

    pub fn set_base_price(env: Env, asset: Asset, price: i128) -> Result<(), OracleError> {
        admin(&env).require_auth();
        let mut feeds = feeds(&env);
        let index = feeds
            .iter()
            .position(|feed| feed.asset == asset)
            .ok_or(OracleError::UnknownFeed)? as u32;
        let mut feed = feeds.get_unchecked(index);
        feed.base_price = price;
        feeds.set(index, feed);
        validate_feeds(&feeds)?;
        env.storage().instance().set(&Key::Feeds, &feeds);
        extend_instance(&env);
        Ok(())
    }
}

fn admin(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&Key::Admin)
        .expect("set by the constructor")
}

fn require_operator(env: &Env, caller: &Address) -> Result<(), OracleError> {
    caller.require_auth();
    let public: bool = env
        .storage()
        .instance()
        .get(&Key::PublicDemo)
        .unwrap_or(false);
    if !public && *caller != admin(env) {
        return Err(OracleError::NotAuthorized);
    }
    Ok(())
}

fn feeds(env: &Env) -> Vec<Feed> {
    env.storage()
        .instance()
        .get(&Key::Feeds)
        .expect("set by the constructor")
}

fn find(feeds: &Vec<Feed>, asset: &Asset) -> Option<Feed> {
    feeds.iter().find(|feed| feed.asset == *asset)
}

fn validate_feeds(feeds: &Vec<Feed>) -> Result<(), OracleError> {
    for (index, feed) in feeds.iter().enumerate() {
        if feeds
            .iter()
            .skip(index + 1)
            .any(|other| other.asset == feed.asset)
        {
            return Err(OracleError::DuplicateFeed);
        }
        let quote_ok = match &feed.quote {
            Quote::Usd => true,
            // One conversion only: the FX feed must itself quote USD.
            Quote::Local(fx_asset) => {
                find(feeds, fx_asset).is_some_and(|fx| fx.quote == Quote::Usd)
            }
        };
        let source_ok = match &feed.source {
            Source::Simulated => true,
            Source::Live(live) => live.decimals <= 18,
        };
        if feed.base_price <= 0 || !quote_ok || !source_ok {
            return Err(OracleError::InvalidFeed);
        }
    }
    Ok(())
}

fn live_samples(env: &Env, feed: &Feed, records: u32) -> Option<Vec<PriceData>> {
    let Source::Live(source) = &feed.source else {
        return None;
    };
    let upstream = UpstreamClient::new(env, &source.oracle);
    let samples = if records == 1 {
        let latest = upstream.try_lastprice(&source.asset).ok()?.ok()??;
        Vec::from_array(env, [latest])
    } else if let Some(history) = upstream
        .try_prices(&source.asset, &records)
        .ok()
        .and_then(|r| r.ok())
        .flatten()
    {
        history
    } else {
        // Latest-only upstreams (e.g. pyth-price-adapter) have no `prices` method.
        let latest = upstream.try_lastprice(&source.asset).ok()?.ok()??;
        Vec::from_array(env, [latest])
    };
    let mut rescaled = Vec::new(env);
    for sample in samples.iter() {
        rescaled.push_back(PriceData {
            price: rescale(sample.price, source.decimals)?,
            timestamp: sample.timestamp,
        });
    }
    (!rescaled.is_empty()).then_some(rescaled)
}

fn rescale(price: i128, decimals: u32) -> Option<i128> {
    if decimals > DECIMALS {
        price.checked_div(10i128.checked_pow(decimals - DECIMALS)?)
    } else {
        price.checked_mul(10i128.checked_pow(DECIMALS - decimals)?)
    }
}

/// The feed's own samples, live or simulated, before any FX conversion.
fn shocked_samples(env: &Env, feed: &Feed, records: u32) -> Option<Vec<PriceData>> {
    let samples = live_samples(env, feed, records).unwrap_or_else(|| {
        let current = PriceData {
            price: feed.base_price,
            timestamp: env.ledger().timestamp(),
        };
        Vec::from_array(env, [current])
    });
    let factor_bps = factor(env, feed.group);
    let mut shocked = Vec::new(env);
    for sample in samples.iter() {
        shocked.push_back(PriceData {
            price: sample.price.checked_mul(factor_bps)? / BPS,
            timestamp: sample.timestamp,
        });
    }
    Some(shocked)
}

fn factor(env: &Env, group: ShockGroup) -> i128 {
    env.storage()
        .instance()
        .get(&Key::Factor(group))
        .unwrap_or(BPS)
}

fn set_factor(env: &Env, group: ShockGroup, factor_bps: i128) {
    env.storage()
        .instance()
        .set(&Key::Factor(group), &factor_bps);
    extend_instance(env);
    SimulatedShock { group, factor_bps }.publish(env);
}

/// Compounds a signed `bps` move onto the group's current factor.
fn shock(env: &Env, caller: Address, group: ShockGroup, bps: i128) -> Result<(), OracleError> {
    require_operator(env, &caller)?;
    let shocked = factor(env, group) * (BPS + bps) / BPS;
    if !(MIN_FACTOR_BPS..=MAX_FACTOR_BPS).contains(&shocked) {
        return Err(OracleError::ShockOutOfRange);
    }
    set_factor(env, group, shocked);
    Ok(())
}

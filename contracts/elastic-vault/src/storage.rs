//! Storage layout and TTL policy.
//!
//! * `Instance`: bounded global config and valuation (at most 8 assets).
//! * `Persistent`: per-user `Shares` and `Claim` entries, bumped on every touch
//!   and deleted when they reach zero.
//! * `Temporary`: nominal allowances, kept by OpenZeppelin's allowance helpers.
//!   Their `Allowance`/`Meta`/`Balance` keys do not overlap with [`DataKey`].

use soroban_sdk::{contracttype, Address, Env, String, Vec};

use crate::errors::Error;
use crate::oracle::Sep40Asset;

pub const SCHEMA_VERSION: u32 = 1;

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_EXTEND_TO - DAY_IN_LEDGERS;
const USER_EXTEND_TO: u32 = 60 * DAY_IN_LEDGERS;
const USER_THRESHOLD: u32 = USER_EXTEND_TO - 7 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone)]
enum DataKey {
    SchemaVersion,
    Admin,
    MintPaused,
    TotalShares,
    LockedSeedShares,
    CachedNavUsd,
    ValuationStatus,
    Assets,
    AcceptedSnapshot,
    PendingSnapshot,
    ReservedClaims,
    TokenName,
    TokenSymbol,
    Shares(Address),
    Claim(Address, Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetConfig {
    pub token: Address,
    pub token_decimals: u32,
    /// SEP-40 style feed quoting USD per whole token.
    pub oracle: Address,
    pub oracle_asset: Sep40Asset,
    pub oracle_decimals: u32,
    /// True: median of up to 3 recent `prices`. False: `lastprice`.
    pub use_median: bool,
    pub max_staleness_secs: u64,
    /// Largest price move a single sync may accept without confirmation.
    pub max_deviation_bps: u32,
    /// Sanity bounds, 7-decimal USD.
    pub min_price_usd: i128,
    pub max_price_usd: i128,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ValuationStatus {
    /// Every price came from a fresh reading at the last sync.
    Live = 0,
    /// At least one stale feed carried its last accepted price forward.
    Partial = 1,
    /// Valuation is frozen at the last accepted snapshot, until a sync or the
    /// admin confirms the pending one or NAV fits in an `i128` again.
    CircuitBreakerTripped = 2,
}

/// Prices (7-decimal USD) and observation times (unix seconds), by asset index.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Snapshot {
    pub prices: Vec<i128>,
    pub obs_ts: Vec<u64>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingSnapshot {
    pub prices: Vec<i128>,
    pub obs_ts: Vec<u64>,
    /// `i128::MAX` when the actual NAV does not fit. The admin cannot confirm that.
    pub new_nav: i128,
    pub tripped_at: u64,
    pub partial: bool,
}

pub fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_EXTEND_TO);
}

// ---- Instance ----

pub fn set_schema_version(env: &Env) {
    env.storage()
        .instance()
        .set(&DataKey::SchemaVersion, &SCHEMA_VERSION);
}

pub fn schema_version(env: &Env) -> u32 {
    env.storage()
        .instance()
        .get(&DataKey::SchemaVersion)
        .unwrap_or(0)
}

pub fn set_admin(env: &Env, admin: &Address) {
    env.storage().instance().set(&DataKey::Admin, admin);
}

pub fn admin(env: &Env) -> Result<Address, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Admin)
        .ok_or(Error::NotInitialized)
}

pub fn set_mint_paused(env: &Env, paused: bool) {
    env.storage().instance().set(&DataKey::MintPaused, &paused);
}

pub fn mint_paused(env: &Env) -> bool {
    env.storage()
        .instance()
        .get(&DataKey::MintPaused)
        .unwrap_or(false)
}

pub fn set_total_shares(env: &Env, shares: i128) {
    env.storage().instance().set(&DataKey::TotalShares, &shares);
}

/// Never zero once initialized: the locked seed cannot be redeemed.
pub fn total_shares(env: &Env) -> Result<i128, Error> {
    env.storage()
        .instance()
        .get(&DataKey::TotalShares)
        .ok_or(Error::NotInitialized)
}

pub fn is_initialized(env: &Env) -> bool {
    env.storage().instance().has(&DataKey::TotalShares)
}

pub fn set_locked_seed_shares(env: &Env, shares: i128) {
    env.storage()
        .instance()
        .set(&DataKey::LockedSeedShares, &shares);
}

pub fn locked_seed_shares(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&DataKey::LockedSeedShares)
        .unwrap_or(0)
}

pub fn set_nav(env: &Env, nav_usd: i128) {
    env.storage()
        .instance()
        .set(&DataKey::CachedNavUsd, &nav_usd);
}

pub fn nav(env: &Env) -> Result<i128, Error> {
    env.storage()
        .instance()
        .get(&DataKey::CachedNavUsd)
        .ok_or(Error::NotInitialized)
}

pub fn set_status(env: &Env, status: ValuationStatus) {
    env.storage()
        .instance()
        .set(&DataKey::ValuationStatus, &status);
}

pub fn status(env: &Env) -> Result<ValuationStatus, Error> {
    env.storage()
        .instance()
        .get(&DataKey::ValuationStatus)
        .ok_or(Error::NotInitialized)
}

pub fn set_assets(env: &Env, assets: &Vec<AssetConfig>) {
    env.storage().instance().set(&DataKey::Assets, assets);
}

pub fn assets(env: &Env) -> Result<Vec<AssetConfig>, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Assets)
        .ok_or(Error::NotInitialized)
}

pub fn set_accepted(env: &Env, snapshot: &Snapshot) {
    env.storage()
        .instance()
        .set(&DataKey::AcceptedSnapshot, snapshot);
}

pub fn accepted(env: &Env) -> Result<Snapshot, Error> {
    env.storage()
        .instance()
        .get(&DataKey::AcceptedSnapshot)
        .ok_or(Error::NotInitialized)
}

pub fn set_pending(env: &Env, pending: &PendingSnapshot) {
    env.storage()
        .instance()
        .set(&DataKey::PendingSnapshot, pending);
}

pub fn pending(env: &Env) -> Option<PendingSnapshot> {
    env.storage().instance().get(&DataKey::PendingSnapshot)
}

pub fn clear_pending(env: &Env) {
    env.storage().instance().remove(&DataKey::PendingSnapshot);
}

pub fn set_reserved_claims(env: &Env, reserved: &Vec<i128>) {
    env.storage()
        .instance()
        .set(&DataKey::ReservedClaims, reserved);
}

pub fn reserved_claims(env: &Env) -> Result<Vec<i128>, Error> {
    env.storage()
        .instance()
        .get(&DataKey::ReservedClaims)
        .ok_or(Error::NotInitialized)
}

pub fn set_metadata(env: &Env, name: &String, symbol: &String) {
    env.storage().instance().set(&DataKey::TokenName, name);
    env.storage().instance().set(&DataKey::TokenSymbol, symbol);
}

pub fn token_name(env: &Env) -> String {
    env.storage()
        .instance()
        .get(&DataKey::TokenName)
        .unwrap_or_else(|| String::from_str(env, "Elastic USD"))
}

pub fn token_symbol(env: &Env) -> String {
    env.storage()
        .instance()
        .get(&DataKey::TokenSymbol)
        .unwrap_or_else(|| String::from_str(env, "eUSD"))
}

// ---- Persistent ----

fn user_amount(env: &Env, key: &DataKey) -> i128 {
    let storage = env.storage().persistent();
    match storage.get(key) {
        Some(amount) => {
            storage.extend_ttl(key, USER_THRESHOLD, USER_EXTEND_TO);
            amount
        }
        None => 0,
    }
}

fn set_user_amount(env: &Env, key: &DataKey, amount: i128) {
    let storage = env.storage().persistent();
    if amount == 0 {
        storage.remove(key);
    } else {
        storage.set(key, &amount);
        storage.extend_ttl(key, USER_THRESHOLD, USER_EXTEND_TO);
    }
}

pub fn shares(env: &Env, user: &Address) -> i128 {
    user_amount(env, &DataKey::Shares(user.clone()))
}

pub fn set_shares(env: &Env, user: &Address, shares: i128) {
    set_user_amount(env, &DataKey::Shares(user.clone()), shares);
}

pub fn claim(env: &Env, user: &Address, asset: &Address) -> i128 {
    user_amount(env, &DataKey::Claim(user.clone(), asset.clone()))
}

pub fn set_claim(env: &Env, user: &Address, asset: &Address, amount: i128) {
    set_user_amount(env, &DataKey::Claim(user.clone(), asset.clone()), amount);
}

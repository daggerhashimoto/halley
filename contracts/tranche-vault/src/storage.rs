//! Storage layout and TTL policy.
//!
//! * `Instance`: the pinned addresses and the bounded senior-tranche totals.
//! * `Persistent`: per-user `SeniorShares`, bumped on every touch and deleted
//!   when they reach zero.
//! * `Temporary`: nominal sUSD allowances, kept by OpenZeppelin's allowance
//!   helpers. Their `Allowance`/`Meta`/`Balance` keys do not overlap with
//!   [`DataKey`].

use soroban_sdk::{contracttype, Address, Env, String};

use crate::errors::Error;

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_EXTEND_TO - DAY_IN_LEDGERS;
const USER_EXTEND_TO: u32 = 60 * DAY_IN_LEDGERS;
const USER_THRESHOLD: u32 = USER_EXTEND_TO - 7 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    Senior,
    LockedSeniorShares,
    TokenName,
    TokenSymbol,
    SeniorYieldShareBps,
    SeniorShares(Address),
}

/// Pinned by the constructor and never written again.
#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub admin: Address,
    pub weusd: Address,
    pub eusd: Address,
    pub xbasket: Address,
}

#[contracttype]
#[derive(Clone)]
pub struct Senior {
    /// What sUSD is owed, 7-decimal USD. Exceeds the collateral after a crash
    /// that wipes junior out, until prices recover.
    pub nav: i128,
    /// Never zero once initialized: the locked seed cannot be redeemed.
    pub total_shares: i128,
    /// Highest USD value of one weUSD already shared with sUSD.
    pub hwm_rate: i128,
    pub last_epoch_ts: u64,
}

pub fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_EXTEND_TO);
}

// ---- Instance ----

pub fn set_config(env: &Env, config: &Config) {
    env.storage().instance().set(&DataKey::Config, config);
}

pub fn config(env: &Env) -> Config {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .expect("set by the constructor")
}

pub fn set_senior(env: &Env, senior: &Senior) {
    env.storage().instance().set(&DataKey::Senior, senior);
}

pub fn senior(env: &Env) -> Result<Senior, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Senior)
        .ok_or(Error::NotInitialized)
}

pub fn is_initialized(env: &Env) -> bool {
    env.storage().instance().has(&DataKey::Senior)
}

pub fn set_locked_senior_shares(env: &Env, shares: i128) {
    env.storage()
        .instance()
        .set(&DataKey::LockedSeniorShares, &shares);
}

pub fn locked_senior_shares(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&DataKey::LockedSeniorShares)
        .unwrap_or(0)
}

pub fn set_metadata(env: &Env, name: &String, symbol: &String) {
    env.storage().instance().set(&DataKey::TokenName, name);
    env.storage().instance().set(&DataKey::TokenSymbol, symbol);
}

pub fn token_name(env: &Env) -> String {
    env.storage()
        .instance()
        .get(&DataKey::TokenName)
        .unwrap_or_else(|| String::from_str(env, "Senior Elastic USD"))
}

pub fn token_symbol(env: &Env) -> String {
    env.storage()
        .instance()
        .get(&DataKey::TokenSymbol)
        .unwrap_or_else(|| String::from_str(env, "sUSD"))
}

pub fn set_senior_yield_share_bps(env: &Env, bps: u32) {
    env.storage()
        .instance()
        .set(&DataKey::SeniorYieldShareBps, &bps);
}

pub fn senior_yield_share_bps(env: &Env) -> u32 {
    env.storage()
        .instance()
        .get(&DataKey::SeniorYieldShareBps)
        .unwrap_or(crate::SENIOR_YIELD_SHARE_BPS)
}

// ---- Persistent ----

pub fn shares(env: &Env, user: &Address) -> i128 {
    let key = DataKey::SeniorShares(user.clone());
    let storage = env.storage().persistent();
    match storage.get(&key) {
        Some(shares) => {
            storage.extend_ttl(&key, USER_THRESHOLD, USER_EXTEND_TO);
            shares
        }
        None => 0,
    }
}

pub fn set_shares(env: &Env, user: &Address, shares: i128) {
    let key = DataKey::SeniorShares(user.clone());
    let storage = env.storage().persistent();
    if shares == 0 {
        storage.remove(&key);
    } else {
        storage.set(&key, &shares);
        storage.extend_ttl(&key, USER_THRESHOLD, USER_EXTEND_TO);
    }
}

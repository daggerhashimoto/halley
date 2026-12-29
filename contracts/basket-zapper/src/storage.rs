//! Instance-only storage layout and TTL policy.
//!
//! `BasketZapper` is stateless with respect to user funds and never stores
//! per-user balances. Everything lives in bounded `Instance` storage.

use soroban_sdk::{contracttype, Address, Env, Vec};

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_EXTEND_TO - DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    Routes,
    Paused,
}

/// Core addresses pinned at deployment (tranche vault may be attached later if
/// deployed after the zapper).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub usdc: Address,
    pub eusd: Address,
    pub weusd: Address,
    pub tranche_vault: Option<Address>,
    pub xbasket: Option<Address>,
    /// Ordered basket token addresses cached from `eusd.asset_configs()`.
    pub assets: Vec<Address>,
}

/// Direct SushiSwap V3 Soroban pool (`CD7ZJUQE...`, `CDMJRRH5...`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SushiV3Route {
    pub pool: Address,
    /// `true` when `pool.token0() == usdc`; `false` when `pool.token1() == usdc`.
    pub usdc_is_token0: bool,
}

/// Direct Aquarius Soroban AMM pool (`CCKGQSQG...`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AquariusRoute {
    pub pool: Address,
    pub usdc_idx: u32,
    pub asset_idx: u32,
}

/// Per-leg direct liquidity pool route (ordered to match `ElasticVault`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PoolRoute {
    /// Asset is `usdc` itself — no swap required.
    DirectInput,
    SushiV3(SushiV3Route),
    Aquarius(AquariusRoute),
}

pub fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_EXTEND_TO);
}

pub fn set_config(env: &Env, config: &Config) {
    env.storage().instance().set(&DataKey::Config, config);
}

pub fn config(env: &Env) -> Config {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .expect("set by constructor")
}

pub fn set_routes(env: &Env, routes: &Vec<PoolRoute>) {
    env.storage().instance().set(&DataKey::Routes, routes);
}

pub fn routes(env: &Env) -> Vec<PoolRoute> {
    env.storage()
        .instance()
        .get(&DataKey::Routes)
        .expect("set by constructor")
}

pub fn set_paused(env: &Env, paused: bool) {
    env.storage().instance().set(&DataKey::Paused, &paused);
}

pub fn paused(env: &Env) -> bool {
    env.storage()
        .instance()
        .get(&DataKey::Paused)
        .unwrap_or(false)
}

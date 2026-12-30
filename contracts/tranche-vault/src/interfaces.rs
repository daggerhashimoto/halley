//! The parts of eUSD, weUSD and xBASKET this vault calls.
//!
//! Declared here instead of depending on those crates, which would link their
//! exported functions into this contract's WASM.

use soroban_sdk::{contractclient, contracttype, Address, Env, String};

/// Mirrors `elastic_vault::ValuationStatus`.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ValuationStatus {
    Live = 0,
    Partial = 1,
    CircuitBreakerTripped = 2,
}

#[contractclient(name = "EusdClient")]
pub trait Eusd {
    fn valuation_status(env: Env) -> ValuationStatus;
    fn snapshot_min_obs_ts(env: Env) -> u64;
}

/// weUSD beyond its SEP-41 surface.
#[contractclient(name = "WeusdClient")]
pub trait Weusd {
    fn asset(env: Env) -> Address;
    /// 7-decimal USD value of `shares` raw weUSD, rounded down.
    fn convert_to_assets(env: Env, shares: i128) -> i128;
}

#[contractclient(name = "XBasketClient")]
pub trait XBasket {
    fn mint(env: Env, to: Address, amount: i128);
    fn burn_by_vault(env: Env, from: Address, amount: i128);
    fn total_supply(env: Env) -> i128;
    fn set_metadata(env: Env, name: String, symbol: String);
}

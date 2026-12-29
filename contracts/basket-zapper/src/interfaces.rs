//! External contract interfaces called by `BasketZapper`.
//!
//! Declared locally instead of depending on sibling contract crates, so their
//! exported symbols are never linked into this contract's WASM.

use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol, Vec, U256};

// ---- Velorum V1 & V2 ----

/// Mirrors `elastic_vault::Sep40Asset`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Sep40Asset {
    Stellar(Address),
    Other(Symbol),
}

/// Mirrors `elastic_vault::AssetConfig`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetConfig {
    pub token: Address,
    pub token_decimals: u32,
    pub oracle: Address,
    pub oracle_asset: Sep40Asset,
    pub oracle_decimals: u32,
    pub use_median: bool,
    pub max_staleness_secs: u64,
    pub max_deviation_bps: u32,
    pub min_price_usd: i128,
    pub max_price_usd: i128,
}

#[contractclient(name = "ElasticVaultClient")]
pub trait ElasticVault {
    fn asset_configs(env: Env) -> Vec<AssetConfig>;
    fn preview_mint_shares(env: Env, shares_out: i128) -> Vec<i128>;
    fn preview_redeem_shares(env: Env, shares_in: i128) -> Vec<i128>;
    fn mint_shares(env: Env, user: Address, shares_out: i128, max_in: Vec<i128>) -> Vec<i128>;
    fn redeem_shares(
        env: Env,
        user: Address,
        shares_in: i128,
        to: Address,
        min_out: Vec<i128>,
    ) -> Vec<i128>;
    fn transfer_shares(env: Env, from: Address, to: Address, shares: i128);
    fn claim_of(env: Env, user: Address, asset: Address) -> i128;
}

#[contractclient(name = "WeUsdClient")]
pub trait WeUsd {
    fn asset(env: Env) -> Address;
    fn wrap_shares(env: Env, user: Address, shares: i128) -> i128;
    fn unwrap(env: Env, user: Address, weusd_amt: i128) -> i128;
}

#[contractclient(name = "TrancheVaultClient")]
pub trait TrancheVault {
    fn eusd(env: Env) -> Address;
    fn weusd(env: Env) -> Address;
    fn xbasket(env: Env) -> Address;
    fn mint_senior(env: Env, user: Address, weusd_in: i128, min_shares_out: i128) -> i128;
    fn mint_junior(env: Env, user: Address, weusd_in: i128, min_xbasket_out: i128) -> i128;
    fn redeem_senior(
        env: Env,
        user: Address,
        shares_in: i128,
        to: Address,
        min_weusd_out: i128,
    ) -> i128;
    fn redeem_junior(
        env: Env,
        user: Address,
        xbasket_in: i128,
        to: Address,
        min_weusd_out: i128,
    ) -> i128;
    fn preview_mint_senior(env: Env, weusd_in: i128) -> i128;
    fn preview_mint_junior(env: Env, weusd_in: i128) -> i128;
    fn preview_redeem_senior(env: Env, shares_in: i128) -> i128;
    fn preview_redeem_junior(env: Env, xbasket_in: i128) -> i128;
    fn transfer_shares(env: Env, from: Address, to: Address, shares: i128);
}

// ---- SushiSwap V3 Stellar Pool (verified on Mainnet CD7ZJUQE...3U3T5) ----

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OracleHints {
    pub checkpoint: u32,
    pub checkpoint_min: u32,
    pub slot: u128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SwapResult {
    pub amount0: i128,
    pub amount1: i128,
    pub liquidity: u128,
    pub sqrt_price_x96: U256,
    pub tick: i32,
}

#[contractclient(name = "SushiV3PoolClient")]
pub trait SushiV3Pool {
    fn token0(env: Env) -> Address;
    fn token1(env: Env) -> Address;
    fn get_oracle_hints(env: Env) -> OracleHints;
    fn quote_exact_output(
        env: Env,
        zero_for_one: bool,
        amount_out: i128,
        sqrt_price_limit_x96: U256,
    ) -> SwapResult;
    fn quote_exact_input(
        env: Env,
        zero_for_one: bool,
        amount_in: i128,
        sqrt_price_limit_x96: U256,
    ) -> SwapResult;
    fn swap(
        env: Env,
        sender: Address,
        recipient: Address,
        zero_for_one: bool,
        amount_specified: i128,
        sqrt_price_limit_x96: U256,
        hints: OracleHints,
    ) -> SwapResult;
}

// ---- Aquarius Soroban AMM Pool (verified on Mainnet CCKGQSQG...L2AD) ----

#[contractclient(name = "AquariusPoolClient")]
pub trait AquariusPool {
    fn get_tokens(env: Env) -> Vec<Address>;
    fn swap(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        in_amount: u128,
        out_min: u128,
    ) -> u128;
    fn swap_strict_receive(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        out_amount: u128,
        in_max: u128,
    ) -> u128;
    fn estimate_swap(env: Env, in_idx: u32, out_idx: u32, in_amount: u128) -> u128;
    fn estimate_swap_strict_receive(env: Env, in_idx: u32, out_idx: u32, out_amount: u128) -> u128;
}

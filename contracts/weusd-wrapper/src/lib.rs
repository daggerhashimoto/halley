#![no_std]
//! weUSD: an exact-transfer SEP-41 token where 1 weUSD is 1 locked eUSD share.
//!
//! eUSD balances rebase; weUSD balances never do, so AMMs and lending pools can
//! hold it. Its supply is tracked separately from the shares in custody, so
//! eUSD sent here directly never changes what a weUSD is worth.

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, Address, Env, MuxedAddress, String,
};
use stellar_tokens::fungible::{
    burnable::{emit_burn, FungibleBurnable},
    total_supply::{decrease_total_supply, FungibleTotalSupply, TotalSupply},
    Base, FungibleToken,
};

#[cfg(test)]
mod test;

/// Matches eUSD's share decimals: 1 raw weUSD unit is 1 raw share.
pub const DECIMALS: u32 = 13;

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_EXTEND_TO - DAY_IN_LEDGERS;

/// The parts of the eUSD vault this wrapper relies on.
#[contractclient(name = "ElasticVaultClient")]
pub trait ElasticVault {
    fn admin(env: Env) -> Address;
    fn balance(env: Env, id: Address) -> i128;
    fn shares_of(env: Env, user: Address) -> i128;
    fn transfer_shares(env: Env, from: Address, to: Address, shares: i128);
    fn assets_from_shares(env: Env, shares: i128) -> i128;
    fn shares_from_assets(env: Env, amount: i128) -> i128;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    /// Public burning is disabled; `unwrap` returns the backing shares.
    UseUnwrap = 2,
    MetadataLocked = 3,
    InvalidMetadata = 4,
}

#[contracttype]
enum DataKey {
    EUsdContract,
    MetadataLocked,
}

#[contractevent]
pub struct Wrap {
    #[topic]
    pub user: Address,
    pub shares: i128,
}

#[contractevent]
pub struct Unwrap {
    #[topic]
    pub user: Address,
    pub shares: i128,
}

#[contract]
pub struct WeUsd;

#[contractimpl]
impl WeUsd {
    pub fn __constructor(env: Env, eusd: Address) {
        env.storage().instance().set(&DataKey::EUsdContract, &eusd);
        Base::set_metadata(
            &env,
            DECIMALS,
            String::from_str(&env, "Wrapped Elastic USD"),
            String::from_str(&env, "weUSD"),
        );
    }

    /// One-time pre-launch override of the SEP-41 `name` and `symbol`.
    ///
    /// Authorized by the underlying vault's admin before any shares have ever
    /// been wrapped. Defaults to `"Wrapped Elastic USD"` / `"weUSD"`.
    pub fn set_metadata(env: Env, name: String, symbol: String) -> Result<(), Error> {
        eusd_client(&env).admin().require_auth();
        if env
            .storage()
            .instance()
            .get(&DataKey::MetadataLocked)
            .unwrap_or(false)
            || TotalSupply::total_supply(&env) > 0
        {
            return Err(Error::MetadataLocked);
        }
        if name.is_empty() || symbol.is_empty() {
            return Err(Error::InvalidMetadata);
        }
        Base::set_metadata(&env, DECIMALS, name, symbol);
        env.storage()
            .instance()
            .set(&DataKey::MetadataLocked, &true);
        extend_instance(&env);
        Ok(())
    }

    /// Locks exactly `shares` eUSD shares and mints as many weUSD.
    ///
    /// The user's one signature covers this call and the nested
    /// `eusd.transfer_shares`; no allowance is ever granted.
    pub fn wrap_shares(env: Env, user: Address, shares: i128) -> Result<i128, Error> {
        user.require_auth();
        wrap(&env, &user, shares)
    }

    /// Wraps a nominal eUSD amount. The full balance wraps every share;
    /// anything less rounds down in shares. Returns the weUSD minted.
    pub fn wrap_amount(env: Env, user: Address, eusd_amt: i128) -> Result<i128, Error> {
        user.require_auth();
        if eusd_amt <= 0 {
            return Err(Error::InvalidAmount);
        }
        let eusd = eusd_client(&env);
        let shares = if eusd_amt == eusd.balance(&user) {
            eusd.shares_of(&user)
        } else {
            eusd.shares_from_assets(&eusd_amt)
        };
        wrap(&env, &user, shares)
    }

    /// Burns `weusd_amt` and returns the same number of eUSD shares.
    pub fn unwrap(env: Env, user: Address, weusd_amt: i128) -> Result<i128, Error> {
        user.require_auth();
        if weusd_amt <= 0 {
            return Err(Error::InvalidAmount);
        }
        // `TotalSupply::burn` would authorize `user` a second time in this frame.
        Base::update(&env, Some(&user), None, weusd_amt);
        decrease_total_supply(&env, weusd_amt);
        emit_burn(&env, &user, weusd_amt);

        eusd_client(&env).transfer_shares(&env.current_contract_address(), &user, &weusd_amt);
        extend_instance(&env);
        Unwrap {
            user,
            shares: weusd_amt,
        }
        .publish(&env);
        Ok(weusd_amt)
    }

    // ---- SEP-56 style views ----

    /// The underlying eUSD contract.
    pub fn asset(env: Env) -> Address {
        eusd_address(&env)
    }

    /// Nominal eUSD backing the weUSD supply. Shares sent here directly, beyond
    /// the wrapped supply, are deliberately not counted.
    pub fn total_assets(env: Env) -> i128 {
        eusd_client(&env).assets_from_shares(&TotalSupply::total_supply(&env))
    }

    pub fn convert_to_shares(env: Env, assets: i128) -> i128 {
        eusd_client(&env).shares_from_assets(&assets)
    }

    pub fn convert_to_assets(env: Env, shares: i128) -> i128 {
        eusd_client(&env).assets_from_shares(&shares)
    }
}

// ---- SEP-41, from OpenZeppelin's supply-tracking token ----

#[contractimpl(contracttrait)]
impl FungibleToken for WeUsd {
    type ContractType = TotalSupply;
}

#[contractimpl(contracttrait)]
impl FungibleTotalSupply for WeUsd {}

#[contractimpl(contracttrait)]
impl FungibleBurnable for WeUsd {
    /// Disabled: would strand the eUSD shares backing the burned weUSD.
    fn burn(e: &Env, _from: Address, _amount: i128) {
        panic_with_error!(e, Error::UseUnwrap);
    }

    /// Disabled: would strand the eUSD shares backing the burned weUSD.
    fn burn_from(e: &Env, _spender: Address, _from: Address, _amount: i128) {
        panic_with_error!(e, Error::UseUnwrap);
    }
}

/// The caller must already have authorized `user`.
fn wrap(env: &Env, user: &Address, shares: i128) -> Result<i128, Error> {
    if shares <= 0 {
        return Err(Error::InvalidAmount);
    }
    eusd_client(env).transfer_shares(user, &env.current_contract_address(), &shares);
    if TotalSupply::total_supply(env) == 0 {
        env.storage()
            .instance()
            .set(&DataKey::MetadataLocked, &true);
    }
    TotalSupply::mint(env, user, shares);
    extend_instance(env);
    Wrap {
        user: user.clone(),
        shares,
    }
    .publish(env);
    Ok(shares)
}

fn eusd_address(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&DataKey::EUsdContract)
        .expect("set by the constructor")
}

fn eusd_client(env: &Env) -> ElasticVaultClient<'_> {
    ElasticVaultClient::new(env, &eusd_address(env))
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_EXTEND_TO);
}

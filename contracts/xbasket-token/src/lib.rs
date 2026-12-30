#![no_std]
//! xBASKET: the junior, first-loss token of the tranche vault.
//!
//! An exact-transfer SEP-41 token whose balances never rebase; what one is worth
//! moves instead. Only the vault pinned at deployment can mint or burn it, so
//! its supply always equals the vault's outstanding junior claims.

#[cfg(test)]
extern crate std;
#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env,
    MuxedAddress, String,
};
use stellar_tokens::fungible::{
    burnable::{emit_burn, FungibleBurnable},
    total_supply::{decrease_total_supply, FungibleTotalSupply, TotalSupply},
    Base, FungibleToken,
};

pub const DECIMALS: u32 = 13;

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_EXTEND_TO - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    /// Public burning is disabled; the vault's `redeem_junior` pays out collateral.
    UseRedeem = 2,
    /// The vault can never spend xBASKET sent to it.
    InvalidRecipient = 3,
    MetadataLocked = 4,
    InvalidMetadata = 5,
}

#[contracttype]
enum DataKey {
    Vault,
    MetadataLocked,
}

#[contract]
pub struct XBasketToken;

#[contractimpl]
impl XBasketToken {
    /// Pins the only address that may ever mint or burn.
    pub fn __constructor(env: Env, vault: Address) {
        env.storage().instance().set(&DataKey::Vault, &vault);
        Base::set_metadata(
            &env,
            DECIMALS,
            String::from_str(&env, "Elastic Junior Basket"),
            String::from_str(&env, "xBASKET"),
        );
    }

    pub fn vault(env: Env) -> Address {
        vault(&env)
    }

    /// One-time pre-mint override of SEP-41 `name` and `symbol`, authorized
    /// exclusively by the pinned `TrancheVault`.
    pub fn set_metadata(env: Env, name: String, symbol: String) -> Result<(), Error> {
        vault(&env).require_auth();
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

    pub fn mint(env: Env, to: Address, amount: i128) -> Result<(), Error> {
        vault(&env).require_auth();
        require_positive(amount)?;
        if TotalSupply::total_supply(&env) == 0 {
            env.storage()
                .instance()
                .set(&DataKey::MetadataLocked, &true);
        }
        TotalSupply::mint(&env, &to, amount);
        extend_instance(&env);
        Ok(())
    }

    /// Burns from `from` on the vault's authority alone: the vault has already
    /// authorized `from` in the `redeem_junior` call that leads here.
    pub fn burn_by_vault(env: Env, from: Address, amount: i128) -> Result<(), Error> {
        vault(&env).require_auth();
        require_positive(amount)?;
        // `TotalSupply::burn` would demand a second signature from `from`.
        Base::update(&env, Some(&from), None, amount);
        decrease_total_supply(&env, amount);
        emit_burn(&env, &from, amount);
        extend_instance(&env);
        Ok(())
    }
}

// ---- SEP-41, from OpenZeppelin's supply-tracking token ----

#[contractimpl(contracttrait)]
impl FungibleToken for XBasketToken {
    type ContractType = TotalSupply;

    fn transfer(e: &Env, from: Address, to: MuxedAddress, amount: i128) {
        require_not_vault(e, &to.address());
        Base::transfer(e, &from, &to, amount);
        extend_instance(e);
    }

    fn transfer_from(e: &Env, spender: Address, from: Address, to: Address, amount: i128) {
        require_not_vault(e, &to);
        Base::transfer_from(e, &spender, &from, &to, amount);
        extend_instance(e);
    }

    fn approve(e: &Env, owner: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        Base::approve(e, &owner, &spender, amount, live_until_ledger);
        extend_instance(e);
    }
}

#[contractimpl(contracttrait)]
impl FungibleTotalSupply for XBasketToken {}

#[contractimpl(contracttrait)]
impl FungibleBurnable for XBasketToken {
    /// Disabled: would strand the collateral behind the burned xBASKET.
    fn burn(e: &Env, _from: Address, _amount: i128) {
        panic_with_error!(e, Error::UseRedeem);
    }

    /// Disabled: would strand the collateral behind the burned xBASKET.
    fn burn_from(e: &Env, _spender: Address, _from: Address, _amount: i128) {
        panic_with_error!(e, Error::UseRedeem);
    }
}

fn vault(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&DataKey::Vault)
        .expect("set by the constructor")
}

fn require_positive(amount: i128) -> Result<(), Error> {
    if amount <= 0 {
        return Err(Error::InvalidAmount);
    }
    Ok(())
}

fn require_not_vault(env: &Env, to: &Address) {
    if *to == vault(env) {
        panic_with_error!(env, Error::InvalidRecipient);
    }
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_EXTEND_TO);
}

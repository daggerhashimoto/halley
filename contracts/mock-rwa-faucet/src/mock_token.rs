//! A standard SEP-41 token anyone can mint, with admin hooks that reproduce the
//! ways real tokenized assets misbehave: frozen transfers, issuer clawbacks and
//! stock splits.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    token::TokenInterface, Address, Env, MuxedAddress, String, Vec,
};
use stellar_tokens::fungible::{emit_transfer, Base};

use crate::{extend_instance, EXTEND_THRESHOLD, EXTEND_TO};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum TokenError {
    InvalidAmount = 1,
    InsufficientBalance = 2,
    TransfersDisabled = 3,
    InvalidSplit = 4,
    MathOverflow = 5,
}

#[contracttype]
enum Key {
    Admin,
    FailTransfers,
    Splits,
    Holding(Address),
}

/// Every holder's balance becomes `floor(balance * numerator / denominator)`.
#[contracttype]
#[derive(Clone)]
pub struct Split {
    pub numerator: u32,
    pub denominator: u32,
}

/// `amount` as of the first `splits_applied` splits; later ones apply on read.
#[contracttype]
struct Holding {
    amount: i128,
    splits_applied: u32,
}

#[contractevent(topics = ["mint"], data_format = "single-value")]
pub struct Mint {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent(topics = ["burn"], data_format = "single-value")]
pub struct Burn {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contractevent(topics = ["clawback"], data_format = "single-value")]
pub struct Clawback {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contract]
pub struct MockToken;

#[contractimpl]
impl MockToken {
    pub fn __constructor(env: Env, admin: Address, decimals: u32, name: String, symbol: String) {
        env.storage().instance().set(&Key::Admin, &admin);
        Base::set_metadata(&env, decimals, name, symbol);
    }

    /// Permissionless: these tokens are worthless by design.
    pub fn faucet_mint(env: Env, to: Address, amount: i128) -> Result<(), TokenError> {
        require_positive(amount)?;
        credit(&env, &to, amount)?;
        extend_instance(&env);
        Mint { to, amount }.publish(&env);
        Ok(())
    }

    /// Makes every transfer fail, like an issuer freeze or missing trustline.
    pub fn set_fail_transfers(env: Env, fail: bool) {
        require_admin(&env);
        env.storage().instance().set(&Key::FailTransfers, &fail);
    }

    pub fn admin_clawback(env: Env, from: Address, amount: i128) -> Result<(), TokenError> {
        require_admin(&env);
        require_positive(amount)?;
        debit(&env, &from, amount)?;
        Clawback { from, amount }.publish(&env);
        Ok(())
    }

    /// Rescales all balances at once, e.g. `(10, 1)` for a 10-for-1 split.
    pub fn simulate_split(env: Env, numerator: u32, denominator: u32) -> Result<(), TokenError> {
        require_admin(&env);
        if numerator == 0 || denominator == 0 {
            return Err(TokenError::InvalidSplit);
        }
        let mut splits = splits(&env);
        splits.push_back(Split {
            numerator,
            denominator,
        });
        env.storage().instance().set(&Key::Splits, &splits);
        Ok(())
    }
}

#[contractimpl]
impl TokenInterface for MockToken {
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        Base::allowance(&env, &from, &spender)
    }

    fn approve(env: Env, from: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        Base::approve(&env, &from, &spender, amount, live_until_ledger);
    }

    fn balance(env: Env, id: Address) -> i128 {
        balance(&env, &id).unwrap_or_else(|error| panic_with_error!(&env, error))
    }

    fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        move_balance(&env, &from, &to, amount)
            .unwrap_or_else(|error| panic_with_error!(&env, error));
    }

    fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        Base::spend_allowance(&env, &from, &spender, amount);
        move_balance(&env, &from, &to.into(), amount)
            .unwrap_or_else(|error| panic_with_error!(&env, error));
    }

    fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        burn(&env, from, amount);
    }

    fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        spender.require_auth();
        Base::spend_allowance(&env, &from, &spender, amount);
        burn(&env, from, amount);
    }

    fn decimals(env: Env) -> u32 {
        Base::decimals(&env)
    }

    fn name(env: Env) -> String {
        Base::name(&env)
    }

    fn symbol(env: Env) -> String {
        Base::symbol(&env)
    }
}

fn require_admin(env: &Env) {
    let admin: Address = env
        .storage()
        .instance()
        .get(&Key::Admin)
        .expect("set by the constructor");
    admin.require_auth();
    extend_instance(env);
}

fn require_positive(amount: i128) -> Result<(), TokenError> {
    if amount <= 0 {
        return Err(TokenError::InvalidAmount);
    }
    Ok(())
}

fn splits(env: &Env) -> Vec<Split> {
    env.storage()
        .instance()
        .get(&Key::Splits)
        .unwrap_or_else(|| Vec::new(env))
}

fn balance(env: &Env, id: &Address) -> Result<i128, TokenError> {
    let key = Key::Holding(id.clone());
    let storage = env.storage().persistent();
    let Some(holding) = storage.get::<_, Holding>(&key) else {
        return Ok(0);
    };
    storage.extend_ttl(&key, EXTEND_THRESHOLD, EXTEND_TO);
    let mut amount = holding.amount;
    for split in splits(env).iter().skip(holding.splits_applied as usize) {
        amount = amount
            .checked_mul(split.numerator.into())
            .ok_or(TokenError::MathOverflow)?
            / i128::from(split.denominator);
    }
    Ok(amount)
}

fn set_balance(env: &Env, id: &Address, amount: i128) {
    let key = Key::Holding(id.clone());
    let holding = Holding {
        amount,
        splits_applied: splits(env).len(),
    };
    let storage = env.storage().persistent();
    storage.set(&key, &holding);
    storage.extend_ttl(&key, EXTEND_THRESHOLD, EXTEND_TO);
}

fn credit(env: &Env, to: &Address, amount: i128) -> Result<(), TokenError> {
    let credited = balance(env, to)?
        .checked_add(amount)
        .ok_or(TokenError::MathOverflow)?;
    set_balance(env, to, credited);
    Ok(())
}

fn debit(env: &Env, from: &Address, amount: i128) -> Result<(), TokenError> {
    let held = balance(env, from)?;
    if held < amount {
        return Err(TokenError::InsufficientBalance);
    }
    set_balance(env, from, held - amount);
    Ok(())
}

fn move_balance(
    env: &Env,
    from: &Address,
    to: &MuxedAddress,
    amount: i128,
) -> Result<(), TokenError> {
    if amount < 0 {
        return Err(TokenError::InvalidAmount);
    }
    let fail: bool = env
        .storage()
        .instance()
        .get(&Key::FailTransfers)
        .unwrap_or(false);
    if fail {
        return Err(TokenError::TransfersDisabled);
    }
    debit(env, from, amount)?;
    credit(env, &to.address(), amount)?;
    extend_instance(env);
    emit_transfer(env, from, &to.address(), to.id(), amount);
    Ok(())
}

fn burn(env: &Env, from: Address, amount: i128) {
    require_positive(amount)
        .and_then(|()| debit(env, &from, amount))
        .unwrap_or_else(|error| panic_with_error!(env, error));
    Burn { from, amount }.publish(env);
}

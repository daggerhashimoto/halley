//! Hands out the whole demo basket in one transaction.

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, Address, Env, Vec,
};

use crate::extend_instance;

/// Largest number of packs one call may mint.
pub const MAX_PACKS: u32 = 1_000;

#[contractclient(name = "FaucetTokenClient")]
pub trait FaucetToken {
    fn faucet_mint(env: Env, to: Address, amount: i128);
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum FaucetError {
    InvalidPack = 1,
    InvalidMultiplier = 2,
    MathOverflow = 3,
}

/// `amount` raw units of `token` in a single pack.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PackItem {
    pub token: Address,
    pub amount: i128,
}

#[contracttype]
enum Key {
    Pack,
}

#[contract]
pub struct BasketFaucet;

#[contractimpl]
impl BasketFaucet {
    /// Use the vault's seed amounts as the pack so it matches the mint mix.
    pub fn __constructor(env: Env, pack: Vec<PackItem>) -> Result<(), FaucetError> {
        if pack.is_empty() || pack.iter().any(|item| item.amount <= 0) {
            return Err(FaucetError::InvalidPack);
        }
        env.storage().instance().set(&Key::Pack, &pack);
        Ok(())
    }

    /// Permissionless, like the tokens' own `faucet_mint`.
    pub fn mint_basket_pack(
        env: Env,
        user: Address,
        pack_multiplier: u32,
    ) -> Result<(), FaucetError> {
        if pack_multiplier == 0 || pack_multiplier > MAX_PACKS {
            return Err(FaucetError::InvalidMultiplier);
        }
        for item in Self::pack(env.clone()).iter() {
            let amount = item
                .amount
                .checked_mul(pack_multiplier.into())
                .ok_or(FaucetError::MathOverflow)?;
            FaucetTokenClient::new(&env, &item.token).faucet_mint(&user, &amount);
        }
        extend_instance(&env);
        Ok(())
    }

    pub fn pack(env: Env) -> Vec<PackItem> {
        env.storage()
            .instance()
            .get(&Key::Pack)
            .expect("set by the constructor")
    }
}

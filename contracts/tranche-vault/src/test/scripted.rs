//! A stand-in for weUSD and eUSD at once, for collateral the real ones cannot
//! produce: skimmed transfers, a worthless basket, astronomically large values.

use soroban_sdk::{
    contract, contractimpl, contracttype, testutils::Address as _, Address, Env, MuxedAddress,
};
use stellar_tokens::fungible::Base;
use xbasket_token::XBasketToken;

use super::common::new_env;
use crate::{math, TrancheVault, TrancheVaultClient, ValuationStatus};

#[contracttype]
enum Key {
    Price,
    Skim,
}

#[contract]
pub struct ScriptedWeusd;

#[contractimpl]
impl ScriptedWeusd {
    /// Prices `raw` weUSD units at `usd` stroops.
    pub fn set_price(env: Env, usd: i128, raw: i128) {
        env.storage().instance().set(&Key::Price, &(usd, raw));
    }

    /// Makes every transfer deliver `amount` less than asked.
    pub fn set_skim(env: Env, amount: i128) {
        env.storage().instance().set(&Key::Skim, &amount);
    }

    pub fn faucet(env: Env, to: Address, amount: i128) {
        Base::mint(&env, &to, amount);
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        Base::balance(&env, &id)
    }

    pub fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        let skim: i128 = env.storage().instance().get(&Key::Skim).unwrap_or(0);
        Base::update(&env, Some(&from), None, amount);
        Base::update(&env, None, Some(&to.address()), amount - skim);
    }

    pub fn convert_to_assets(env: Env, shares: i128) -> i128 {
        let (usd, raw): (i128, i128) = env.storage().instance().get(&Key::Price).unwrap();
        math::mul_div_floor(&env, shares, usd, raw).unwrap()
    }

    pub fn asset(env: Env) -> Address {
        env.current_contract_address()
    }

    pub fn valuation_status(_env: Env) -> ValuationStatus {
        ValuationStatus::Live
    }

    pub fn snapshot_min_obs_ts(env: Env) -> u64 {
        env.ledger().timestamp()
    }
}

/// Both tranches over scripted collateral priced at `usd` stroops per `raw`.
pub struct ScriptedWorld {
    pub env: Env,
    pub admin: Address,
    pub weusd: ScriptedWeusdClient<'static>,
    pub vault: TrancheVaultClient<'static>,
}

impl ScriptedWorld {
    pub fn new(usd: i128, raw: i128) -> Self {
        let env = new_env();
        let admin = Address::generate(&env);
        let weusd = env.register(ScriptedWeusd, ());
        let vault = Address::generate(&env);
        let xbasket = env.register(XBasketToken, (&vault,));
        env.register_at(&vault, TrancheVault, (&admin, &weusd, &xbasket));
        let world = Self {
            weusd: ScriptedWeusdClient::new(&env, &weusd),
            vault: TrancheVaultClient::new(&env, &vault),
            env,
            admin,
        };
        world.weusd.set_price(&usd, &raw);
        world
    }

    pub fn funded_user(&self, weusd: i128) -> Address {
        let user = Address::generate(&self.env);
        self.weusd.faucet(&user, &weusd);
        user
    }
}

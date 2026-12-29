//! A stand-in for weUSD and eUSD at once, for collateral the real ones cannot
//! produce on demand: skimmed transfers, a worthless basket, astronomically large
//! values, a price that moves by a fraction of a stroop.

use soroban_sdk::{
    contract, contractimpl, contracttype, testutils::Address as _, Address, Env, MuxedAddress,
};
use stellar_tokens::fungible::Base;
use xbasket_token::{XBasketToken, XBasketTokenClient};

use super::common::{junior_value, new_env, DOLLAR, USD};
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
    pub xbasket: XBasketTokenClient<'static>,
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
            xbasket: XBasketTokenClient::new(&env, &xbasket),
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

    pub fn junior_value(&self, user: &Address) -> i128 {
        junior_value(&self.vault, &self.xbasket, user)
    }

    /// USD value of a weUSD balance.
    pub fn value_of(&self, user: &Address) -> i128 {
        self.weusd.convert_to_assets(&self.weusd.balance(user))
    }

    /// Prices one weUSD at $1 plus `tenths` of a stroop. Its rate drops the fraction,
    /// which the value of a whole pool does not.
    pub fn set_tenths_above_a_dollar(&self, tenths: i128) {
        self.weusd.set_price(&(10 * USD + tenths), &(10 * DOLLAR));
    }
}

/// $1m of sUSD, $600k of it Alice's, and $150k of xBASKET, $50k of it Bob's: 115%
/// to the stroop.
///
/// weUSD is worth $1 and nine tenths of a stroop, so sUSD's mark is $1. The next
/// tenth takes the rate up a whole step. sUSD is then owed 65% of a stroop per weUSD
/// behind it, while the collateral gained a tenth of one: room for 100,000 of the
/// 650,000 stroops owed.
pub struct AtTheLimit {
    pub world: ScriptedWorld,
    pub alice: Address,
    pub bob: Address,
}

impl AtTheLimit {
    pub fn new() -> Self {
        let world = ScriptedWorld::new(1, 1);
        world.set_tenths_above_a_dollar(9);
        let thousand = 1_000 * DOLLAR;
        world.weusd.faucet(&world.admin, &(500 * thousand));
        world.vault.initialize(&(400 * thousand), &(100 * thousand));
        let bob = world.funded_user(50 * thousand);
        world.vault.mint_junior(&bob, &(50 * thousand), &0);
        let alice = world.funded_user(600 * thousand);
        world.vault.mint_senior(&alice, &(600 * thousand), &0);
        let state = world.vault.tranche_state();
        assert_eq!(state.senior_nav_usd, 10_000_000_900_000);
        assert_eq!(state.total_nav_usd * 100, state.senior_nav_usd * 115);
        assert_eq!(state.hwm_rate, 10_000_000);
        Self { world, alice, bob }
    }

    /// The same after the rate goes up one step, which there is no room to pay yet.
    pub fn owing_a_step() -> Self {
        let pool = Self::new();
        pool.world.set_tenths_above_a_dollar(10);
        let state = pool.world.vault.tranche_state();
        assert_eq!(state.current_weusd_rate, state.hwm_rate + 1);
        pool
    }
}

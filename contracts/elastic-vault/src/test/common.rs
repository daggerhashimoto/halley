//! A five-asset world: the plan's $100 seed basket, a scriptable oracle, and
//! the weUSD wrapper.

use mock_rwa_faucet::mock_token::{MockToken, MockTokenClient};
use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{Address as _, EnvTestConfig, Ledger as _},
    Address, Env, String, Symbol, Vec,
};
use std::vec::Vec as StdVec;
use weusd_wrapper::{WeUsd, WeUsdClient};

use crate::{
    AssetConfig, ElasticVault, ElasticVaultClient, PriceData, Sep40Asset, SyncOutcome,
    ValuationStatus,
};

pub const NOW: u64 = 1_798_000_000;
pub const USD: i128 = 10_000_000;
/// $1 of shares at launch.
pub const DOLLAR_OF_SHARES: i128 = 10_000_000_000_000;

pub const USDC: usize = 0;
pub const EURC: usize = 1;
pub const CETES: usize = 2;
pub const AAPL: usize = 3;
pub const NVDA: usize = 4;

const FX_STALENESS: u64 = 3_600;
const EQUITY_STALENESS: u64 = 900;
const ORACLE_DECIMALS: u32 = 14;

#[derive(Clone)]
pub struct AssetSpec {
    pub symbol: &'static str,
    pub decimals: u32,
    /// 7-decimal USD.
    pub price: i128,
    pub seed: i128,
    pub use_median: bool,
    pub max_staleness_secs: u64,
    pub max_deviation_bps: u32,
}

/// $25 USDC, $20 EURC, $15 CETES, $20 AAPL, $20 NVDA. All 7 decimals.
pub fn demo_basket() -> StdVec<AssetSpec> {
    let asset =
        |symbol, price, seed, use_median, max_staleness_secs, max_deviation_bps| AssetSpec {
            symbol,
            decimals: 7,
            price,
            seed,
            use_median,
            max_staleness_secs,
            max_deviation_bps,
        };
    std::vec![
        asset("USDC", USD, 25 * USD, true, FX_STALENESS, 200),
        asset("EURC", 12_500_000, 16 * USD, true, FX_STALENESS, 300),
        asset("CETES", 600_000, 250 * USD, true, FX_STALENESS, 300),
        asset("AAPL", 200 * USD, 1_000_000, false, EQUITY_STALENESS, 1_000),
        asset("NVDA", 160 * USD, 1_250_000, false, EQUITY_STALENESS, 1_000),
    ]
}

/// A SEP-40 feed whose samples each test writes directly.
#[contract]
pub struct TestOracle;

#[contracttype]
enum OracleKey {
    Samples(Sep40Asset),
    Offline(Sep40Asset),
}

#[contractimpl]
impl TestOracle {
    pub fn decimals(_env: Env) -> u32 {
        ORACLE_DECIMALS
    }

    pub fn set_samples(env: Env, asset: Sep40Asset, samples: Vec<PriceData>) {
        env.storage()
            .persistent()
            .set(&OracleKey::Samples(asset), &samples);
    }

    pub fn set_offline(env: Env, asset: Sep40Asset, offline: bool) {
        env.storage()
            .persistent()
            .set(&OracleKey::Offline(asset), &offline);
    }

    pub fn lastprice(env: Env, asset: Sep40Asset) -> Option<PriceData> {
        Self::prices(env, asset, 1)?.first()
    }

    /// Returns every sample, so tests can exceed `records` as Reflector does.
    pub fn prices(env: Env, asset: Sep40Asset, _records: u32) -> Option<Vec<PriceData>> {
        let storage = env.storage().persistent();
        if storage
            .get(&OracleKey::Offline(asset.clone()))
            .unwrap_or(false)
        {
            panic!("feed is offline");
        }
        storage.get(&OracleKey::Samples(asset))
    }
}

pub fn new_env() -> Env {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.ledger().set_timestamp(NOW);
    env.ledger().set_sequence_number(1_000);
    env.mock_all_auths();
    env
}

pub fn feed_id(env: &Env, symbol: &str) -> Sep40Asset {
    Sep40Asset::Other(Symbol::new(env, symbol))
}

pub struct World {
    pub env: Env,
    pub admin: Address,
    pub specs: StdVec<AssetSpec>,
    pub tokens: StdVec<MockTokenClient<'static>>,
    pub oracle: TestOracleClient<'static>,
    pub vault: ElasticVaultClient<'static>,
    pub weusd: WeUsdClient<'static>,
}

impl World {
    /// The demo basket, seeded with $100.
    pub fn new() -> Self {
        Self::with_basket(demo_basket())
    }

    pub fn with_basket(specs: StdVec<AssetSpec>) -> Self {
        let world = Self::uninitialized(specs);
        world.initialize();
        world
    }

    pub fn uninitialized(specs: StdVec<AssetSpec>) -> Self {
        let env = new_env();
        let admin = Address::generate(&env);
        let tokens = specs
            .iter()
            .map(|spec| {
                let name = String::from_str(&env, spec.symbol);
                let args = (&admin, spec.decimals, &name, &name);
                let token = MockTokenClient::new(&env, &env.register(MockToken, args));
                token.faucet_mint(&admin, &spec.seed);
                token
            })
            .collect();
        let oracle = TestOracleClient::new(&env, &env.register(TestOracle, ()));
        let vault = ElasticVaultClient::new(&env, &env.register(ElasticVault, (&admin,)));
        let weusd = WeUsdClient::new(&env, &env.register(WeUsd, (&vault.address,)));
        let world = Self {
            env,
            admin,
            specs,
            tokens,
            oracle,
            vault,
            weusd,
        };
        for index in 0..world.specs.len() {
            world.set_price(index, world.specs[index].price);
        }
        world
    }

    pub fn initialize(&self) -> i128 {
        self.vault.initialize(&self.configs(), &self.seeds())
    }

    pub fn config(&self, index: usize) -> AssetConfig {
        let spec = &self.specs[index];
        AssetConfig {
            token: self.tokens[index].address.clone(),
            token_decimals: spec.decimals,
            oracle: self.oracle.address.clone(),
            oracle_asset: feed_id(&self.env, spec.symbol),
            oracle_decimals: ORACLE_DECIMALS,
            use_median: spec.use_median,
            max_staleness_secs: spec.max_staleness_secs,
            max_deviation_bps: spec.max_deviation_bps,
            min_price_usd: 1,
            max_price_usd: spec.price * 100,
        }
    }

    pub fn configs(&self) -> Vec<AssetConfig> {
        Vec::from_iter(
            &self.env,
            (0..self.specs.len()).map(|index| self.config(index)),
        )
    }

    pub fn seeds(&self) -> Vec<i128> {
        self.amounts(|spec| spec.seed)
    }

    pub fn amounts(&self, of: impl Fn(&AssetSpec) -> i128) -> Vec<i128> {
        Vec::from_iter(&self.env, self.specs.iter().map(of))
    }

    pub fn no_max(&self) -> Vec<i128> {
        self.amounts(|_| i128::MAX)
    }

    pub fn no_min(&self) -> Vec<i128> {
        self.amounts(|_| 0)
    }

    // ---- Users ----

    pub fn user(&self) -> Address {
        Address::generate(&self.env)
    }

    /// A new user holding `packs` times the seed basket.
    pub fn funded_user(&self, packs: i128) -> Address {
        let user = self.user();
        for (token, spec) in self.tokens.iter().zip(&self.specs) {
            token.faucet_mint(&user, &(spec.seed * packs));
        }
        user
    }

    /// A new user who minted `shares` and has spare collateral.
    pub fn holder(&self, shares: i128) -> Address {
        let user = self.funded_user(1_000);
        self.vault.mint_shares(&user, &shares, &self.no_max());
        user
    }

    pub fn holdings(&self, user: &Address) -> StdVec<i128> {
        self.tokens
            .iter()
            .map(|token| token.balance(user))
            .collect()
    }

    // ---- Time and prices ----

    pub fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    pub fn advance(&self, secs: u64) {
        self.env.ledger().with_mut(|ledger| {
            ledger.timestamp += secs;
            ledger.sequence_number += (secs / 5) as u32;
        });
    }

    /// Publishes one fresh sample at a 7-decimal USD `price`.
    pub fn set_price(&self, index: usize, price: i128) {
        self.set_samples(index, &[(price, self.now())]);
    }

    /// Publishes `(7-decimal USD price, timestamp)` samples, newest first.
    pub fn set_samples(&self, index: usize, samples: &[(i128, u64)]) {
        let scale = 10i128.pow(ORACLE_DECIMALS - 7);
        let samples = samples.iter().map(|&(price, timestamp)| PriceData {
            price: price * scale,
            timestamp,
        });
        self.oracle.set_samples(
            &feed_id(&self.env, self.specs[index].symbol),
            &Vec::from_iter(&self.env, samples),
        );
    }

    /// Re-observes every accepted price now, so no feed is stale.
    pub fn refresh_feeds(&self) {
        let prices = self.vault.snapshot_info().accepted.prices;
        for (index, price) in prices.iter().enumerate() {
            self.set_price(index, price);
        }
    }

    pub fn scale_price(&self, index: usize, numerator: i128, denominator: i128) {
        let price = self.accepted_price(index);
        self.set_price(index, price * numerator / denominator);
    }

    pub fn accepted_price(&self, index: usize) -> i128 {
        let prices = self.vault.snapshot_info().accepted.prices;
        prices.get_unchecked(index as u32)
    }

    /// Moves one price by `numerator / denominator` with every feed fresh.
    pub fn sync_with(&self, index: usize, numerator: i128, denominator: i128) -> SyncOutcome {
        self.refresh_feeds();
        self.scale_price(index, numerator, denominator);
        self.vault.sync_rebase()
    }

    /// Has one asset's issuer credit the vault until it holds `balance`.
    pub fn flood(&self, index: usize, balance: i128) {
        let token = &self.tokens[index];
        let held = token.balance(&self.vault.address);
        token.faucet_mint(&self.vault.address, &(balance - held));
    }

    // ---- Assertions ----

    pub fn assert_live(&self, nav: i128) {
        assert_eq!(self.vault.valuation_status(), ValuationStatus::Live);
        assert_eq!(self.vault.total_supply(), nav);
        assert_eq!(self.vault.pending_snapshot(), None);
    }

    /// NAV equals the sum of live pool values, and claims are fully backed.
    pub fn assert_consistent(&self) {
        let mut nav = 0;
        for (state, token) in self.vault.basket_state().iter().zip(&self.tokens) {
            nav += state.value_usd;
            assert_eq!(
                state.pool_balance + state.reserved_claims,
                token.balance(&self.vault.address)
            );
        }
        assert_eq!(self.vault.total_supply(), nav);
    }
}

/// Loads an optimized contract from `target/contracts`, as built by the Makefile.
pub fn wasm(name: &str) -> StdVec<u8> {
    let path = std::format!(
        "{}/../../target/contracts/{name}.wasm",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read(&path)
        .unwrap_or_else(|error| panic!("{path}: {error}. Run `make build-wasm` first."))
}

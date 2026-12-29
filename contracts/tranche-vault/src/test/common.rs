//! A $100 eUSD vault with 40% equities, its weUSD wrapper, and both tranches.

use elastic_vault::{
    AssetConfig, ElasticVault, ElasticVaultClient, Sep40Asset, SyncOutcome, CONFIRM_DELAY_SECS,
};
use mock_rwa_faucet::{
    mock_token::{MockToken, MockTokenClient},
    stress_oracle::{Asset, Feed, Quote, ShockGroup, Source, StressOracle, StressOracleClient},
};
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger as _},
    Address, Env, String, Symbol, Vec,
};
use std::vec::Vec as StdVec;
use weusd_wrapper::{WeUsd, WeUsdClient};
use xbasket_token::{XBasketToken, XBasketTokenClient};

use crate::{TrancheVault, TrancheVaultClient, WEUSD_UNIT};

pub const NOW: u64 = 1_798_000_000;
pub const USD: i128 = 10_000_000;
/// One dollar of weUSD at launch.
pub const DOLLAR: i128 = WEUSD_UNIT;

/// Oracle prices have 14 decimals, USD figures 7.
const ORACLE_SCALE: i128 = 10_000_000;
const TOKEN_DECIMALS: u32 = 7;

pub struct AssetSpec {
    pub symbol: &'static str,
    pub group: ShockGroup,
    /// 7-decimal USD.
    pub price: i128,
    pub seed: i128,
}

/// $25 USDC, $20 EURC, $15 CETES, $20 AAPL, $20 NVDA.
pub fn demo_basket() -> StdVec<AssetSpec> {
    let asset = |symbol, group, price, seed| AssetSpec {
        symbol,
        group,
        price,
        seed,
    };
    std::vec![
        asset("USDC", ShockGroup::None, USD, 25 * USD),
        asset("EURC", ShockGroup::None, 12_500_000, 16 * USD),
        asset("CETES", ShockGroup::Bond, 600_000, 250 * USD),
        asset("AAPL", ShockGroup::Equity, 200 * USD, 1_000_000),
        asset("NVDA", ShockGroup::Equity, 160 * USD, 1_250_000),
    ]
}

/// Which contracts run as compiled WASM; the rest run natively, from source.
#[derive(Copy, Clone, Eq, PartialEq)]
pub enum Wasm {
    /// Fast enough for thousands of random operations.
    None,
    /// The default: the collateral behaves exactly as compiled.
    Collateral,
    All,
}

pub struct World {
    pub env: Env,
    pub admin: Address,
    pub tokens: StdVec<MockTokenClient<'static>>,
    pub oracle: StressOracleClient<'static>,
    pub eusd: ElasticVaultClient<'static>,
    pub weusd: WeUsdClient<'static>,
    pub xbasket: XBasketTokenClient<'static>,
    pub vault: TrancheVaultClient<'static>,
}

impl World {
    /// $100 senior and $50 junior, all of it locked seed.
    pub fn new() -> Self {
        Self::seeded(100 * DOLLAR, 50 * DOLLAR)
    }

    pub fn seeded(senior_weusd: i128, junior_weusd: i128) -> Self {
        let world = Self::unseeded();
        world.seed(senior_weusd, junior_weusd);
        world
    }

    pub fn unseeded() -> Self {
        Self::build(demo_basket(), Wasm::Collateral)
    }

    pub fn build(basket: StdVec<AssetSpec>, compiled: Wasm) -> Self {
        let env = new_env();
        if compiled == Wasm::All {
            // The budget test reports every row before enforcing limits itself.
            env.cost_estimate().disable_resource_limits();
        }
        let admin = Address::generate(&env);
        let feeds = basket.iter().map(|spec| Feed {
            asset: Asset::Other(Symbol::new(&env, spec.symbol)),
            group: spec.group,
            base_price: spec.price * ORACLE_SCALE,
            source: Source::Simulated,
            quote: Quote::Usd,
        });
        let feeds = Vec::from_iter(&env, feeds);
        let oracle = env.register(StressOracle, (&admin, feeds));

        let mut tokens = StdVec::new();
        let mut configs = Vec::new(&env);
        let mut seeds = Vec::new(&env);
        for spec in &basket {
            let name = String::from_str(&env, spec.symbol);
            let token = env.register(MockToken, (&admin, TOKEN_DECIMALS, &name, &name));
            let token = MockTokenClient::new(&env, &token);
            token.faucet_mint(&admin, &spec.seed);
            configs.push_back(AssetConfig {
                token: token.address.clone(),
                token_decimals: TOKEN_DECIMALS,
                oracle: oracle.clone(),
                oracle_asset: feed_id(&env, spec.symbol),
                oracle_decimals: 14,
                use_median: false,
                max_staleness_secs: 900,
                max_deviation_bps: 1_000,
                min_price_usd: 1,
                max_price_usd: spec.price * 1_000,
            });
            seeds.push_back(spec.seed);
            tokens.push(token);
        }
        let eusd = match compiled {
            Wasm::None => env.register(ElasticVault, (&admin,)),
            _ => env.register(wasm("elastic_vault").as_slice(), (&admin,)),
        };
        let eusd = ElasticVaultClient::new(&env, &eusd);
        eusd.initialize(&configs, &seeds);
        let args = (&eusd.address,);
        let weusd = match compiled {
            Wasm::None => env.register(WeUsd, args),
            _ => env.register(wasm("weusd_wrapper").as_slice(), args),
        };

        // xBASKET and the vault pin each other, so one address is chosen first.
        let vault = Address::generate(&env);
        let xbasket = match compiled {
            Wasm::All => env.register(wasm("xbasket_token").as_slice(), (&vault,)),
            _ => env.register(XBasketToken, (&vault,)),
        };
        let args = (&admin, &weusd, &xbasket);
        match compiled {
            Wasm::All => env.register_at(&vault, wasm("tranche_vault").as_slice(), args),
            _ => env.register_at(&vault, TrancheVault, args),
        };

        Self {
            oracle: StressOracleClient::new(&env, &oracle),
            weusd: WeUsdClient::new(&env, &weusd),
            xbasket: XBasketTokenClient::new(&env, &xbasket),
            vault: TrancheVaultClient::new(&env, &vault),
            env,
            admin,
            tokens,
            eusd,
        }
    }

    pub fn seed(&self, senior_weusd: i128, junior_weusd: i128) {
        self.fund(&self.admin, senior_weusd + junior_weusd);
        self.vault.initialize(&senior_weusd, &junior_weusd);
    }

    // ---- Users ----

    pub fn user(&self) -> Address {
        Address::generate(&self.env)
    }

    /// Mints and wraps `weusd` for `user`, from faucet collateral.
    pub fn fund(&self, user: &Address, weusd: i128) {
        let amounts = self.eusd.preview_mint_shares(&weusd);
        for (token, amount) in self.tokens.iter().zip(amounts.iter()) {
            token.faucet_mint(user, &amount);
        }
        self.eusd.mint_shares(user, &weusd, &amounts);
        self.weusd.wrap_shares(user, &weusd);
    }

    pub fn funded_user(&self, weusd: i128) -> Address {
        let user = self.user();
        self.fund(&user, weusd);
        user
    }

    /// A new user who put `weusd` into sUSD and holds nothing else.
    pub fn senior_holder(&self, weusd: i128) -> Address {
        let user = self.funded_user(weusd);
        self.vault.mint_senior(&user, &weusd, &1);
        user
    }

    /// A new user who put `weusd` into xBASKET and holds nothing else.
    pub fn junior_holder(&self, weusd: i128) -> Address {
        let user = self.funded_user(weusd);
        self.vault.mint_junior(&user, &weusd, &1);
        user
    }

    pub fn junior_value(&self, user: &Address) -> i128 {
        junior_value(&self.vault, &self.xbasket, user)
    }

    pub fn weusd_value(&self, user: &Address) -> i128 {
        self.weusd.convert_to_assets(&self.weusd.balance(user))
    }

    // ---- Time and prices ----

    pub fn advance(&self, secs: u64) {
        self.env.ledger().with_mut(|ledger| {
            ledger.timestamp += secs;
            ledger.sequence_number += (secs / 5) as u32;
        });
    }

    /// Moves equity quotes by `bps` without telling eUSD.
    pub fn shock_equities(&self, bps: i32) {
        let size = bps.unsigned_abs();
        if bps < 0 {
            self.oracle.equity_crash(&self.admin, &size);
        } else {
            self.oracle.equity_rally(&self.admin, &size);
        }
    }

    /// Syncs eUSD to the current quotes, waiting out its breaker if it trips.
    pub fn settle(&self) {
        self.advance(60);
        if self.eusd.sync_rebase() == SyncOutcome::Tripped {
            self.advance(CONFIRM_DELAY_SECS);
            assert_eq!(self.eusd.sync_rebase(), SyncOutcome::Applied);
        }
    }

    pub fn move_equities(&self, bps: i32) {
        self.shock_equities(bps);
        self.settle();
    }

    /// Points one feed at a symbol the oracle does not quote, so eUSD carries
    /// its last price forward and becomes `Partial`. Returns the old settings.
    pub fn lose_a_feed(&self) -> AssetConfig {
        let config = self.eusd.asset_configs().get_unchecked(0);
        self.eusd.update_asset_oracle(&AssetConfig {
            oracle_asset: feed_id(&self.env, "GONE"),
            ..config.clone()
        });
        assert_eq!(self.eusd.sync_rebase(), SyncOutcome::Partial);
        config
    }
}

/// USD value of an xBASKET balance.
pub fn junior_value(
    vault: &TrancheVaultClient,
    xbasket: &XBasketTokenClient,
    user: &Address,
) -> i128 {
    let state = vault.tranche_state();
    state.junior_nav_usd * xbasket.balance(user) / state.total_junior_shares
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

fn feed_id(env: &Env, symbol: &str) -> Sep40Asset {
    Sep40Asset::Other(Symbol::new(env, symbol))
}

/// How a contract error surfaces from a method that panics instead of
/// returning a `Result`.
pub fn panicked(
    error: impl Into<soroban_sdk::Error>,
) -> Result<soroban_sdk::Error, soroban_sdk::InvokeError> {
    Ok(error.into())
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

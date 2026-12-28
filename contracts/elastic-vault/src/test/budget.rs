//! Resource use of the compiled WASM with a full 8-asset basket.
//!
//! Worst case by construction: every token and every oracle is its own WASM
//! contract instance (real SACs are native and far cheaper). Figures come from
//! the soroban-sdk 28 host and cover the contract invocation only, not
//! transaction-level signature checks. Print them with `make bench-budget`.

use mock_rwa_faucet::{
    mock_token::MockTokenClient,
    stress_oracle::{Asset, Feed, Quote, ShockGroup, Source, StressOracleClient, DECIMALS},
};
use soroban_sdk::{testutils::Address as _, vec, Address, Env, String, Symbol, Vec};
use std::vec::Vec as StdVec;
use weusd_wrapper::WeUsdClient;

use super::common::{new_env, wasm, DOLLAR_OF_SHARES, USD};
use crate::{
    AssetConfig, ElasticVaultClient, Sep40Asset, SyncOutcome, ValuationStatus, MAX_BASKET_ASSETS,
};

/// Per-transaction limits on Testnet and Mainnet (`stellar network settings`).
mod limits {
    pub const INSTRUCTIONS: i64 = 400_000_000;
    pub const MEMORY_BYTES: i64 = 40 * 1024 * 1024;
    pub const FOOTPRINT_ENTRIES: u32 = 400;
    pub const WRITE_ENTRIES: u32 = 200;
    pub const WRITE_BYTES: u32 = 132_096;
    pub const EVENT_BYTES: u32 = 16_384;
}

const ASSETS: u32 = MAX_BASKET_ASSETS;

/// Metered resources of one contract invocation.
struct Usage {
    instructions: i64,
    memory_bytes: i64,
    /// Entries read from memory or disk, plus those written.
    footprint: u32,
    write_entries: u32,
    write_bytes: u32,
    event_bytes: u32,
}

impl Usage {
    fn of_last_call(env: &Env) -> Self {
        let used = env.cost_estimate().resources();
        Self {
            instructions: used.instructions,
            memory_bytes: used.mem_bytes,
            // Host read counters already include written entries; report distinct entries.
            footprint: used.memory_read_entries + used.disk_read_entries,
            write_entries: used.write_entries,
            write_bytes: used.write_bytes,
            event_bytes: used.contract_events_size_bytes,
        }
    }
}

struct WasmWorld {
    env: Env,
    admin: Address,
    vault: ElasticVaultClient<'static>,
    weusd: WeUsdClient<'static>,
    tokens: StdVec<MockTokenClient<'static>>,
    oracles: StdVec<StressOracleClient<'static>>,
    rows: StdVec<(&'static str, Usage)>,
}

impl WasmWorld {
    fn new() -> Self {
        let env = new_env();
        // Report every row first; `assert_within_limits` enforces afterwards.
        env.cost_estimate().disable_resource_limits();
        let admin = Address::generate(&env);
        let token_wasm = wasm("mock_token");
        let oracle_wasm = wasm("stress_oracle");
        let mut tokens = StdVec::new();
        let mut oracles = StdVec::new();
        let mut configs = Vec::new(&env);
        for index in 0..ASSETS {
            let name = String::from_str(&env, "Budget Asset");
            let token = env.register(token_wasm.as_slice(), (&admin, 7u32, &name, &name));
            let token = MockTokenClient::new(&env, &token);
            token.faucet_mint(&admin, &(1_000_000 * USD));

            let symbol = Symbol::new(&env, "ASSET");
            let feed = Feed {
                asset: Asset::Other(symbol.clone()),
                group: ShockGroup::Equity,
                base_price: (50 + i128::from(index)) * 10i128.pow(DECIMALS),
                source: Source::Simulated,
                quote: Quote::Usd,
            };
            let oracle = env.register(oracle_wasm.as_slice(), (&admin, vec![&env, feed]));
            configs.push_back(AssetConfig {
                token: token.address.clone(),
                token_decimals: 7,
                oracle: oracle.clone(),
                oracle_asset: Sep40Asset::Other(symbol),
                oracle_decimals: DECIMALS,
                use_median: true,
                max_staleness_secs: 3_600,
                max_deviation_bps: 1_000,
                min_price_usd: 1,
                max_price_usd: 1_000_000 * USD,
            });
            tokens.push(token);
            oracles.push(StressOracleClient::new(&env, &oracle));
        }

        let vault = env.register(wasm("elastic_vault").as_slice(), (&admin,));
        let vault = ElasticVaultClient::new(&env, &vault);
        let weusd = env.register(wasm("weusd_wrapper").as_slice(), (&vault.address,));
        let weusd = WeUsdClient::new(&env, &weusd);
        let mut world = Self {
            env,
            admin,
            vault,
            weusd,
            tokens,
            oracles,
            rows: StdVec::new(),
        };
        let seeds = world.each_asset(33_333_333);
        world.measure("initialize", |world| {
            world.vault.initialize(&configs, &seeds)
        });
        world
    }

    fn each_asset(&self, amount: i128) -> Vec<i128> {
        Vec::from_iter(&self.env, (0..ASSETS).map(|_| amount))
    }

    fn funded_user(&self) -> Address {
        let user = Address::generate(&self.env);
        for token in &self.tokens {
            token.faucet_mint(&user, &(1_000 * USD));
        }
        user
    }

    /// `call` must end with the measured invocation: metering resets on each.
    fn measure<T>(&mut self, name: &'static str, call: impl FnOnce(&Self) -> T) -> T {
        let result = call(self);
        self.rows.push((name, Usage::of_last_call(&self.env)));
        result
    }

    fn print(&self) {
        println!(
            "\n{:<38} {:>13} {:>12} {:>9} {:>7} {:>12} {:>12}",
            "8-asset compiled WASM",
            "cpu insns",
            "mem bytes",
            "footprint",
            "writes",
            "write bytes",
            "event bytes"
        );
        for (name, used) in &self.rows {
            println!(
                "{name:<38} {:>13} {:>12} {:>9} {:>7} {:>12} {:>12}",
                used.instructions,
                used.memory_bytes,
                used.footprint,
                used.write_entries,
                used.write_bytes,
                used.event_bytes
            );
        }
        println!(
            "{:<38} {:>13} {:>12} {:>9} {:>7} {:>12} {:>12}\n",
            "per-transaction limit",
            limits::INSTRUCTIONS,
            limits::MEMORY_BYTES,
            limits::FOOTPRINT_ENTRIES,
            limits::WRITE_ENTRIES,
            limits::WRITE_BYTES,
            limits::EVENT_BYTES
        );
    }

    fn assert_within_limits(&self) {
        for (name, used) in &self.rows {
            assert!(used.instructions < limits::INSTRUCTIONS, "{name}: cpu");
            assert!(used.memory_bytes < limits::MEMORY_BYTES, "{name}: memory");
            assert!(
                used.footprint < limits::FOOTPRINT_ENTRIES,
                "{name}: footprint"
            );
            assert!(used.write_entries < limits::WRITE_ENTRIES, "{name}: writes");
            assert!(
                used.write_bytes < limits::WRITE_BYTES,
                "{name}: write bytes"
            );
            assert!(used.event_bytes < limits::EVENT_BYTES, "{name}: events");
        }
    }
}

#[test]
fn eight_asset_operations_fit_in_one_transaction() {
    let mut world = WasmWorld::new();
    let user = world.funded_user();
    let no_max = world.each_asset(i128::MAX);
    let no_min = world.each_asset(0);
    let shares = 50 * DOLLAR_OF_SHARES + 7;

    world.measure("mint_shares, new holder", |world| {
        world.vault.mint_shares(&user, &shares, &no_max)
    });
    world.measure("mint_shares, existing holder", |world| {
        world.vault.mint_shares(&user, &shares, &no_max)
    });
    world.measure("eUSD transfer", |world| {
        world.vault.transfer(&user, &world.admin, &USD)
    });

    let recipient = Address::generate(&world.env);
    world.measure("redeem_shares, 8 delivered", |world| {
        world
            .vault
            .redeem_shares(&user, &DOLLAR_OF_SHARES, &recipient, &no_min)
    });
    for token in &world.tokens {
        token.set_fail_transfers(&true);
    }
    let owed = world.measure("redeem_shares, 8 claim fallbacks", |world| {
        world
            .vault
            .redeem_shares(&user, &DOLLAR_OF_SHARES, &recipient, &no_min)
    });
    for (token, owed) in world.tokens.iter().zip(owed.iter()) {
        assert!(owed > 0);
        assert_eq!(world.vault.claim_of(&recipient, &token.address), owed);
        token.set_fail_transfers(&false);
    }
    let claimed = world.tokens[0].address.clone();
    world.measure("claim", |world| {
        world.vault.claim(&recipient, &claimed, &recipient)
    });

    for oracle in &world.oracles {
        oracle.equity_rally(&world.admin, &500);
    }
    let outcome = world.measure("sync_rebase, 8 oracles applied", |world| {
        world.vault.sync_rebase()
    });
    assert_eq!(outcome, SyncOutcome::Applied);
    for oracle in &world.oracles {
        oracle.equity_crash(&world.admin, &2_500);
    }
    let outcome = world.measure("sync_rebase, 8 oracles tripped", |world| {
        world.vault.sync_rebase()
    });
    assert_eq!(outcome, SyncOutcome::Tripped);
    assert_eq!(
        world.vault.valuation_status(),
        ValuationStatus::CircuitBreakerTripped
    );
    let pending_nav = world.vault.pending_snapshot().unwrap().new_nav;
    world.measure("confirm_pending_snapshot", |world| {
        world.vault.confirm_pending_snapshot(&pending_nav)
    });

    world.measure("wrap_shares", |world| {
        world.weusd.wrap_shares(&user, &DOLLAR_OF_SHARES)
    });
    world.measure("wrap_amount", |world| world.weusd.wrap_amount(&user, &USD));
    world.measure("unwrap", |world| {
        world.weusd.unwrap(&user, &DOLLAR_OF_SHARES)
    });

    world.print();
    world.assert_within_limits();
}

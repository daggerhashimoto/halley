//! Resource use of the compiled V2 WASM over a compiled 8-asset V1.
//!
//! V2 reads eUSD's stored valuation and never touches the basket, so the basket
//! only matters through the size of eUSD's instance entry; eight assets is its
//! maximum. Figures come from the soroban-sdk 28 host and cover the contract
//! invocation only, not transaction-level signature checks. Print them with
//! `make bench-budget`.

use mock_rwa_faucet::stress_oracle::ShockGroup;
use soroban_sdk::Env;
use std::vec::Vec as StdVec;

use super::common::*;
use crate::EpochOutcome;

/// Per-transaction limits on Testnet and Mainnet (`stellar network settings`).
mod limits {
    pub const INSTRUCTIONS: i64 = 400_000_000;
    pub const MEMORY_BYTES: i64 = 40 * 1024 * 1024;
    pub const FOOTPRINT_ENTRIES: u32 = 400;
    pub const WRITE_ENTRIES: u32 = 200;
    pub const WRITE_BYTES: u32 = 132_096;
    pub const EVENT_BYTES: u32 = 16_384;
}

/// Metered resources of one contract invocation.
struct Usage {
    instructions: i64,
    memory_bytes: i64,
    /// Entries read from memory or disk, which include those written.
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
            footprint: used.memory_read_entries + used.disk_read_entries,
            write_entries: used.write_entries,
            write_bytes: used.write_bytes,
            event_bytes: used.contract_events_size_bytes,
        }
    }
}

struct Bench {
    world: World,
    rows: StdVec<(&'static str, Usage)>,
}

impl Bench {
    /// `call` must end with the measured invocation: metering resets on each.
    fn measure<T>(&mut self, name: &'static str, call: impl FnOnce(&World) -> T) -> T {
        let result = call(&self.world);
        self.rows.push((name, Usage::of_last_call(&self.world.env)));
        result
    }

    fn print(&self) {
        println!(
            "\n{:<38} {:>13} {:>12} {:>9} {:>7} {:>12} {:>12}",
            "V2 over 8-asset eUSD, compiled WASM",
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
fn every_operation_fits_in_one_transaction() {
    let mut basket = demo_basket();
    basket.extend(["BOND", "GOLD", "SILVER"].map(|symbol| AssetSpec {
        symbol,
        group: ShockGroup::None,
        price: 50 * USD,
        seed: 1_000_000,
    }));
    assert_eq!(basket.len(), elastic_vault::MAX_BASKET_ASSETS as usize);
    let world = World::build(basket, Wasm::V1AndV2);
    world.fund(&world.admin, 150 * DOLLAR);
    let alice = world.funded_user(100 * DOLLAR);
    let bob = world.funded_user(100 * DOLLAR);
    let mut bench = Bench {
        world,
        rows: StdVec::new(),
    };

    bench.measure("initialize", |world| {
        world.vault.initialize(&(100 * DOLLAR), &(50 * DOLLAR))
    });
    bench.measure("mint_senior, new holder", |world| {
        world.vault.mint_senior(&alice, &(10 * DOLLAR), &1)
    });
    bench.measure("mint_senior, existing holder", |world| {
        world.vault.mint_senior(&alice, &(10 * DOLLAR), &1)
    });
    bench.measure("mint_junior, new holder", |world| {
        world.vault.mint_junior(&bob, &(20 * DOLLAR), &1)
    });
    bench.measure("mint_junior, existing holder", |world| {
        world.vault.mint_junior(&bob, &(20 * DOLLAR), &1)
    });
    bench.measure("redeem_senior", |world| {
        world.vault.redeem_senior(&alice, &DOLLAR, &alice, &1)
    });
    bench.measure("redeem_senior_amount", |world| {
        world.vault.redeem_senior_amount(&alice, &USD, &alice, &1)
    });
    let newcomer = bench.world.user();
    bench.measure("redeem_junior, new recipient", |world| {
        world.vault.redeem_junior(&bob, &DOLLAR, &newcomer, &1)
    });
    bench.measure("sUSD transfer, new recipient", |world| {
        world.vault.transfer(&alice, &newcomer, &USD)
    });
    bench.measure("xBASKET transfer, new recipient", |world| {
        world.xbasket.transfer(&bob, &newcomer, &DOLLAR)
    });

    let carol = bench.world.funded_user(DOLLAR);
    bench.world.move_equities(500);
    bench.measure("mint_senior, paying a rebase first", |world| {
        world.vault.mint_senior(&carol, &DOLLAR, &1)
    });
    bench.world.move_equities(1_000);
    let outcome = bench.measure("sync_epoch, positive rebase", |world| {
        world.vault.sync_epoch()
    });
    assert_eq!(outcome, EpochOutcome::PositiveRebase);
    bench.world.move_equities(-500);
    let outcome = bench.measure("sync_epoch, buffered", |world| world.vault.sync_epoch());
    assert_eq!(outcome, EpochOutcome::Buffered);
    bench.measure("tranche_state (view)", |world| world.vault.tranche_state());
    // Thin the buffer to about 130%, so that a crash leaves sUSD short.
    let vault = &bench.world.vault;
    vault.redeem_junior(&bob, &(35 * DOLLAR), &bob, &1);
    vault.mint_senior(&alice, &(40 * DOLLAR), &1);
    bench.world.move_equities(-9_800);
    bench.measure("redeem_senior, insolvent", |world| {
        world.vault.redeem_senior(&alice, &DOLLAR, &alice, &1)
    });
    let outcome = bench.measure("sync_epoch, emergency haircut", |world| {
        world.vault.sync_epoch()
    });
    assert_eq!(outcome, EpochOutcome::EmergencyHaircut);
    bench.measure("redeem_senior_all", |world| {
        world.vault.redeem_senior_all(&alice, &alice, &1)
    });

    bench.print();
    bench.assert_within_limits();
}

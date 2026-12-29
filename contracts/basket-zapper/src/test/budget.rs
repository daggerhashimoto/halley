//! Compiled WASM resource budget for `BasketZapper` over the 3-token Mainnet
//! launch basket (`deJAAA` + `deJTRSY` Sushi V3 + `CETES` Aquarius) wired to
//! compiled `ElasticVault`, `WeUsd`, `XBasketToken`, and `TrancheVault`.
//!
//! Print the full table with `make bench-budget`.

use soroban_sdk::Env;
use std::vec::Vec as StdVec;

use super::common::*;
use crate::Target;

mod limits {
    pub const INSTRUCTIONS: i64 = 400_000_000;
    pub const MEMORY_BYTES: i64 = 40 * 1024 * 1024;
    pub const FOOTPRINT_ENTRIES: u32 = 400;
    pub const WRITE_ENTRIES: u32 = 200;
    pub const WRITE_BYTES: u32 = 132_096;
    pub const EVENT_BYTES: u32 = 16_384;
}

struct Usage {
    instructions: i64,
    memory_bytes: i64,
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
    fn measure<T>(&mut self, name: &'static str, call: impl FnOnce(&World) -> T) -> T {
        let result = call(&self.world);
        self.rows.push((name, Usage::of_last_call(&self.world.env)));
        result
    }

    fn print(&self) {
        println!(
            "\n{:<38} {:>13} {:>12} {:>9} {:>7} {:>12} {:>12}",
            "BasketZapper (3-asset WASM)",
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
fn every_zap_fits_in_one_transaction() {
    let mut bench = Bench {
        world: World::compiled(),
        rows: StdVec::new(),
    };
    let shares_out = 500 * SHARE;

    let q_susd = bench.measure("preview_zap_in (sUSD)", |w| {
        w.zapper.preview_zap_in(&Target::SUsd, &shares_out)
    });

    for (target, in_label, out_label) in [
        (
            Target::Eusd,
            "zap_in  (USDC -> eUSD)",
            "zap_out (eUSD -> USDC)",
        ),
        (
            Target::WeUsd,
            "zap_in  (USDC -> weUSD)",
            "zap_out (weUSD -> USDC)",
        ),
        (
            Target::SUsd,
            "zap_in  (USDC -> sUSD)",
            "zap_out (sUSD -> USDC)",
        ),
        (
            Target::XBasket,
            "zap_in  (USDC -> xBASKET)",
            "zap_out (xBASKET -> USDC)",
        ),
    ] {
        let q = bench.world.zapper.preview_zap_in(&target, &shares_out);
        let max_in = q.total_usdc_in + 5 * USDC_UNIT;
        let caps = bench.world.leg_caps(&q.usdc_per_leg, 100);
        let min_target = match target {
            Target::Eusd | Target::WeUsd => q.target_out,
            Target::SUsd | Target::XBasket => q.target_out * 9_999 / 10_000,
        };
        let user = bench.world.funded_usdc_user(max_in);

        let res = bench.measure(in_label, |w| {
            w.zapper.zap_in(
                &user,
                &target,
                &shares_out,
                &max_in,
                &caps,
                &min_target,
                &(NOW + 60),
            )
        });
        let q_out = bench.world.zapper.preview_zap_out(&target, &res.target_out);
        let floors = bench.world.leg_floors(&q_out.usdc_per_leg, 50);
        bench.measure(out_label, |w| {
            w.zapper.zap_out(
                &user,
                &target,
                &res.target_out,
                &q_out.total_usdc_out,
                &floors,
                &(NOW + 60),
            )
        });
    }

    bench.measure("preview_zap_out (sUSD)", |w| {
        w.zapper.preview_zap_out(&Target::SUsd, &q_susd.target_out)
    });

    bench.print();
    bench.assert_within_limits();
}

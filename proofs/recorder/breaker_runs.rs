//! Records `sync_rebase` under wild prices, stale feeds and time jumps as Lean data.
//! Writes the file named by LEAN_BREAKER_OUT; does nothing when it is unset.
use super::common::*;
use crate::SyncOutcome;
use std::{format, string::String, vec::Vec as V};

const ASSETS: usize = 5;

struct Rng(u64);
impl Rng {
    fn below(&mut self, n: u64) -> i128 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % n) as i128
    }
}

fn list<T: std::fmt::Display>(v: impl IntoIterator<Item = T>) -> String {
    let items: V<String> = v.into_iter().map(|x| format!("{x}")).collect();
    format!("[{}]", items.join(", "))
}

fn valuation(w: &World) -> String {
    let info = w.vault.snapshot_info();
    let pending = match w.vault.pending_snapshot() {
        None => String::from("none"),
        Some(p) => format!("some ({}, {}, {})", list(p.prices.iter()), list(p.obs_ts.iter()), p.tripped_at),
    };
    format!(
        "{{ price := {}, time := {}, nav := {}, pending := {pending} }}",
        list(info.accepted.prices.iter()), list(info.accepted.obs_ts.iter()), info.nav_usd
    )
}

/// `noise` is the largest random price change per reading, in basis points. In a `wide` run
/// per-asset limits are 50% and shocks hit every asset, so the 15% basket limit decides.
/// With `flood`, the vault holds AAPL worth that percentage of `i128::MAX`.
fn run(seed: u64, steps: usize, noise: i128, wide: bool, flood: Option<i128>) -> (String, [usize; 4]) {
    let mut specs = demo_basket();
    for spec in &mut specs {
        spec.use_median = false;
        if wide { spec.max_deviation_bps = 5_000; }
    }
    let w = World::with_basket(specs);
    if let Some(percent) = flood {
        w.flood(AAPL, i128::MAX / 200 / 100 * percent); // at $200 and 7 decimals
    }
    let mut rng = Rng(seed);
    let mut market: V<i128> = w.specs.iter().map(|s| s.price).collect();
    let mut sample: V<(i128, u64)> = market.iter().map(|&p| (p, w.now())).collect();
    let mut seen = [0usize; 4];
    let configs = w.configs();
    let mut out = format!(
        "  {{ deviation := {}, low := {}, high := {}, pool := {}, start := {}, syncs := [",
        list(configs.iter().map(|c| c.max_deviation_bps)), list(configs.iter().map(|c| c.min_price_usd)),
        list(configs.iter().map(|c| c.max_price_usd)), list(w.tokens.iter().map(|t| t.balance(&w.vault.address))), valuation(&w));
    for step in 0..steps {
        w.advance([0, 60, 300, 900, 1200][rng.below(5) as usize]);
        if wide && rng.below(3) == 0 {
            // Half of the shocks land within 1% of the limit's edges.
            let factor = match rng.below(4) {
                0 => 8_400 + rng.below(201),
                1 => 11_400 + rng.below(201),
                _ => 8_000 + rng.below(4_001),
            };
            for price in &mut market { *price = (*price * factor / 10_000).max(1); }
        } else if rng.below(5) == 0 {
            let a = rng.below(ASSETS as u64) as usize;
            let factor = [7_000, 8_800, 9_600, 10_400, 11_200, 13_000, 1_100_000][rng.below(7) as usize];
            market[a] = (market[a] * factor / 10_000).max(1);
            if market[a] > w.specs[a].price * 100 && rng.below(3) > 0 { market[a] = w.specs[a].price; }
        }
        for a in 0..ASSETS {
            if rng.below(10) < 8 {
                let price = (market[a] * (10_000 - noise + rng.below(2 * noise as u64 + 1)) / 10_000).max(1);
                sample[a] = (price, w.now() - rng.below(3) as u64 * 30);
                w.set_samples(a, &[sample[a]]);
            }
        }
        let readings = (0..ASSETS).map(|a| {
            let (price, ts) = sample[a];
            if w.now() - ts <= w.specs[a].max_staleness_secs { format!("some ({price}, {ts})") } else { String::from("none") }
        });
        let readings = list(readings);
        let outcome = w.vault.sync_rebase();
        let name = match outcome {
            SyncOutcome::Tripped => {
                seen[0] += 1;
                if w.vault.pending_snapshot().unwrap().new_nav == i128::MAX { seen[3] += 1; }
                ".tripped"
            }
            _ => { seen[1] += 1; ".applied" }
        };
        if outcome == SyncOutcome::Partial { seen[2] += 1; }
        if step > 0 { out.push_str(",\n"); } else { out.push('\n'); }
        out.push_str(&format!("    ({}, {readings}, {name}, {})", w.now(), valuation(&w)));
    }
    out.push_str("] }");
    (out, seen)
}

#[test]
fn record() {
    let Ok(path) = std::env::var("LEAN_BREAKER_OUT") else { return };
    // Quiet runs confirm often; noisy ones probe the edges of the 2% tolerance.
    let runs: V<(String, [usize; 4])> = (1..=10u64)
        .map(|s| {
            let noise = if s <= 3 || (7..=9).contains(&s) { 30 } else { 130 };
            // Run 10 starts just above `i128::MAX`: when a new NAV fits, there is no old one to
            // compare it with.
            let flood = match s { 9 => Some(97), 10 => Some(101), _ => None };
            run(s.wrapping_mul(0x9E37_79B9_7F4A_7C15), 60, noise, (7..=9).contains(&s), flood)
        })
        .collect();
    println!("[tripped, applied, of which partial, tripped by an overflow] per run: {:?}", runs.iter().map(|r| r.1).collect::<V<_>>());
    std::fs::write(path, runs.into_iter().map(|r| r.0).collect::<V<_>>().join(",\n")).unwrap();
}

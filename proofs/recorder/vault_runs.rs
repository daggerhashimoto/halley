//! Records random executions of the real contracts as Lean data.
//! Writes the file named by LEAN_VAULT_OUT; does nothing when it is unset.
use super::common::*;
use crate::{storage, SyncOutcome};
use soroban_sdk::Address;
use std::{fmt::Write, string::String, vec::Vec as V};

const USERS: usize = 3;
const ASSETS: usize = 5;
/// When a flooded run sends the vault almost `i128::MAX` of one asset.
const FLOOD_AT: usize = 8;

/// `value * thousandths / 1000`, also for values near `i128::MAX`.
fn permille(value: i128, thousandths: i128) -> i128 {
    match value.checked_mul(thousandths) {
        Some(product) => product / 1000,
        None => value / 1000 * thousandths,
    }
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: u64) -> usize {
        (self.next() % n) as usize
    }
    /// A share of `total`; the whole of it two times in five.
    fn part(&mut self, total: i128) -> i128 {
        if self.below(5) < 2 { total } else { permille(total, 1 + self.below(999) as i128) }
    }
}

fn list(v: impl IntoIterator<Item = i128>) -> String {
    let items: V<String> = v.into_iter().map(|x| std::format!("{x}")).collect();
    std::format!("[{}]", items.join(", "))
}

fn observe(w: &World, users: &[Address]) -> String {
    // Not `basket_state`, which fails when an asset's value overflows.
    let reserved = w.env.as_contract(&w.vault.address, || storage::reserved_claims(&w.env).unwrap());
    let holders = || users.iter().chain([&w.weusd.address]);
    std::format!(
        "{{ custody := {}, reserved := {}, price := {}, total := {}, nav := {}, shares := {}, shown := {}, weusd := {}, supply := {}, claims := {}, wallet := {} }}",
        list(w.tokens.iter().map(|t| t.balance(&w.vault.address))),
        list(reserved.iter()),
        list(w.vault.snapshot_info().accepted.prices.iter()),
        w.vault.total_shares(),
        w.vault.total_supply(),
        list(holders().map(|u| w.vault.shares_of(u))),
        list(holders().map(|u| w.vault.balance(u))),
        list(users.iter().map(|u| w.weusd.balance(u))),
        w.weusd.total_supply(),
        list(users.iter().flat_map(|u| w.tokens.iter().map(|t| w.vault.claim_of(u, &t.address)).collect::<V<_>>())),
        list(users.iter().flat_map(|u| w.holdings(u))),
    )
}

fn run(seed: u64, steps: usize, flood: Option<usize>) -> String {
    let mut specs = demo_basket();
    specs[USDC].decimals = 6;
    specs[USDC].seed = 25_000_000;
    specs[AAPL].decimals = 18;
    specs[AAPL].seed = 100_000_000_000_000_007;
    let w = World::with_basket(specs);
    let users: V<Address> = (0..USERS).map(|_| w.funded_user(1_000_000)).collect();
    if let Some(a) = flood {
        // User 0 holds the rest of the supply, so no later transfer can overflow a balance.
        let supply: i128 = users.iter().chain([&w.vault.address]).map(|u| w.tokens[a].balance(u)).sum();
        w.tokens[a].faucet_mint(&users[0], &(i128::MAX - supply));
    }
    let mut overflowed = 0;
    let mut frozen = [false; ASSETS];
    let mut rng = Rng(seed);
    let mut out = String::new();
    writeln!(out, "  {{ decimals := {}, start := {}, calls := [", list(w.specs.iter().map(|s| s.decimals as i128)), observe(&w, &users)).unwrap();
    let mut first = true;
    let mut done = 0;
    while done < steps {
        let (u, t) = (rng.below(3), rng.below(3));
        let a = rng.below(5);
        let (ua, ta) = (&users[u], &users[t]);
        let owned = w.vault.shares_of(ua);
        let kind = if flood.is_some() && done == FLOOD_AT { 99 } else { rng.below(13) };
        let call = match kind {
            99 => {
                let a = flood.unwrap();
                frozen[a] = false;
                w.tokens[a].set_fail_transfers(&false);
                let d = w.tokens[a].balance(&users[0]);
                w.tokens[a].transfer(&users[0], &w.vault.address, &d);
                std::format!(".donate 0 {a} {d}")
            }
            0 | 1 | 2 => {
                if frozen.contains(&true) { continue; }
                let k = 1 + (rng.next() as i128 * 7919) % (200 * DOLLAR_OF_SHARES);
                if w.vault.try_mint_shares(ua, &k, &w.no_max()).is_err() { assert!(flood.is_some()); continue; }
                std::format!(".mint {u} {k}")
            }
            3 | 4 => {
                let k = rng.part(owned);
                if k == 0 || w.vault.preview_redeem_shares(&k).iter().all(|x| x == 0) { continue; }
                w.vault.redeem_shares(ua, &k, ta, &w.no_min());
                let f: V<&str> = frozen.iter().map(|&f| if f { "true" } else { "false" }).collect();
                std::format!(".redeem {u} {k} {t} [{}]", f.join(", "))
            }
            5 => {
                let amt = rng.part(w.vault.balance(ua));
                if amt == 0 || w.vault.try_redeem_amount(ua, &amt, ta, &w.no_min()).is_err() { continue; }
                let f: V<&str> = frozen.iter().map(|&f| if f { "true" } else { "false" }).collect();
                std::format!(".redeemAmount {u} {amt} {t} [{}]", f.join(", "))
            }
            6 => {
                let amt = rng.part(w.vault.balance(ua));
                if amt == 0 { continue; }
                w.vault.transfer(ua, ta, &amt);
                std::format!(".transferAmount {u} {t} {amt}")
            }
            7 => {
                let k = rng.part(owned);
                if k == 0 { continue; }
                if rng.below(4) == 0 {
                    w.vault.transfer_shares(ua, &w.weusd.address, &k);
                    std::format!(".transfer {u} {USERS} {k}")
                } else {
                    w.vault.transfer_shares(ua, ta, &k);
                    std::format!(".transfer {u} {t} {k}")
                }
            }
            8 => {
                let k = rng.part(owned);
                if k == 0 { continue; }
                w.weusd.wrap_shares(ua, &k);
                std::format!(".wrap {u} {k}")
            }
            9 => {
                let k = rng.part(w.weusd.balance(ua));
                if k == 0 { continue; }
                if rng.below(3) == 0 {
                    w.weusd.transfer(ua, ta, &k);
                    std::format!(".wtransfer {u} {t} {k}")
                } else {
                    w.weusd.unwrap(ua, &k);
                    std::format!(".unwrap {u} {k}")
                }
            }
            10 => {
                if rng.below(2) == 0 {
                    frozen[a] = !frozen[a];
                    w.tokens[a].set_fail_transfers(&frozen[a]);
                    continue;
                }
                if frozen[a] || w.vault.claim_of(ua, &w.tokens[a].address) == 0 { continue; }
                if w.vault.try_claim(ua, &w.tokens[a].address, ta).is_err() { continue; }
                std::format!(".claim {u} {a} {t}")
            }
            11 => {
                if frozen[a] { continue; }
                let held = w.tokens[a].balance(&w.vault.address);
                let d = permille(held, 1 + rng.below(400) as i128).max(1);
                if rng.below(3) == 0 {
                    w.tokens[a].admin_clawback(&w.vault.address, &d);
                    std::format!(".clawback {a} {d}")
                } else {
                    if w.tokens[a].try_transfer(ua, &w.vault.address, &d).is_err() { assert!(flood.is_some()); continue; }
                    std::format!(".donate {u} {a} {d}")
                }
            }
            _ => {
                w.advance(60);
                let bps = 9_810 + rng.below(381) as i128;
                w.refresh_feeds();
                w.scale_price(a, bps, 10_000);
                if w.vault.try_sync_rebase() != Ok(Ok(SyncOutcome::Applied)) { assert!(flood.is_some()); continue; }
                let p = w.vault.snapshot_info().accepted.prices;
                std::format!(".reprice {}", list(p.iter()))
            }
        };
        if call.starts_with(".redeem") && w.vault.try_basket_state().is_err() { overflowed += 1; }
        if !first { out.push_str(",\n"); }
        first = false;
        write!(out, "    ({call}, {})", observe(&w, &users)).unwrap();
        done += 1;
    }
    out.push_str("] }");
    if flood.is_some() {
        std::println!("flooded run: {overflowed} redemptions left a NAV above i128::MAX");
    }
    out
}

#[test]
fn record() {
    let Ok(path) = std::env::var("LEAN_VAULT_OUT") else { return };
    let runs: V<String> = (1..=12u64)
        .map(|s| {
            let flood = (s > 8).then_some(if s % 2 == 1 { NVDA } else { EURC });
            run(s.wrapping_mul(0x9E37_79B9_7F4A_7C15), 40, flood)
        })
        .collect();
    std::fs::write(path, runs.join(",\n")).unwrap();
}

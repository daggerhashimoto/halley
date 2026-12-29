//! Records executions of the real V2 contracts as Lean data, refused calls included. Each run
//! opens with calls chosen to reach a situation and goes on with random ones.
//! Writes the files named by LEAN_TRANCHE_OUT and LEAN_LAUNCH_OUT; does nothing when unset.
use super::{common::*, scripted::ScriptedWorld};
use crate::{EpochOutcome, TrancheVaultClient, ValuationStatus};
use elastic_vault::{AssetConfig, SyncOutcome, CONFIRM_DELAY_SECS};
use num_bigint::BigInt;
use soroban_sdk::{token::TokenClient, xdr::ScErrorType, Address, Env, InvokeError};
use std::{collections::BTreeMap, fmt, format, println, string::String, vec::Vec as V};
use xbasket_token::XBasketTokenClient;

const USERS: usize = 3;
/// The vault's account number: the model's accounts end where it starts.
const VAULT: usize = USERS;
const CALLS: usize = 40;

/// Situations every recording must reach, whatever the seeds.
const REQUIRED: &[&str] = &[
    "crash past the buffer",
    "still short after a recovery",
    "whole again after a recovery",
    "collateral worth nothing",
    "gain paid in full by a trade",
    "gain cut to the buffer by a trade",
    "gain cut to the buffer by an epoch",
    "gain released by a deposit",
    "cut gain that rounds to nothing",
    "xBASKET left net of an owed gain",
    "sUSD left in a shortfall",
    "sUSD left while not Live",
    "sUSD left while not Live, forgoing a gain",
    "sUSD left completely",
    "xBASKET left completely",
    "paid to another user",
    "sUSD left by amount with a gain to settle",
    "sUSD transfer with a gain to settle",
    "epoch with an empty buffer and no shortfall",
    "transfer to oneself",
    "sUSD transfer in a shortfall",
    "sUSD transfer while not Live",
    "sync_epoch: PositiveRebase",
    "sync_epoch: Buffered",
    "sync_epoch: Shortfall",
    "mint_senior: UnderlyingValuationNotLive",
    "mint_junior: UnderlyingValuationNotLive",
    "redeem_junior: UnderlyingValuationNotLive",
    "sync_epoch: UnderlyingValuationNotLive",
    "mint_senior: CollateralRatioTooLow",
    "redeem_junior: CollateralRatioTooLow",
    "mint_senior: SeniorInsolvent",
    "mint_senior: SeniorYieldOwed",
    "mint_junior: JuniorInsolvent",
    "redeem_junior: JuniorInsolvent",
    "redeem_senior: ZeroNav",
    "redeem_senior_amount: ZeroNav",
    "transfer: ZeroNav",
    "redeem_senior: ZeroOutput",
    "mint_senior: ZeroOutput",
    "mint_junior: ZeroOutput",
    "redeem_junior: ZeroOutput",
    "redeem_senior: InsufficientShares",
    "transfer_shares: InsufficientShares",
    "transfer_shares: InvalidAmount",
    "redeem_senior_amount: InsufficientBalance",
    "transfer: InsufficientBalance",
    "transfer_from: InsufficientBalance",
    "redeem_senior: InvalidRecipient",
    "redeem_junior: InvalidRecipient",
    "transfer: InvalidRecipient",
    "xbasket.transfer: InvalidRecipient",
    "xbasket.transfer: InsufficientBalance",
    "weusd.transfer: InsufficientBalance",
    "mint_senior: InsufficientBalance",
    "mint_junior: InsufficientBalance",
    "redeem_junior: InsufficientBalance",
    "mint_senior: MathOverflow",
    "mint_junior: MathOverflow",
];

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
    fn between(&mut self, low: i128, high: i128) -> i128 {
        low + self.next() as i128 % (high - low + 1)
    }
    /// Between a thousandth of `total` and all of it.
    fn part(&mut self, total: i128) -> i128 {
        let thousandths = self.between(1, 1_000);
        total / 1_000 * thousandths + total % 1_000 * thousandths / 1_000
    }
    /// An amount to try against a balance: usually part or all of it, now and then nothing,
    /// dust, or more than there is.
    fn amount(&mut self, balance: i128) -> i128 {
        match self.below(20) {
            0 => 0,
            1 | 2 => 1 + self.below(300) as i128,
            3..=5 => balance.saturating_add(1 + self.below(1_000) as i128),
            6..=9 => balance,
            _ => self.part(balance),
        }
    }
}

fn list(values: &[i128]) -> String {
    let items: V<String> = values.iter().map(|x| format!("{x}")).collect();
    format!("[{}]", items.join(", "))
}

#[derive(Clone, Debug, PartialEq)]
struct Obs {
    weusd: i128,
    eusd: (i128, i128),
    live: bool,
    nav: i128,
    shares: i128,
    mark: i128,
    susd: V<i128>,
    shown: V<i128>,
    supply: i128,
    xbasket: V<i128>,
    wallet: V<i128>,
    total: i128,
    worth: i128,
    junior: i128,
    rate: i128,
}

impl fmt::Display for Obs {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(
            f,
            "{{ weusd := {}, eusdNav := {}, eusdShares := {}, live := {}, nav := {}, shares := {}, \
             mark := {}, susd := {}, shown := {}, supply := {}, xbasket := {}, wallet := {}, \
             total := {}, worth := {}, junior := {}, rate := {} }}",
            self.weusd,
            self.eusd.0,
            self.eusd.1,
            self.live,
            self.nav,
            self.shares,
            self.mark,
            list(&self.susd),
            list(&self.shown),
            self.supply,
            list(&self.xbasket),
            list(&self.wallet),
            self.total,
            self.worth,
            self.junior,
            self.rate,
        )
    }
}

impl Obs {
    fn short(&self) -> bool {
        self.total < self.nav
    }
    /// Whether sUSD is owed a gain, in whole stroops.
    fn owed(&self) -> bool {
        self.rate > self.mark
            && BigInt::from(self.nav) * (self.rate - self.mark) * 6_000
                >= BigInt::from(self.mark) * 10_000
    }
}

/// The real eUSD and weUSD, or one scripted contract standing in for both.
enum Collateral {
    Real(World),
    Scripted(ScriptedWorld, (i128, i128)),
}

/// A failed call: the code of the error, or a trap without one.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Failure {
    Code(u32),
    Trap,
}

fn flat<T, C: fmt::Debug, E: Into<soroban_sdk::Error>>(
    result: Result<Result<T, C>, Result<E, InvokeError>>,
) -> Result<T, Failure> {
    match result {
        Ok(value) => Ok(value.unwrap()),
        Err(Err(InvokeError::Contract(code))) => Err(Failure::Code(code)),
        Err(Err(InvokeError::Abort)) => Err(Failure::Trap),
        Err(Ok(error)) => {
            let error: soroban_sdk::Error = error.into();
            Err(if error.is_type(ScErrorType::Contract) {
                Failure::Code(error.get_code())
            } else {
                Failure::Trap
            })
        }
    }
}

/// The vault's errors, and those of the weUSD and xBASKET it calls (100 and up).
fn vault_error(code: u32) -> &'static str {
    match code {
        10 => "InvalidAmount",
        11 => "InvalidRecipient",
        12 | 104 => "MathOverflow",
        13 | 100 => "InsufficientBalance",
        14 => "InsufficientShares",
        20 => "UnderlyingValuationNotLive",
        21 => "CollateralRatioTooLow",
        22 => "SeniorInsolvent",
        23 => "JuniorInsolvent",
        24 => "ZeroOutput",
        27 => "ZeroNav",
        29 => "SeniorYieldOwed",
        _ => panic!("vault error {code}"),
    }
}

/// Errors of weUSD and xBASKET called directly. Only xBASKET refuses a recipient.
fn token_error(failure: Failure) -> &'static str {
    match failure {
        Failure::Code(3) => "InvalidRecipient",
        Failure::Code(100) => "InsufficientBalance",
        _ => panic!("token failed: {failure:?}"),
    }
}

type Tally = BTreeMap<String, usize>;

struct Run<'a> {
    collateral: Collateral,
    env: Env,
    vault: TrancheVaultClient<'static>,
    xbasket: XBasketTokenClient<'static>,
    weusd: TokenClient<'static>,
    /// The users, then the vault.
    who: V<Address>,
    /// Holds eUSD that nobody here owns.
    outsider: Address,
    lost_feed: Option<AssetConfig>,
    rng: Rng,
    now: Obs,
    launch: String,
    calls: V<String>,
    tally: &'a mut Tally,
}

impl<'a> Run<'a> {
    /// Initializes both tranches with these seeds of weUSD, after `before` was sent to the vault.
    fn start(
        collateral: Collateral,
        seed: u64,
        [before, senior, junior]: [i128; 3],
        wallet: i128,
        tally: &'a mut Tally,
    ) -> Self {
        let (env, admin, vault) = match &collateral {
            Collateral::Real(w) => (w.env.clone(), w.admin.clone(), w.vault.address.clone()),
            Collateral::Scripted(w, _) => (w.env.clone(), w.admin.clone(), w.vault.address.clone()),
        };
        let vault = TrancheVaultClient::new(&env, &vault);
        let weusd = TokenClient::new(&env, &vault.weusd());
        let mut who: V<Address> = (0..USERS).map(|_| new_address(&env)).collect();
        let give = |to: &Address, amount: i128| match &collateral {
            _ if amount == 0 => {}
            Collateral::Real(w) => w.fund(to, amount),
            Collateral::Scripted(w, _) => w.weusd.faucet(to, &amount),
        };
        for user in &who {
            give(user, wallet);
        }
        give(&admin, before + senior + junior);
        if before > 0 {
            weusd.transfer(&admin, &vault.address, &before);
        }
        let locked = vault.initialize(&senior, &junior);
        assert_eq!(locked.0, vault.locked_seed_shares());
        who.push(vault.address.clone());
        let xbasket = XBasketTokenClient::new(&env, &vault.xbasket());
        assert_eq!(locked.1, xbasket.balance(&vault.address));

        let now = observe(&collateral, &vault, &xbasket, &weusd, &who);
        let launch = format!(
            "{{ before := {before}, senior := {senior}, junior := {junior}, lockedSenior := {}, \
             lockedJunior := {}, start := {now} }}",
            locked.0, locked.1
        );
        Self {
            outsider: new_address(&env),
            collateral,
            env,
            vault,
            xbasket,
            weusd,
            who,
            lost_feed: None,
            rng: Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15)),
            now,
            launch,
            calls: V::new(),
            tally,
        }
    }

    fn real(seed: u64, seeds: [i128; 3], wallet: i128, tally: &'a mut Tally) -> Self {
        let world = World::build(demo_basket(), Wasm::None);
        Self::start(Collateral::Real(world), seed, seeds, wallet, tally)
    }

    fn scripted(
        seed: u64,
        price: (i128, i128),
        seeds: [i128; 3],
        wallet: i128,
        tally: &'a mut Tally,
    ) -> Self {
        let world = ScriptedWorld::new(price.0, price.1);
        Self::start(Collateral::Scripted(world, price), seed, seeds, wallet, tally)
    }

    fn finish(mut self, random: impl Fn(&mut Self)) -> String {
        while self.calls.len() < CALLS {
            random(&mut self);
        }
        self.calls.truncate(CALLS);
        format!(
            "  {{ launch := {}, calls := [\n{}] }}",
            self.launch,
            self.calls.join(",\n")
        )
    }

    fn count(&mut self, what: impl Into<String>) {
        if self.calls.len() < CALLS {
            *self.tally.entry(what.into()).or_default() += 1;
        }
    }

    // ---- Recording ----

    /// Adds a call, what came of it, and everything observable afterwards.
    fn record(&mut self, name: &str, call: String, reply: Result<String, &str>) -> bool {
        let next = observe(&self.collateral, &self.vault, &self.xbasket, &self.weusd, &self.who);
        let accepted = reply.is_ok();
        let reply = match reply {
            Ok(reply) => {
                self.count(format!("{name}: ok"));
                reply
            }
            Err(error) => {
                assert_eq!(next, self.now, "a refused {name} left a trace");
                self.count(format!("{name}: {error}"));
                self.count(format!("refused: {error}"));
                let (first, rest) = error.split_at(1);
                format!(".refused .{}{rest}", first.to_lowercase())
            }
        };
        self.count("calls");
        if self.calls.len() < CALLS {
            self.calls.push(format!("    ({call}, {reply}, {next})"));
        }
        self.now = next;
        accepted
    }

    /// Records a call to the vault. `deposit` is the weUSD it asked for.
    fn vault_call<T>(
        &mut self,
        name: &str,
        call: String,
        result: Result<T, Failure>,
        deposit: Option<i128>,
        show: impl Fn(T) -> String,
    ) -> bool {
        let before = self.now.clone();
        let reply = match result {
            Ok(value) => Ok(show(value)),
            Err(Failure::Code(code)) => {
                // eUSD has a code 13 too, but nothing it is asked here can fail with it.
                let nominal = ["redeem_senior_amount", "transfer", "transfer_from"];
                assert!(code != 13 || nominal.contains(&name));
                Err(vault_error(code))
            }
            Err(Failure::Trap) => {
                // The scripted weUSD traps where eUSD reports that a value does not fit.
                let Collateral::Scripted(w, _) = &self.collateral else { panic!("{name} trapped") };
                assert!(w.weusd.try_convert_to_assets(&deposit.unwrap()).is_err());
                Err("MathOverflow")
            }
        };
        if !self.record(name, call, reply) {
            return false;
        }
        let now = self.now.clone();
        if now.mark != before.mark {
            let by = if name == "sync_epoch" { "an epoch" } else { "a trade" };
            self.count(if now.owed() {
                format!("gain cut to the buffer by {by}")
            } else {
                format!("gain paid in full by {by}")
            });
        }
        true
    }

    // ---- The vault ----

    fn mint_senior(&mut self, u: usize, weusd: i128) -> bool {
        let result = flat(self.vault.try_mint_senior(&self.who[u], &weusd, &0));
        let call = format!(".op (.mintSenior {u} {weusd})");
        self.vault_call("mint_senior", call, result, Some(weusd), returned)
    }

    fn mint_junior(&mut self, u: usize, weusd: i128) -> bool {
        let stuck = self.now.owed()
            && flat(self.vault.try_preview_sync_epoch())
                .is_ok_and(|next| next.outcome == EpochOutcome::Buffered);
        let mark = self.now.mark;
        let result = flat(self.vault.try_mint_junior(&self.who[u], &weusd, &0));
        let call = format!(".op (.mintJunior {u} {weusd})");
        let accepted = self.vault_call("mint_junior", call, result, Some(weusd), returned);
        if stuck && self.now.mark != mark {
            self.count("gain released by a deposit");
        }
        accepted
    }

    fn redeem_junior(&mut self, u: usize, xbasket: i128, to: usize) -> bool {
        let (user, to_) = (&self.who[u], &self.who[to]);
        let result = flat(self.vault.try_redeem_junior(user, &xbasket, to_, &0));
        let call = format!(".op (.redeemJunior {u} {xbasket} {to})");
        let accepted = self.vault_call("redeem_junior", call, result, None, returned);
        if accepted {
            self.paid(u, to);
            if self.now.owed() {
                self.count("xBASKET left net of an owed gain");
            }
            if self.now.xbasket[u] == 0 {
                self.count("xBASKET left completely");
            }
        }
        accepted
    }

    fn redeem_senior(&mut self, u: usize, shares: i128, to: usize) -> bool {
        let (user, to_) = (&self.who[u], &self.who[to]);
        let result = flat(self.vault.try_redeem_senior(user, &shares, to_, &0));
        let call = format!(".op (.redeemSenior {u} {shares} {to})");
        self.senior_leaves("redeem_senior", call, result, u, to)
    }

    fn redeem_senior_amount(&mut self, u: usize, amount: i128, to: usize) -> bool {
        let (user, to_) = (&self.who[u], &self.who[to]);
        let result = flat(self.vault.try_redeem_senior_amount(user, &amount, to_, &0));
        let call = format!(".redeemAmount {u} {amount} {to}");
        let mark = self.now.mark;
        let accepted = self.senior_leaves("redeem_senior_amount", call, result, u, to);
        if accepted && self.now.mark != mark {
            self.count("sUSD left by amount with a gain to settle");
        }
        accepted
    }

    fn redeem_senior_all(&mut self, u: usize, to: usize) -> bool {
        let (user, to_) = (&self.who[u], &self.who[to]);
        let result = flat(self.vault.try_redeem_senior_all(user, to_, &0));
        let call = format!(".redeemAll {u} {to}");
        self.senior_leaves("redeem_senior_all", call, result, u, to)
    }

    fn senior_leaves(
        &mut self,
        name: &str,
        call: String,
        result: Result<i128, Failure>,
        u: usize,
        to: usize,
    ) -> bool {
        let before = self.now.clone();
        let accepted = self.vault_call(name, call, result, None, returned);
        if accepted {
            self.paid(u, to);
            if before.short() {
                self.count("sUSD left in a shortfall");
            }
            if !before.live {
                self.count("sUSD left while not Live");
                if before.owed() {
                    self.count("sUSD left while not Live, forgoing a gain");
                }
            }
            if self.now.susd[u] == 0 {
                self.count("sUSD left completely");
            }
        }
        accepted
    }

    fn paid(&mut self, u: usize, to: usize) {
        if u != to {
            self.count("paid to another user");
        }
    }

    fn sync_epoch(&mut self) -> bool {
        let result = flat(self.vault.try_sync_epoch());
        if let Ok(outcome) = &result {
            self.count(format!("sync_epoch: {outcome:?}"));
            if *outcome == EpochOutcome::Buffered {
                if self.now.owed() && self.now.total / 27 * 20 > self.now.nav {
                    self.count("cut gain that rounds to nothing");
                }
                if self.now.junior == 0 {
                    self.count("epoch with an empty buffer and no shortfall");
                }
            }
        }
        self.vault_call("sync_epoch", ".op .syncEpoch".into(), result, None, |outcome| {
            let outcome = match outcome {
                EpochOutcome::PositiveRebase => "positiveRebase",
                EpochOutcome::Buffered => "buffered",
                EpochOutcome::Shortfall => "shortfall",
            };
            format!(".epoch .{outcome}")
        })
    }

    // ---- Transfers ----

    fn transfer(&mut self, u: usize, to: usize, amount: i128) -> bool {
        let unpaid = flat(self.vault.try_preview_sync_epoch())
            .is_ok_and(|next| next.outcome == EpochOutcome::PositiveRebase);
        let result = flat(self.vault.try_transfer(&self.who[u], &self.who[to], &amount));
        if result.is_ok() && unpaid {
            self.count("sUSD transfer with a gain to settle");
        }
        self.moved("transfer", format!(".transfer {u} {to} {amount}"), result, u, to)
    }

    fn transfer_from(&mut self, spender: usize, u: usize, to: usize, amount: i128) -> bool {
        let until = self.env.ledger().sequence() + 10;
        let (spender_, from) = (&self.who[spender], &self.who[u]);
        self.vault.approve(from, spender_, &amount, &until);
        let result = flat(self.vault.try_transfer_from(spender_, from, &self.who[to], &amount));
        let call = format!(".transferFrom {spender} {u} {to} {amount}");
        self.moved("transfer_from", call, result, u, to)
    }

    fn transfer_shares(&mut self, u: usize, to: usize, shares: i128) -> bool {
        let result = flat(self.vault.try_transfer_shares(&self.who[u], &self.who[to], &shares));
        let call = format!(".op (.transferSenior {u} {to} {shares})");
        self.moved("transfer_shares", call, result, u, to)
    }

    fn transfer_all_shares(&mut self, u: usize, to: usize) -> bool {
        let result = flat(self.vault.try_transfer_all_shares(&self.who[u], &self.who[to]));
        let call = format!(".transferAll {u} {to}");
        let accepted = self.vault_call("transfer_all_shares", call, result, None, returned);
        self.moving(accepted, u, to);
        accepted
    }

    fn moved(
        &mut self,
        name: &str,
        call: String,
        result: Result<(), Failure>,
        u: usize,
        to: usize,
    ) -> bool {
        let accepted = self.vault_call(name, call, result, None, |()| ".done".into());
        self.moving(accepted, u, to);
        accepted
    }

    fn moving(&mut self, accepted: bool, u: usize, to: usize) {
        if accepted && u == to {
            self.count("transfer to oneself");
        }
        if accepted && self.now.short() {
            self.count("sUSD transfer in a shortfall");
        }
        if accepted && !self.now.live {
            self.count("sUSD transfer while not Live");
        }
    }

    fn send_xbasket(&mut self, u: usize, to: usize, amount: i128) -> bool {
        let result = flat(self.xbasket.try_transfer(&self.who[u], &self.who[to], &amount));
        let reply = result.map(|()| ".done".into()).map_err(token_error);
        let call = format!(".op (.transferJunior {u} {to} {amount})");
        self.record("xbasket.transfer", call, reply)
    }

    /// To a user, or to the vault as a donation.
    fn send_weusd(&mut self, u: usize, to: usize, amount: i128) -> bool {
        let result = flat(self.weusd.try_transfer(&self.who[u], &self.who[to], &amount));
        let reply = result.map(|()| ".done".into()).map_err(token_error);
        if to == VAULT {
            self.record("donation", format!(".op (.donate {u} {amount})"), reply)
        } else {
            self.record("weusd.transfer", format!(".op (.send {u} {to} {amount})"), reply)
        }
    }

    // ---- weUSD entering and leaving wallets ----

    fn wrap(&mut self, u: usize, amount: i128) {
        let user = self.who[u].clone();
        match &self.collateral {
            Collateral::Real(w) => {
                let missing = amount - w.eusd.shares_of(&user);
                if missing > 0 {
                    mint_eusd(w, &user, missing);
                    self.repriced("eusd.mint_shares");
                }
                let Collateral::Real(w) = &self.collateral else { unreachable!() };
                w.weusd.wrap_shares(&user, &amount);
            }
            Collateral::Scripted(w, _) => w.weusd.faucet(&user, &amount),
        }
        self.record("wrap", format!(".op (.wrap {u} {amount})"), Ok(".done".into()));
    }

    fn unwrap(&mut self, u: usize, amount: i128) -> bool {
        let user = &self.who[u];
        let result = match &self.collateral {
            Collateral::Real(w) => flat(w.weusd.try_unwrap(user, &amount)).map(|_| ()),
            // The scripted weUSD can only leave for somebody else's wallet.
            Collateral::Scripted(..) => {
                flat(self.weusd.try_transfer(user, &self.outsider, &amount))
            }
        };
        let reply = result.map(|()| ".done".into()).map_err(token_error);
        self.record("unwrap", format!(".op (.unwrap {u} {amount})"), reply)
    }

    // ---- Everything that happens to eUSD ----

    fn repriced(&mut self, name: &str) {
        let before = self.now.clone();
        let after = observe(&self.collateral, &self.vault, &self.xbasket, &self.weusd, &self.who);
        let ((nav, shares), live) = (after.eusd, after.live);
        self.record(name, format!(".op (.reprice {nav} {shares} {live})"), Ok(".done".into()));
        match (before.short(), after.short()) {
            (false, true) => self.count("crash past the buffer"),
            (true, true) if after.total > before.total => {
                self.count("still short after a recovery")
            }
            (true, false) => self.count("whole again after a recovery"),
            _ => {}
        }
        if after.total == 0 {
            self.count("collateral worth nothing");
        }
    }

    fn world(&self) -> &World {
        match &self.collateral {
            Collateral::Real(world) => world,
            Collateral::Scripted(..) => panic!("scripted collateral has no eUSD"),
        }
    }

    /// Moves equity quotes and syncs eUSD once, which trips its breaker beyond 10%.
    fn quote(&mut self, bps: i32) -> SyncOutcome {
        let world = self.world();
        let size = bps.unsigned_abs();
        // Out of the oracle's range, the quotes stay as they are.
        let _ = if bps < 0 {
            world.oracle.try_equity_crash(&world.admin, &size).is_ok()
        } else {
            world.oracle.try_equity_rally(&world.admin, &size).is_ok()
        };
        self.sync_eusd(60)
    }

    fn sync_eusd(&mut self, after_secs: u64) -> SyncOutcome {
        let world = self.world();
        world.advance(after_secs);
        let outcome = world.eusd.sync_rebase();
        self.repriced("eusd.sync_rebase");
        outcome
    }

    /// Moves equity quotes and waits out the breaker if it trips.
    fn equities(&mut self, bps: i32) {
        if self.quote(bps) == SyncOutcome::Tripped {
            assert_eq!(self.sync_eusd(CONFIRM_DELAY_SECS), SyncOutcome::Applied);
        }
    }

    fn lose_a_feed(&mut self) {
        self.lost_feed = Some(self.world().lose_a_feed());
        self.repriced("eusd.sync_rebase");
    }

    /// Restores a lost feed and waits until eUSD is `Live` again.
    fn recover(&mut self) {
        if let Some(feed) = self.lost_feed.take() {
            self.world().eusd.update_asset_oracle(&feed);
        }
        while self.sync_eusd(CONFIRM_DELAY_SECS) != SyncOutcome::Applied {}
    }

    fn outsider_mints(&mut self, amount: i128) {
        let outsider = self.outsider.clone();
        mint_eusd(self.world(), &outsider, amount);
        self.repriced("eusd.mint_shares");
    }

    /// Prices the scripted weUSD: `raw` units at `usd` stroops.
    fn price(&mut self, usd: i128, raw: i128) {
        let Collateral::Scripted(world, price) = &mut self.collateral else {
            panic!("the real eUSD takes its price from the oracle")
        };
        world.weusd.set_price(&usd, &raw);
        *price = (usd, raw);
        self.repriced("scripted price");
    }

    // ---- Random calls ----

    fn user(&mut self) -> usize {
        self.rng.below(USERS as u64)
    }

    /// A user, or now and then the vault.
    fn recipient(&mut self) -> usize {
        if self.rng.below(12) == 0 { VAULT } else { self.user() }
    }

    /// The most that `preview` accepts, up to `most`.
    fn largest(&self, most: i128, preview: impl Fn(&Self, i128) -> bool) -> i128 {
        let (mut accepted, mut refused) = (0, most + 1);
        while refused - accepted > 1 {
            let middle = accepted + (refused - accepted) / 2;
            if preview(self, middle) {
                accepted = middle;
            } else {
                refused = middle;
            }
        }
        accepted
    }

    fn most_senior(&self, u: usize) -> i128 {
        self.largest(self.now.wallet[u], |run, weusd| {
            flat(run.vault.try_preview_mint_senior(&weusd)).is_ok()
        })
    }

    fn most_junior_out(&self, u: usize) -> i128 {
        self.largest(self.now.xbasket[u], |run, xbasket| {
            flat(run.vault.try_preview_redeem_junior(&xbasket)).is_ok()
        })
    }

    /// The balance `u` will have once gains are settled.
    fn settled_balance(&self, u: usize) -> i128 {
        let nav = match flat(self.vault.try_preview_sync_epoch()) {
            Ok(next) => next.senior_nav_usd,
            Err(_) => self.now.nav,
        };
        let shown = BigInt::from(self.now.susd[u]) * nav.min(self.now.total) / self.now.shares;
        i128::try_from(shown).unwrap()
    }

    /// Any call by any user, in any amount.
    fn trade(&mut self) {
        let (u, to) = (self.user(), self.recipient());
        let now = self.now.clone();
        let (susd, xbasket, wallet) = (now.susd[u], now.xbasket[u], now.wallet[u]);
        let kind = self.rng.below(100);
        // Those without a balance mostly find something better to do.
        let empty = match kind {
            20..=39 | 63..=77 => susd == 0,
            50..=62 | 78..=81 => xbasket == 0,
            _ => false,
        };
        if empty && self.rng.below(6) > 0 {
            return;
        }
        match kind {
            0..=19 => {
                let weusd = match (self.rng.below(8), self.most_senior(u)) {
                    (0 | 1, _) | (_, 0) => self.rng.amount(wallet),
                    (2 | 3, most) => most + 1,
                    (4, most) => most,
                    (_, most) => self.rng.part(most),
                };
                self.mint_senior(u, weusd);
            }
            20..=27 => {
                let shares = self.rng.amount(susd);
                self.redeem_senior(u, shares, to);
            }
            28..=35 => {
                let balance = self.settled_balance(u);
                let amount = self.rng.amount(balance);
                self.redeem_senior_amount(u, amount, to);
            }
            36..=39 => {
                self.redeem_senior_all(u, to);
            }
            40..=49 => {
                let some = self.rng.part(wallet) / 4;
                let weusd = if self.rng.below(3) > 0 { some } else { self.rng.amount(wallet) };
                self.mint_junior(u, weusd);
            }
            50..=62 => {
                let xbasket = match (self.rng.below(7), self.most_junior_out(u)) {
                    (0 | 1, _) | (_, 0) => self.rng.amount(xbasket),
                    (2 | 3, most) => most + 1,
                    (_, most) => self.rng.part(most),
                };
                self.redeem_junior(u, xbasket, to);
            }
            63..=68 => {
                let amount = self.rng.amount(now.shown[u]);
                self.transfer(u, to, amount);
            }
            69..=72 => {
                let shares = self.rng.amount(susd);
                self.transfer_shares(u, to, shares);
            }
            73..=74 => {
                self.transfer_all_shares(u, to);
            }
            75..=77 => {
                let (spender, amount) = (self.user(), self.rng.amount(now.shown[u]));
                self.transfer_from(spender, u, to, amount);
            }
            78..=81 => {
                let amount = self.rng.amount(xbasket);
                self.send_xbasket(u, to, amount);
            }
            82..=84 => {
                let (to, amount) = (self.user(), self.rng.amount(wallet));
                self.send_weusd(u, to, amount);
            }
            85..=87 => {
                let amount = self.rng.part(wallet) / 20;
                self.send_weusd(u, VAULT, amount);
            }
            88..=90 => {
                let amount = 1 + self.rng.part(now.weusd) / 10;
                self.wrap(u, amount);
            }
            91..=92 => {
                let amount = self.rng.amount(wallet).max(1);
                self.unwrap(u, amount);
            }
            _ => {
                self.sync_epoch();
            }
        }
    }

    /// Mostly trades, with equity moves of `low..=high` basis points in between.
    fn trade_or_move(&mut self, low: i128, high: i128) {
        match self.rng.below(12) {
            0 | 1 => {
                let bps = self.rng.between(low, high) as i32;
                self.equities(bps);
            }
            2 if self.rng.below(3) == 0 => {
                let amount = self.rng.between(1, 40 * DOLLAR);
                self.outsider_mints(amount);
            }
            _ => self.trade(),
        }
    }

    /// Mostly trades, with the scripted price multiplied by one of `factors` in between.
    fn trade_or_scale(&mut self, factors: &[(i128, i128)]) {
        if self.rng.below(8) > 0 {
            return self.trade();
        }
        let Collateral::Scripted(_, (usd, raw)) = self.collateral else { unreachable!() };
        let (up, down) = factors[self.rng.below(factors.len() as u64)];
        self.price(usd * up / down, raw);
    }
}

fn new_address(env: &Env) -> Address {
    <Address as soroban_sdk::testutils::Address>::generate(env)
}

fn returned(amount: i128) -> String {
    format!(".returned {amount}")
}

fn mint_eusd(world: &World, user: &Address, shares: i128) {
    let amounts = world.eusd.preview_mint_shares(&shares);
    for (token, amount) in world.tokens.iter().zip(amounts.iter()) {
        token.faucet_mint(user, &amount);
    }
    world.eusd.mint_shares(user, &shares, &amounts);
}

fn observe(
    collateral: &Collateral,
    vault: &TrancheVaultClient,
    xbasket: &XBasketTokenClient,
    weusd: &TokenClient,
    who: &[Address],
) -> Obs {
    let state = vault.tranche_state();
    let users = |view: &dyn Fn(&Address) -> i128| -> V<i128> {
        who[..USERS].iter().map(view).collect()
    };
    let (susd, junior) = (users(&|user| vault.shares_of(user)), users(&|user| xbasket.balance(user)));
    let sum = |locked: i128, held: &[i128]| held.iter().fold(locked, |sum, x| sum + x);
    assert_eq!(state.weusd_balance, weusd.balance(&vault.address));
    assert_eq!(state.total_junior_shares, xbasket.total_supply());
    assert_eq!(state.total_senior_shares, sum(vault.locked_seed_shares(), &susd));
    assert_eq!(state.total_junior_shares, sum(xbasket.balance(&vault.address), &junior));
    Obs {
        weusd: state.weusd_balance,
        eusd: match collateral {
            Collateral::Real(w) => (w.eusd.total_supply(), w.eusd.total_shares()),
            Collateral::Scripted(_, price) => *price,
        },
        live: state.underlying_status == ValuationStatus::Live,
        nav: state.senior_nav_usd,
        shares: state.total_senior_shares,
        mark: state.hwm_rate,
        susd,
        shown: users(&|user| vault.balance(user)),
        supply: state.total_junior_shares,
        xbasket: junior,
        wallet: users(&|user| weusd.balance(user)),
        total: state.total_nav_usd,
        worth: vault.total_supply(),
        junior: state.junior_nav_usd,
        rate: state.current_weusd_rate,
    }
}

// ---- The runs: each forces its own situations, then goes on at random ----

fn everyday(tally: &mut Tally) -> String {
    let mut run = Run::real(1, [0, 100 * DOLLAR, 50 * DOLLAR], 100 * DOLLAR, tally);
    run.mint_junior(0, 20 * DOLLAR);
    run.mint_senior(1, 80 * DOLLAR);
    // Down to a ratio of exactly 130%.
    run.redeem_junior(0, 16 * DOLLAR, VAULT);
    run.redeem_junior(0, 16 * DOLLAR, 0);
    run.mint_junior(2, 60 * DOLLAR);
    run.redeem_senior(1, 80 * DOLLAR + 1, 1);
    run.redeem_senior(1, DOLLAR, VAULT);
    run.transfer(1, VAULT, USD);
    run.transfer_shares(1, 2, 81 * DOLLAR);
    run.transfer_shares(1, 2, 0);
    run.send_xbasket(0, VAULT, DOLLAR);
    run.send_xbasket(0, 1, 4 * DOLLAR + 1);
    run.mint_junior(1, 21 * DOLLAR);
    run.finish(|run| run.trade_or_move(-900, 950))
}

/// A gain accepted while sUSD is only 130% covered stays owed until a deposit pays it.
fn thin_buffer(tally: &mut Tally) -> String {
    let mut run = Run::real(2, [0, 61 * DOLLAR + 7, 25 * DOLLAR + 3], 80 * DOLLAR, tally);
    run.mint_junior(1, 9 * DOLLAR + 1);
    let most = run.most_senior(0);
    run.mint_senior(0, most + 1);
    run.mint_senior(0, most);
    run.equities(450);
    run.sync_epoch();
    run.mint_senior(2, DOLLAR);
    let most = run.most_junior_out(1);
    run.redeem_junior(1, most + 1, 1);
    run.redeem_junior(1, most / 2, 2);
    run.redeem_senior(0, 3 * DOLLAR + 5, 0);
    run.transfer(0, 2, 5 * USD + 1);
    run.mint_junior(2, 4 * DOLLAR + 9);
    let most = run.most_junior_out(1);
    run.redeem_junior(1, most / 3, 1);
    run.mint_junior(2, 9 * DOLLAR);
    run.finish(|run| run.trade_or_move(-300, 600))
}

/// Equities all but vanish, come back in two steps, and end above where they were.
fn crash_and_recovery(tally: &mut Tally) -> String {
    let mut run = Run::real(3, [DOLLAR, 80 * DOLLAR + 3, 30 * DOLLAR], 60 * DOLLAR, tally);
    run.mint_junior(1, 8 * DOLLAR);
    run.mint_senior(0, 9 * DOLLAR);
    run.mint_senior(2, 4 * DOLLAR + 11);
    run.equities(-9_300);
    run.sync_epoch();
    run.redeem_senior(0, 2 * DOLLAR + 1, 0);
    run.transfer(0, 1, USD + 3);
    run.mint_senior(1, DOLLAR);
    run.mint_junior(1, DOLLAR);
    run.redeem_junior(1, DOLLAR, 1);
    for _ in 0..3 {
        run.trade();
    }
    run.equities(12_000);
    run.redeem_senior_amount(2, USD + 1, 0);
    run.transfer_shares(2, 2, DOLLAR);
    run.equities(60_000);
    run.sync_epoch();
    run.equities(9_000);
    run.finish(|run| run.trade_or_move(-800, 900))
}

/// A crash waits in eUSD's breaker while a gain accepted before it is still unpaid.
fn tripped_breaker(tally: &mut Tally) -> String {
    let mut run = Run::real(4, [0, 90 * DOLLAR + 1, 45 * DOLLAR], 50 * DOLLAR, tally);
    run.mint_junior(1, 6 * DOLLAR);
    run.mint_senior(0, 12 * DOLLAR + 5);
    run.mint_senior(2, 7 * DOLLAR);
    run.equities(700);
    assert_eq!(run.quote(-3_000), SyncOutcome::Tripped);
    run.sync_epoch();
    run.mint_senior(0, DOLLAR);
    run.mint_junior(1, DOLLAR);
    run.redeem_junior(1, DOLLAR, 1);
    run.redeem_senior(0, 2 * DOLLAR + 3, 0);
    run.redeem_senior_amount(2, 2 * USD + 1, 1);
    run.transfer(0, 1, USD + 7);
    run.transfer_from(1, 0, 2, USD);
    run.send_xbasket(1, 0, DOLLAR + 1);
    run.redeem_senior_all(2, 2);
    for _ in 0..4 {
        run.trade();
    }
    assert_eq!(run.sync_eusd(CONFIRM_DELAY_SECS), SyncOutcome::Applied);
    run.sync_epoch();
    run.finish(|run| run.trade_or_move(-900, 1_400))
}

/// With a feed gone, eUSD still reprices but is not `Live`, so gains wait.
fn lost_feed(tally: &mut Tally) -> String {
    let seeds = [3 * DOLLAR + 17, 70 * DOLLAR, 40 * DOLLAR + 9];
    let mut run = Run::real(5, seeds, 50 * DOLLAR, tally);
    run.mint_senior(0, 10 * DOLLAR);
    run.mint_junior(1, 5 * DOLLAR + 1);
    run.lose_a_feed();
    run.quote(900);
    run.redeem_senior(0, 3 * DOLLAR + 1, 1);
    run.sync_epoch();
    run.transfer_all_shares(0, 2);
    run.redeem_senior_amount(2, 2 * USD, 2);
    for _ in 0..5 {
        run.trade();
    }
    run.quote(-700);
    run.redeem_senior(2, DOLLAR, 0);
    run.recover();
    run.finish(|run| run.trade_or_move(-900, 950))
}

/// Gains far above what the buffer can pay at once, then everybody leaves.
fn rally_and_exits(tally: &mut Tally) -> String {
    let mut run = Run::real(6, [0, 60 * DOLLAR, 19 * DOLLAR], 40 * DOLLAR, tally);
    run.mint_junior(1, 4 * DOLLAR);
    let most = run.most_senior(0);
    run.mint_senior(0, most);
    run.equities(1_500);
    run.transfer(0, 2, USD + 1);
    run.sync_epoch();
    run.mint_senior(2, 5 * DOLLAR);
    run.mint_junior(2, DOLLAR);
    run.sync_epoch();
    run.equities(40_000);
    run.transfer(0, 1, USD + 3);
    run.redeem_senior_amount(0, USD / 2 + 1, 0);
    run.equities(2_000);
    run.redeem_senior(0, DOLLAR, 0);
    run.redeem_junior(1, 2 * DOLLAR, 0);
    for _ in 0..8 {
        run.trade();
    }
    for u in 0..USERS {
        run.redeem_senior_all(u, u);
        let xbasket = run.now.xbasket[u];
        run.redeem_junior(u, xbasket, u);
    }
    run.finish(|run| run.trade_or_move(-2_000, 3_000))
}

/// Deposits and exits that stop one unit short of a limit, or go one over it.
fn at_the_limits(tally: &mut Tally) -> String {
    let mut run = Run::real(7, [11, 55 * DOLLAR + 1, 30 * DOLLAR + 13], 70 * DOLLAR, tally);
    run.mint_junior(0, 7 * DOLLAR + 3);
    let most = run.most_senior(1);
    run.mint_senior(1, most);
    run.mint_senior(1, 1_300_001);
    run.redeem_junior(0, 1_300_001, 0);
    run.equities(-200);
    run.mint_senior(2, DOLLAR);
    run.redeem_senior(1, 9 * DOLLAR, 1);
    run.equities(650);
    let most = run.most_junior_out(0);
    run.redeem_junior(0, most, 0);
    run.redeem_junior(0, 1_300_001, 0);
    run.mint_junior(2, 1);
    run.redeem_senior(1, 1, 1);
    run.mint_senior(2, 999);
    run.finish(|run| run.trade_or_move(-400, 500))
}

fn storm(tally: &mut Tally) -> String {
    let run = Run::real(8, [0, 61 * DOLLAR + 7, 25 * DOLLAR + 3], 90 * DOLLAR, tally);
    run.finish(|run| match run.rng.below(9) {
        0 => {
            let bps = run.rng.between(-9_600, -7_000) as i32;
            run.equities(bps);
        }
        1 => {
            let bps = run.rng.between(10_000, 120_000) as i32;
            run.equities(bps);
        }
        _ => run.trade_or_move(-1_500, 2_000),
    })
}

/// The collateral drops to nothing, then to a few stroops, and comes back.
fn worthless(tally: &mut Tally) -> String {
    let unit = (USD, DOLLAR);
    let mut run =
        Run::scripted(9, unit, [0, 70 * DOLLAR, 30 * DOLLAR + 1], 50 * DOLLAR, tally);
    run.mint_senior(0, 6 * DOLLAR + 1);
    run.mint_junior(1, 5 * DOLLAR);
    run.price(0, DOLLAR);
    run.sync_epoch();
    run.redeem_senior(0, DOLLAR, 0);
    run.redeem_senior_amount(0, 1, 0);
    run.transfer(0, 1, 1);
    run.transfer_shares(0, 1, 2 * DOLLAR);
    run.mint_junior(1, DOLLAR);
    run.redeem_junior(1, DOLLAR, 1);
    run.mint_senior(1, DOLLAR);
    run.price(1, 7 * DOLLAR);
    run.redeem_senior(0, DOLLAR, 0);
    run.redeem_senior(0, 1, 0);
    run.transfer(0, 1, 1);
    for _ in 0..3 {
        run.trade();
    }
    run.price(6_000_001, DOLLAR);
    run.redeem_senior(0, DOLLAR + 1, 2);
    run.sync_epoch();
    // Exactly what sUSD is owed.
    run.price(run.now.nav, run.now.weusd);
    run.sync_epoch();
    run.mint_junior(1, DOLLAR);
    run.price(12_345_678, DOLLAR - 7);
    run.finish(|run| run.trade_or_scale(&[(9, 10), (11, 10), (1, 2), (2, 1), (103, 100)]))
}

/// One weUSD is worth a stroop or two, so nearly everything rounds.
fn tiny_prices(tally: &mut Tally) -> String {
    let (dollar, raw) = (USD * DOLLAR, DOLLAR);
    let seeds = [0, 60 * dollar + 7, 20 * dollar + 11];
    let mut run = Run::scripted(10, (1, raw), seeds, 50 * dollar, tally);
    run.mint_junior(0, 3 * dollar + 5);
    run.mint_senior(1, 2 * dollar + 3);
    run.mint_senior(1, raw - 1);
    run.mint_junior(1, raw - 1);
    // The mark is a whole number of stroops: below a doubling there is no gain, and a
    // doubling that cannot be paid in full is not paid at all.
    run.price(3, 2 * raw);
    run.sync_epoch();
    run.price(2, raw);
    run.sync_epoch();
    run.mint_senior(2, dollar);
    run.redeem_junior(0, DOLLAR, 0);
    run.mint_junior(2, 45 * dollar);
    run.redeem_senior(1, 1, 1);
    run.redeem_senior(1, 1_000_000, 1);
    run.price(5, raw);
    run.redeem_junior(2, 1, 2);
    run.price(1, 3 * raw);
    run.redeem_senior(1, DOLLAR + 1, 0);
    run.finish(|run| {
        if run.rng.below(6) > 0 {
            return run.trade();
        }
        let price = (run.rng.between(1, 9), run.rng.between(raw / 2, 3 * raw));
        run.price(price.0, price.1);
    })
}

/// Shares close to `i128::MAX`, so that some calls overflow. The model does not cover those.
fn huge_amounts(tally: &mut Tally) -> String {
    let unit = DOLLAR * 1_000_000;
    let price = (USD * 1_000_000_000_000_000_000, DOLLAR);
    let mut run = Run::scripted(11, price, [5, 6 * unit + 1, 3 * unit], 30 * unit, tally);
    run.mint_junior(0, 9 * unit + 7);
    run.mint_senior(1, 8 * unit + 3);
    run.price(price.0 / 7 * 9, DOLLAR - 1);
    run.sync_epoch();
    run.redeem_senior_amount(1, run.now.shown[1] / 3, 1);
    run.redeem_junior(0, run.now.xbasket[0] / 5, 2);
    run.mint_senior(1, 9 * unit);
    run.wrap(2, 4_000 * unit);
    run.mint_junior(2, 3_900 * unit);
    run.mint_junior(2, 60 * unit);
    run.price(price.0 / 3, DOLLAR);
    run.redeem_senior(1, unit, 0);
    run.finish(|run| run.trade_or_scale(&[(1, 9), (10, 9), (3, 1), (97, 100), (40, 1)]))
}

/// One raw weUSD is worth so much that a rise can earn sUSD less than a stroop.
fn wild_prices(tally: &mut Tally) -> String {
    let price = 100_000 * USD;
    let dollar = USD * DOLLAR / price;
    let seeds = [dollar / 3, 58 * dollar, 18 * dollar];
    let mut run = Run::scripted(12, (price, DOLLAR), seeds, 90 * dollar, tally);
    // The buffer has room for one stroop of the gain, and that rounds down to none.
    let total = (run.now.nav + 1) * 27 / 20 + 1;
    run.price(total * DOLLAR / run.now.weusd + 1, DOLLAR);
    run.sync_epoch();
    run.redeem_senior(0, 1, 0);
    for (u, part) in [(0, 9), (1, 7), (2, 11), (1, 13)] {
        run.mint_junior(u, dollar / part);
    }
    let factors = [
        (1, 1_000),
        (1, 10),
        (2, 3),
        (99, 100),
        (101, 100),
        (13, 10),
        (3, 1),
        (10, 1),
        (1_000, 1),
    ];
    run.finish(|run| run.trade_or_scale(&factors))
}

/// The buffer is spent down to 130% before each rise, so gains are cut, deferred and released.
fn squeezed(tally: &mut Tally) -> String {
    let seeds = [0, 52 * DOLLAR + 3, 24 * DOLLAR];
    let mut run = Run::scripted(13, (USD, DOLLAR), seeds, 300 * DOLLAR, tally);
    run.mint_junior(1, 9 * DOLLAR + 1);
    run.finish(|run| {
        let most = run.most_senior(0);
        if most > DOLLAR {
            let weusd = most - run.rng.between(0, most / 20);
            run.mint_senior(0, weusd);
        }
        let Collateral::Scripted(_, (usd, raw)) = run.collateral else { unreachable!() };
        let bps = run.rng.between(10_250, 11_000);
        run.price(usd * bps / 10_000, raw);
        let some = run.rng.between(DOLLAR, 9 * DOLLAR);
        match run.rng.below(5) {
            0 | 1 => {
                run.sync_epoch();
            }
            2 => {
                run.mint_junior(1, some);
            }
            3 => {
                run.redeem_senior(0, some, 2);
            }
            _ => run.trade(),
        }
        let most = run.most_junior_out(1);
        if most > 0 {
            let xbasket = run.rng.part(most);
            run.redeem_junior(1, xbasket, 1);
        }
        run.trade();
    })
}

/// Feeds fail and return, and the breaker trips, in the middle of everything else.
fn interrupted(tally: &mut Tally) -> String {
    let mut run = Run::real(14, [1, 77 * DOLLAR, 33 * DOLLAR + 5], 60 * DOLLAR, tally);
    run.mint_senior(0, 6 * DOLLAR + 5);
    run.mint_junior(1, 6 * DOLLAR);
    run.finish(|run| match (run.rng.below(9), run.now.live) {
        (0, true) => run.lose_a_feed(),
        (0 | 1, false) => run.recover(),
        (1 | 2, _) => {
            let bps = run.rng.between(-1_300, 1_500) as i32;
            run.quote(bps);
        }
        _ => run.trade(),
    })
}

/// The state `initialize` leaves behind, at other seeds, prices and donations.
fn launches() -> V<String> {
    let mut tally = Tally::new();
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    let mut launches = V::new();
    // $50 of senior at a ratio of 130%, the least that `initialize` accepts.
    let world = Collateral::Scripted(ScriptedWorld::new(USD, DOLLAR), (USD, DOLLAR));
    launches.push(Run::start(world, 1, [0, 50 * DOLLAR, 15 * DOLLAR], 0, &mut tally).launch);
    for bps in [-900, 0, 350, 950] {
        let world = World::build(demo_basket(), Wasm::None);
        world.shock_equities(bps);
        world.settle();
        let senior = rng.between(53 * DOLLAR, 400 * DOLLAR);
        let junior = senior * rng.between(31, 90) / 100;
        let before = if bps == 0 { 0 } else { rng.between(1, 30 * DOLLAR) };
        let seeds = [before, senior, junior];
        launches.push(Run::start(Collateral::Real(world), 1, seeds, 0, &mut tally).launch);
    }
    for _ in 0..7 {
        let price = (rng.between(1, 1_000 * USD), rng.between(DOLLAR / 1_000, DOLLAR));
        let senior = 51 * USD * price.1 / price.0 + rng.between(1, 1_000_000_000);
        let junior = senior * rng.between(31, 300) / 100 + 1;
        let before = rng.between(0, 2) * rng.between(1, senior);
        let world = Collateral::Scripted(ScriptedWorld::new(price.0, price.1), price);
        let wallet = rng.between(0, DOLLAR);
        launches.push(Run::start(world, 1, [before, senior, junior], wallet, &mut tally).launch);
    }
    launches
}

#[test]
fn record() {
    let Ok(path) = std::env::var("LEAN_TRANCHE_OUT") else { return };
    let mut tally = Tally::new();
    let runs: V<String> = [
        everyday,
        thin_buffer,
        crash_and_recovery,
        tripped_breaker,
        lost_feed,
        rally_and_exits,
        at_the_limits,
        storm,
        worthless,
        tiny_prices,
        huge_amounts,
        wild_prices,
        squeezed,
        interrupted,
    ]
    .map(|run| run(&mut tally))
    .into();
    std::fs::write(path, runs.join(",\n")).unwrap();

    for (what, times) in &tally {
        println!("{times:5}  {what}");
    }
    let missing: V<_> = REQUIRED.iter().filter(|what| !tally.contains_key(**what)).collect();
    assert!(missing.is_empty(), "never happened: {missing:?}");

    let path = std::env::var("LEAN_LAUNCH_OUT").unwrap();
    let launches: V<String> = launches().into_iter().map(|launch| format!("  {launch}")).collect();
    std::fs::write(path, launches.join(",\n")).unwrap();
}

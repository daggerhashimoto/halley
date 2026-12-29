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
    "mint_senior: the most that leaves 135%",
    "redeem_junior: the most that leaves 135%",
    "mint_senior: refused one unit past 135%",
    "redeem_junior: refused one unit past 135%",
    "redeem_junior: refused for a fraction of a stroop",
    "mint_senior: refused between 130% and 135%",
    "redeem_junior: refused between 130% and 135%",
    "gain paid in full by a trade",
    "gain paid in full by an epoch",
    "rise at exactly 135% paid by a trade",
    "rise at exactly 135% paid by an epoch",
    "last step of a rise left unpaid by a trade",
    "last step of a rise left unpaid by an epoch",
    "paid up to the last step",
    "mint_senior: refused for the last step of a rise",
    "gain cut to the buffer by a trade",
    "gain cut to the buffer by an epoch",
    "gain released by a deposit",
    "xBASKET bought with a gain unpaid, which its price leaves out",
    "gain kept through an outage",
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
    "transfer_all_shares: InvalidAmount",
    "redeem_senior_amount: InsufficientBalance",
    "transfer: InsufficientBalance",
    "transfer_from: InsufficientBalance",
    "redeem_senior: InvalidRecipient",
    "redeem_senior_amount: InvalidRecipient",
    "redeem_junior: InvalidRecipient",
    "transfer: InvalidRecipient",
    "xbasket.transfer: InvalidRecipient",
    "xbasket.transfer: InsufficientBalance",
    "weusd.transfer: InsufficientBalance",
    "unwrap: InsufficientBalance",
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
    /// sUSD's unpaid gain, in whole stroops.
    fn unpaid(&self) -> BigInt {
        BigInt::from(self.nav) * (self.rate - self.mark).max(0) * 6_000 / (self.mark * 10_000)
    }
    fn owed(&self) -> bool {
        self.unpaid() > BigInt::from(0)
    }
    /// Whether the collateral is 135% of sUSD's claim, to the stroop.
    fn at_135(&self) -> bool {
        let spare = BigInt::from(self.total) * 20 - BigInt::from(self.nav) * 27;
        spare >= BigInt::from(0) && spare < BigInt::from(20)
    }
    /// Whether just the last step of a rise is unpaid. A price of a few steps does not count.
    fn owes_last_step(&self) -> bool {
        self.mark >= 1_000 && self.rate == self.mark + 1 && self.owed()
    }
    /// Whether part of the gain can be paid, but that part is less than a stroop.
    fn rounds_to_nothing(&self) -> bool {
        let (unpaid, rise) = (self.unpaid(), BigInt::from(self.rate - self.mark));
        let room = BigInt::from(self.total) * 20 / 27 - self.nav;
        if room <= BigInt::from(0) || unpaid <= room {
            return false;
        }
        let part = rise * room / unpaid;
        part > BigInt::from(0) && part * self.nav * 6_000 < BigInt::from(self.mark) * 10_000
    }
    fn usd(&self, weusd: i128) -> BigInt {
        BigInt::from(weusd) * self.eusd.0 / self.eusd.1
    }
    /// Whether `redeem_junior` would leave 135%, were the collateral reduced by the value of what
    /// is paid. The contract values the weUSD that remains, which can be a stroop less.
    fn covered_by_difference(&self, xbasket: i128) -> bool {
        let (total, claim) = (BigInt::from(self.total), self.unpaid() + self.nav);
        if total <= claim {
            return false;
        }
        let out = (&total - &claim) * xbasket / self.supply * self.weusd / self.total;
        (total - out * self.eusd.0 / self.eusd.1) * 20 >= claim * 27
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
    /// sUSD's claim and the price of one weUSD at launch.
    opening: (i128, i128),
    /// The vault's collateral and sUSD's claim, if the price last rose from a ratio of 135%.
    rose_at_135: Option<(i128, i128)>,
    /// Whether a gain has been waiting for eUSD to be `Live`.
    waited: bool,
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
            opening: (now.nav, now.rate),
            now,
            rose_at_135: None,
            waited: false,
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
        if name.starts_with("transfer") {
            return true;
        }
        let by = if name == "sync_epoch" { "an epoch" } else { "a trade" };
        if now.mark != before.mark {
            if now.owed() {
                self.count(format!("gain cut to the buffer by {by}"));
            } else {
                self.count(format!("gain paid in full by {by}"));
                if self.rose_at_135 == Some((before.weusd, before.nav)) {
                    self.count(format!("rise at exactly 135% paid by {by}"));
                }
            }
            if self.waited {
                self.count("gain kept through an outage");
            }
        }
        self.waited = !now.live && now.owed();
        if now.live {
            if now.owes_last_step() {
                self.count(format!("last step of a rise left unpaid by {by}"));
            }
            // Under the conditions of `no_gain_is_held_back`, sUSD is owed at most the last step.
            let (nav, price) = self.opening;
            if price >= 2 && 3 * before.mark + CALLS as i128 + 1_000 <= nav {
                assert!(now.rate <= now.mark + 1, "{name} held back a gain");
                self.count("paid up to the last step");
            }
        }
        true
    }

    /// The vault as it is once it has paid sUSD what it can.
    fn settled(&self) -> Obs {
        let mut settled = self.now.clone();
        if let Ok(next) = flat(self.vault.try_preview_sync_epoch()) {
            (settled.nav, settled.mark) = (next.senior_nav_usd, next.hwm_rate);
        }
        settled
    }

    /// Notes a refusal for the ratio, and returns whether `amount` is the most it allows. `left` is
    /// the collateral and sUSD's claim that the call would leave.
    fn note_the_limit(
        &mut self,
        name: &str,
        amount: i128,
        preview: impl Fn(&Self, i128) -> Result<i128, Failure>,
        left: impl Fn(&Obs) -> (BigInt, BigInt),
    ) -> bool {
        let too_low = |result| result == Err(Failure::Code(21));
        if preview(self, amount).is_ok() {
            return too_low(preview(self, amount.saturating_add(1)));
        }
        if too_low(preview(self, amount)) {
            if preview(self, amount - 1).is_ok() {
                self.count(format!("{name}: refused one unit past 135%"));
            }
            let (total, claim) = left(&self.settled());
            if total * 10 >= claim * 13 {
                self.count(format!("{name}: refused between 130% and 135%"));
            }
        }
        false
    }

    // ---- The vault ----

    fn mint_senior(&mut self, u: usize, weusd: i128) -> bool {
        let most = self.note_the_limit(
            "mint_senior",
            weusd,
            |run, weusd| flat(run.vault.try_preview_mint_senior(&weusd)),
            |now| (now.usd(weusd) + now.total, now.usd(weusd) + now.nav),
        );
        if self.settled().owes_last_step() {
            let refused = flat(self.vault.try_preview_mint_senior(&weusd));
            if refused == Err(Failure::Code(29)) {
                self.count("mint_senior: refused for the last step of a rise");
            }
        }
        let result = flat(self.vault.try_mint_senior(&self.who[u], &weusd, &0));
        let call = format!(".op (.mintSenior {u} {weusd})");
        let accepted = self.vault_call("mint_senior", call, result, Some(weusd), returned);
        if accepted && most {
            self.count("mint_senior: the most that leaves 135%");
        }
        accepted
    }

    fn mint_junior(&mut self, u: usize, weusd: i128) -> bool {
        let stuck = self.now.owed()
            && flat(self.vault.try_preview_sync_epoch())
                .is_ok_and(|next| next.outcome == EpochOutcome::Buffered);
        let before = self.now.clone();
        let result = flat(self.vault.try_mint_junior(&self.who[u], &weusd, &0));
        let call = format!(".op (.mintJunior {u} {weusd})");
        let accepted = self.vault_call("mint_junior", call, result, Some(weusd), returned);
        if stuck && self.now.mark != before.mark {
            self.count("gain released by a deposit");
        }
        if accepted && self.now.mark == before.mark && self.now.owed() {
            let bought = |junior: &BigInt| before.usd(weusd) * before.supply / junior;
            let junior = BigInt::from(before.junior);
            let net = &junior - before.unpaid();
            if net > BigInt::from(0) && bought(&net) != bought(&junior) {
                self.count("xBASKET bought with a gain unpaid, which its price leaves out");
            }
        }
        accepted
    }

    fn redeem_junior(&mut self, u: usize, xbasket: i128, to: usize) -> bool {
        let most = self.note_the_limit(
            "redeem_junior",
            xbasket,
            |run, xbasket| flat(run.vault.try_preview_redeem_junior(&xbasket)),
            |now| {
                let claim = now.unpaid() + now.nav;
                let paid = (BigInt::from(now.total) - &claim) * xbasket / now.supply;
                (BigInt::from(now.total) - paid, claim)
            },
        );
        let by_difference = self.settled().covered_by_difference(xbasket);
        let (user, to_) = (&self.who[u], &self.who[to]);
        let result = flat(self.vault.try_redeem_junior(user, &xbasket, to_, &0));
        if result == Err(Failure::Code(21)) && by_difference {
            self.count("redeem_junior: refused for a fraction of a stroop");
        }
        let call = format!(".op (.redeemJunior {u} {xbasket} {to})");
        let accepted = self.vault_call("redeem_junior", call, result, None, returned);
        if accepted {
            self.paid(u, to);
            if most {
                self.count("redeem_junior: the most that leaves 135%");
            }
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
                if self.now.rounds_to_nothing() {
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
        let rose = before.at_135() && !before.owed() && after.owed();
        self.rose_at_135 = rose.then_some((after.weusd, after.nav));
        self.waited &= after.owed();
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
        let nav = self.settled().nav;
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
    let susd = users(&|user| vault.shares_of(user));
    let junior = users(&|user| xbasket.balance(user));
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
    let mut run = Run::real(109, [0, 100 * DOLLAR, 50 * DOLLAR], 100 * DOLLAR, tally);
    run.mint_junior(0, 20 * DOLLAR);
    // To 135% without a stroop to spare. The same again by a redemption, after one to 132%.
    run.mint_senior(1, 100 * DOLLAR);
    run.mint_junior(2, 7 * DOLLAR);
    run.redeem_junior(0, 7 * DOLLAR, VAULT);
    run.redeem_junior(0, 13 * DOLLAR, 0);
    run.redeem_junior(0, 7 * DOLLAR, 0);
    run.mint_junior(2, 60 * DOLLAR);
    run.redeem_senior(1, 100 * DOLLAR + 1, 1);
    run.redeem_senior(1, DOLLAR, VAULT);
    run.redeem_senior_amount(1, USD, VAULT);
    run.transfer_all_shares(0, 1);
    run.transfer(1, VAULT, USD);
    run.transfer_shares(1, 2, 101 * DOLLAR);
    run.transfer_shares(1, 2, 0);
    run.send_xbasket(0, VAULT, DOLLAR);
    run.send_xbasket(0, 1, 13 * DOLLAR + 1);
    run.mint_junior(1, 21 * DOLLAR);
    run.unwrap(1, 100 * DOLLAR);
    run.finish(|run| run.trade_or_move(-900, 950))
}

/// Minting a dust of eUSD raises the price of one weUSD by a fraction of its smallest step. sUSD is
/// kept exactly 135% covered, so the step these add up to stays unpaid until a deposit.
fn thin_buffer(tally: &mut Tally) -> String {
    let mut run = Run::real(2, [0, 61 * DOLLAR + 7, 25 * DOLLAR + 3], 80 * DOLLAR, tally);
    run.outsider_mints(900 * DOLLAR);
    run.mint_junior(1, 9 * DOLLAR + 1);
    let most = run.most_senior(0);
    run.mint_senior(0, most + 1);
    run.mint_senior(0, most);
    while run.now.rate == run.now.mark {
        run.outsider_mints(1);
        let most = run.most_senior(0);
        if most > 0 {
            run.mint_senior(0, most);
        }
    }
    run.sync_epoch();
    run.mint_senior(2, DOLLAR / 1_000_000);
    run.redeem_junior(1, 2 * DOLLAR, 1);
    run.redeem_senior(0, 1_000_000, 0);
    run.transfer(0, 2, 5 * USD + 1);
    run.mint_junior(2, 4 * DOLLAR + 9);
    run.equities(450);
    let most = run.most_junior_out(1);
    run.redeem_junior(1, most + 1, 1);
    run.redeem_junior(1, most, 2);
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
    run.quote(-300);
    run.redeem_senior_all(2, 0);
    run.recover();
    run.sync_epoch();
    run.finish(|run| run.trade_or_move(-900, 950))
}

/// A gain as large as sUSD's whole claim, paid at once, then everybody leaves.
fn rally_and_exits(tally: &mut Tally) -> String {
    let mut run = Run::real(6, [0, 60 * DOLLAR, 22 * DOLLAR], 40 * DOLLAR, tally);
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

/// Trades to exactly 135% and one unit past it, and rises and falls that start there.
fn at_the_limits(tally: &mut Tally) -> String {
    let mut run = Run::real(7, [11, 55 * DOLLAR + 1, 30 * DOLLAR + 13], 70 * DOLLAR, tally);
    run.mint_junior(0, 7 * DOLLAR + 3);
    let most = run.most_senior(1);
    run.mint_senior(1, most + 1);
    run.mint_senior(1, most);
    run.redeem_junior(0, 1_300_001, 0);
    // The smallest rise there is, and a larger one.
    run.equities(1);
    run.sync_epoch();
    let most = run.most_junior_out(0);
    run.redeem_junior(0, most + 1, 0);
    run.redeem_junior(0, most, 0);
    run.equities(400);
    run.redeem_senior(1, 9 * DOLLAR, 1);
    let most = run.most_junior_out(0);
    run.redeem_junior(0, most, 0);
    // Any fall from there locks xBASKET, but not sUSD.
    run.equities(-100);
    run.redeem_junior(0, DOLLAR, 0);
    run.mint_senior(2, DOLLAR);
    run.redeem_senior(1, 2 * DOLLAR, 1);
    run.equities(650);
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
    let seeds = [0, 60 * dollar + 7, 22 * dollar + 11];
    let mut run = Run::scripted(10, (1, raw), seeds, 50 * dollar, tally);
    run.mint_junior(0, 3 * dollar + 5);
    run.mint_senior(1, 2 * dollar + 3);
    run.mint_senior(1, raw - 1);
    run.mint_junior(1, raw - 1);
    // The mark is a whole number of stroops, so a price just under two counts as one. The step from
    // there to two counts as a doubling, which the collateral cannot pay for.
    run.price(199, 100 * raw);
    run.mint_senior(1, 47 * dollar);
    run.price(2, raw);
    run.sync_epoch();
    run.mint_senior(2, dollar);
    run.redeem_junior(0, DOLLAR, 0);
    run.mint_junior(2, 45 * dollar);
    // From just under three to ten, it can pay for all but the last step.
    run.price(299, 100 * raw);
    let most = run.most_junior_out(2);
    run.redeem_junior(2, most, 2);
    run.price(10, raw);
    run.redeem_junior(2, DOLLAR, 2);
    run.redeem_senior(1, 1, 1);
    run.redeem_senior(1, 1_000_000, 1);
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
    let seeds = [dollar / 3, 58 * dollar, 27 * dollar + 7];
    let mut run = Run::scripted(12, (price, DOLLAR), seeds, 90 * dollar, tally);
    // One rise earns sUSD just under a stroop. Its collateral is then spent down to 135%, and the
    // next rise earns the second stroop.
    let two_rises = |run: &mut Run| {
        let earns = |now: &Obs, stroops: i128| {
            now.mark + (now.mark * stroops * 5 - 1) / (now.nav * 3) + 1
        };
        run.price(earns(&run.now, 1) - 1, DOLLAR);
        let most = run.most_senior(0);
        run.mint_senior(0, most);
        run.price(earns(&run.now, 2), DOLLAR);
    };
    two_rises(&mut run);
    // There is room for one stroop, which rounds down to none.
    run.sync_epoch();
    run.redeem_senior(0, 1, 0);
    for (u, weusd) in [(0, dollar / 9), (1, dollar / 7), (2, dollar / 11), (2, 23 * dollar)] {
        run.mint_junior(u, weusd);
    }
    two_rises(&mut run);
    // A deposit of 1.9 stroops counts as one, and two would release the gain. The fractions of a
    // stroop in the collateral and in the deposit are not added up.
    run.mint_junior(1, 19);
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

/// One weUSD is worth $1 and a fraction of a stroop, which the mark leaves out. The collateral is
/// spent down to 135% of sUSD just before the next step, so that step is cut, deferred, released.
fn squeezed(tally: &mut Tally) -> String {
    let seeds = [0, 52 * DOLLAR + 3, 24 * DOLLAR];
    let per_raw = 1_000 * DOLLAR;
    let mut run =
        Run::scripted(41, (1_000 * USD + 950, per_raw), seeds, 300 * DOLLAR, tally);
    run.mint_junior(1, 9 * DOLLAR + 1);
    let most = run.most_senior(0);
    run.mint_senior(0, most + 1);
    run.mint_senior(0, most);
    run.price(1_000 * (USD + 1), per_raw);
    run.sync_epoch();
    run.mint_senior(2, DOLLAR / 1_000_000);
    run.redeem_junior(1, 1_300_001, 1);
    // Nine stroops release nothing, but buy a little less than if the unpaid gain were deducted.
    run.mint_junior(2, 9 * DOLLAR / USD);
    // Room for one step of two, paid by an epoch.
    run.price(1_000 * (USD + 2), per_raw);
    run.sync_epoch();
    run.mint_senior(2, DOLLAR);
    run.mint_junior(1, 2 * DOLLAR);
    // The same again, paid by a trade.
    run.price(1_000 * (USD + 2) + 900, per_raw);
    let most = run.most_senior(0);
    run.mint_senior(0, most);
    run.price(1_000 * (USD + 4), per_raw);
    run.redeem_senior(0, 1_000_000, 0);
    run.finish(|run| {
        let richest = (0..USERS).max_by_key(|&u| run.now.wallet[u]).unwrap();
        let most = run.most_senior(richest);
        if most > 0 {
            run.mint_senior(richest, most);
        }
        let steps = run.now.rate + run.rng.between(1, 3);
        let thousandths = [0, run.rng.between(500, 999)][run.rng.below(2)];
        run.price(1_000 * steps + thousandths, per_raw);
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
            let over = i128::from(run.rng.below(3) == 0);
            run.redeem_junior(1, most + over, 1);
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
    // $50 of senior at a ratio of 135%, the least that `initialize` accepts.
    let world = ScriptedWorld::new(USD, DOLLAR);
    world.weusd.faucet(&world.admin, &(100 * DOLLAR));
    for junior in [15 * DOLLAR, 17 * DOLLAR, 35 * DOLLAR / 2 - 1_000_000] {
        let refused = flat(world.vault.try_initialize(&(50 * DOLLAR), &junior));
        assert_eq!(refused, Err(Failure::Code(21)));
    }
    let world = Collateral::Scripted(ScriptedWorld::new(USD, DOLLAR), (USD, DOLLAR));
    launches.push(Run::start(world, 1, [0, 50 * DOLLAR, 35 * DOLLAR / 2], 0, &mut tally).launch);
    for bps in [-900, 0, 350, 950] {
        let world = World::build(demo_basket(), Wasm::None);
        world.shock_equities(bps);
        world.settle();
        let senior = rng.between(53 * DOLLAR, 400 * DOLLAR);
        let junior = senior * rng.between(36, 90) / 100;
        let before = if bps == 0 { 0 } else { rng.between(1, 30 * DOLLAR) };
        let seeds = [before, senior, junior];
        launches.push(Run::start(Collateral::Real(world), 1, seeds, 0, &mut tally).launch);
    }
    for _ in 0..7 {
        let price = (rng.between(1, 1_000 * USD), rng.between(DOLLAR / 1_000, DOLLAR));
        let senior = 51 * USD * price.1 / price.0 + rng.between(1, 1_000_000_000);
        let junior = senior * rng.between(36, 300) / 100 + 1;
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

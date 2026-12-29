//! Randomized sequences checked against an independent `BigInt` model.
//!
//! The model restates both tranches' accounting from scratch and predicts every
//! output, balance and refusal. It shares no code with the contract. eUSD's NAV
//! and share count are its only outside inputs.

use num_bigint::BigInt;
use proptest::prelude::*;
use soroban_sdk::Address;
use std::vec::Vec as StdVec;

use super::common::*;
use super::scripted::ScriptedWorld;
use crate::{EpochOutcome, TrancheState, ValuationStatus};

const USERS: usize = 3;
/// The collateral, in percent of sUSD's claim, that trades and payments must leave.
const LIMIT_PERCENT: i128 = 135;

fn floor_div(a: i128, b: i128, denominator: i128) -> i128 {
    i128::try_from(BigInt::from(a) * b / denominator).unwrap()
}

fn ceil_div(a: i128, b: i128, denominator: i128) -> i128 {
    let numerator = BigInt::from(a) * b;
    let quotient: BigInt = (numerator + denominator - 1) / denominator;
    i128::try_from(quotient).unwrap()
}

/// `permille` thousandths of `total`.
fn portion(total: i128, permille: u32) -> i128 {
    floor_div(total, permille.into(), 1_000)
}

fn positive(amount: i128) -> Option<i128> {
    (amount > 0).then_some(amount)
}

#[derive(Clone, Debug)]
struct Model {
    /// eUSD's NAV and share count.
    eusd: (i128, i128),
    /// weUSD held by the vault.
    collateral: i128,
    senior_nav: i128,
    high_water: i128,
    locked_senior: i128,
    locked_junior: i128,
    senior: [i128; USERS],
    junior: [i128; USERS],
    wallets: [i128; USERS],
}

impl Model {
    fn usd(&self, weusd: i128) -> i128 {
        floor_div(weusd, self.eusd.0, self.eusd.1)
    }

    fn total_nav(&self) -> i128 {
        self.usd(self.collateral)
    }

    fn junior_nav(&self) -> i128 {
        (self.total_nav() - self.senior_nav).max(0)
    }

    fn senior_worth(&self) -> i128 {
        self.total_nav().min(self.senior_nav)
    }

    fn senior_supply(&self) -> i128 {
        self.locked_senior + self.senior.iter().sum::<i128>()
    }

    fn junior_supply(&self) -> i128 {
        self.locked_junior + self.junior.iter().sum::<i128>()
    }

    fn displayed(&self, shares: i128) -> i128 {
        floor_div(shares, self.senior_worth(), self.senior_supply())
    }

    fn shares_for(&self, user: usize, amount: i128) -> i128 {
        if amount == self.displayed(self.senior[user]) {
            self.senior[user]
        } else {
            ceil_div(amount, self.senior_supply(), self.senior_worth())
        }
    }

    fn is_covered(nav: i128, senior: i128) -> bool {
        BigInt::from(nav) * 100 >= BigInt::from(senior) * LIMIT_PERCENT
    }

    fn mint_senior(&mut self, user: usize, weusd: i128) -> Option<i128> {
        let usd = positive(self.usd(weusd))?;
        if self.senior_nav == 0
            || self.owed_to_senior(self.usd(DOLLAR)) > 0
            || !Self::is_covered(self.total_nav() + usd, self.senior_nav + usd)
        {
            return None;
        }
        let shares = positive(floor_div(usd, self.senior_supply(), self.senior_nav))?;
        self.deposit(user, weusd);
        self.senior_nav += usd;
        self.senior[user] += shares;
        Some(shares)
    }

    fn redeem_senior(&mut self, user: usize, shares: i128) -> Option<i128> {
        positive(self.senior_worth())?;
        let usd = self.displayed(shares);
        let weusd = positive(floor_div(self.collateral, usd, self.total_nav()))?;
        self.senior_nav -= ceil_div(self.senior_nav, shares, self.senior_supply());
        self.senior[user] -= shares;
        self.withdraw(user, weusd);
        Some(weusd)
    }

    fn mint_junior(&mut self, user: usize, weusd: i128) -> Option<i128> {
        let usd = positive(self.usd(weusd))?;
        let junior_nav = positive(self.junior_nav())?;
        let xbasket = positive(floor_div(usd, self.junior_supply(), junior_nav))?;
        self.deposit(user, weusd);
        self.junior[user] += xbasket;
        Some(xbasket)
    }

    fn redeem_junior(&mut self, user: usize, xbasket: i128) -> Option<i128> {
        let senior_claim = self.senior_nav + self.owed_to_senior(self.usd(DOLLAR));
        let junior_nav = positive(self.total_nav() - senior_claim)?;
        let usd = floor_div(junior_nav, xbasket, self.junior_supply());
        let weusd = positive(floor_div(self.collateral, usd, self.total_nav()))?;
        if !Self::is_covered(self.usd(self.collateral - weusd), senior_claim) {
            return None;
        }
        self.junior[user] -= xbasket;
        self.withdraw(user, weusd);
        Some(weusd)
    }

    /// 60% of what sUSD's NAV gained between the high-water mark and `rate`.
    fn owed_to_senior(&self, rate: i128) -> i128 {
        let rise = (rate - self.high_water).max(0);
        let gain = BigInt::from(self.senior_nav) * rise * 60;
        i128::try_from(gain / (BigInt::from(self.high_water) * 100)).unwrap()
    }

    /// Pays sUSD as much as leaves it covered once `incoming` USD arrives.
    fn pay_senior(&mut self, incoming: i128) -> bool {
        let rate = self.usd(DOLLAR);
        let owed = self.owed_to_senior(rate);
        let room = floor_div(self.total_nav() + incoming, 100, LIMIT_PERCENT) - self.senior_nav;
        if owed == 0 || room <= 0 {
            return false;
        }
        let mark = if owed <= room {
            rate
        } else {
            self.high_water + floor_div(rate - self.high_water, room, owed)
        };
        let paid = self.owed_to_senior(mark);
        assert!(paid <= room);
        if paid > 0 {
            self.senior_nav += paid;
            self.high_water = mark;
        }
        paid > 0
    }

    /// The pool as a trade finds it, with gains paid.
    fn settled(&self, incoming: i128) -> Self {
        let mut settled = self.clone();
        settled.pay_senior(incoming);
        settled
    }

    /// Runs `trade` on the settled pool; a refused trade leaves no trace.
    fn trade(
        &mut self,
        incoming: i128,
        trade: impl FnOnce(&mut Self) -> Option<i128>,
    ) -> Option<i128> {
        let before = self.settled(incoming);
        let mut after = before.clone();
        let output = trade(&mut after)?;
        assert_no_dilution(&before, &after);
        *self = after;
        Some(output)
    }

    fn sync_epoch(&mut self) -> EpochOutcome {
        let nav = self.total_nav();
        if nav < self.senior_nav {
            EpochOutcome::Shortfall
        } else if self.pay_senior(0) {
            EpochOutcome::PositiveRebase
        } else {
            EpochOutcome::Buffered
        }
    }

    fn deposit(&mut self, user: usize, weusd: i128) {
        self.wallets[user] -= weusd;
        self.collateral += weusd;
    }

    fn withdraw(&mut self, user: usize, weusd: i128) {
        assert!(weusd <= self.collateral);
        self.collateral -= weusd;
        self.wallets[user] += weusd;
    }
}

#[derive(Clone, Debug)]
enum Op {
    MintSenior {
        user: usize,
        weusd: i128,
    },
    RedeemSenior {
        user: usize,
        permille: u32,
    },
    RedeemSeniorAmount {
        user: usize,
        permille: u32,
    },
    MintJunior {
        user: usize,
        weusd: i128,
    },
    RedeemJunior {
        user: usize,
        permille: u32,
    },
    TransferSenior {
        from: usize,
        to: usize,
        permille: u32,
    },
    TransferSeniorShares {
        from: usize,
        to: usize,
        permille: u32,
    },
    TransferJunior {
        from: usize,
        to: usize,
        permille: u32,
    },
    Donate {
        user: usize,
        weusd: i128,
    },
    MoveEquities {
        bps: i32,
    },
    SyncEpoch,
}

fn ops() -> impl Strategy<Value = Op> {
    let user = 0..USERS;
    // Weighted towards "everything", where dust and exact-max bugs live.
    let permille = prop_oneof![3 => 1u32..1_000, 2 => Just(1_000u32)];
    let up_to = |most: i128| {
        let weusd = prop_oneof![5 => 1..most, 1 => 1i128..3_000_000];
        (0..USERS, weusd)
    };
    let part = (user.clone(), permille.clone());
    let between = (user.clone(), user, permille);
    prop_oneof![
        5 => up_to(60 * DOLLAR).prop_map(|(user, weusd)| Op::MintSenior { user, weusd }),
        3 => part.clone().prop_map(|(user, permille)| Op::RedeemSenior { user, permille }),
        3 => part.clone().prop_map(|(user, permille)| Op::RedeemSeniorAmount { user, permille }),
        4 => up_to(15 * DOLLAR).prop_map(|(user, weusd)| Op::MintJunior { user, weusd }),
        3 => part.prop_map(|(user, permille)| Op::RedeemJunior { user, permille }),
        1 => between.clone()
            .prop_map(|(from, to, permille)| Op::TransferSenior { from, to, permille }),
        1 => between.clone()
            .prop_map(|(from, to, permille)| Op::TransferSeniorShares { from, to, permille }),
        1 => between
            .prop_map(|(from, to, permille)| Op::TransferJunior { from, to, permille }),
        1 => up_to(5 * DOLLAR).prop_map(|(user, weusd)| Op::Donate { user, weusd }),
        // Everyday moves, crashes deep enough to wipe junior out, and recoveries.
        5 => prop_oneof![
            4 => -1_500i32..2_000,
            2 => -9_600i32..-7_000,
            2 => 10_000i32..120_000,
        ].prop_map(|bps| Op::MoveEquities { bps }),
        4 => Just(Op::SyncEpoch),
    ]
}

struct Harness {
    world: World,
    users: StdVec<Address>,
    model: Model,
    /// The oracle's cumulative equity factor, which it keeps within bounds.
    equity_factor: i128,
    total_weusd: i128,
}

impl Harness {
    fn new() -> Self {
        let world = World::build(demo_basket(), Wasm::None);
        // A thin buffer, so that sequences reach the ratio limits and insolvency.
        world.seed(61 * DOLLAR + 7, 25 * DOLLAR + 3);
        // eUSD rounds in its holders' favor, so funding users moves its rate a bit.
        let eusd = (world.eusd.total_supply(), world.eusd.total_shares());
        let high_water = floor_div(DOLLAR, eusd.0, eusd.1);
        let wallet = 400 * DOLLAR;
        let users: StdVec<_> = (0..USERS).map(|_| world.funded_user(wallet)).collect();
        let locked_senior = world.vault.locked_seed_shares();
        let locked_junior = world.xbasket.balance(&world.vault.address);
        let collateral = 86 * DOLLAR + 10;
        let model = Model {
            eusd: (world.eusd.total_supply(), world.eusd.total_shares()),
            collateral,
            senior_nav: locked_senior / 1_000_000,
            high_water,
            locked_senior,
            locked_junior,
            senior: [0; USERS],
            junior: [0; USERS],
            wallets: [wallet; USERS],
        };
        Self {
            world,
            users,
            model,
            equity_factor: 10_000,
            total_weusd: collateral + wallet * USERS as i128,
        }
    }

    /// Runs `op` on both sides and requires the same output, or the same refusal.
    /// Returns whether it was one that pays sUSD its gains: an epoch or a trade.
    fn apply(&mut self, op: &Op) -> bool {
        let Self {
            world,
            users,
            model,
            ..
        } = self;
        let vault = &world.vault;
        match *op {
            Op::MintSenior { user, weusd } => {
                let expected = model
                    .positive_wallet(user, weusd)
                    .and_then(|weusd| model.trade(0, |model| model.mint_senior(user, weusd)));
                let actual = vault.try_mint_senior(&users[user], &weusd, &0);
                assert_eq!(actual.ok().map(Result::unwrap), expected);
                if expected.is_some() {
                    assert!(Model::is_covered(model.total_nav(), model.senior_nav));
                }
                expected.is_some()
            }
            Op::RedeemSenior { user, permille } => {
                let Some(shares) = positive(portion(model.senior[user], permille)) else {
                    return false;
                };
                let expected = model.trade(0, |model| model.redeem_senior(user, shares));
                let actual = vault.try_redeem_senior(&users[user], &shares, &users[user], &0);
                assert_eq!(actual.ok().map(Result::unwrap), expected);
                expected.is_some()
            }
            Op::RedeemSeniorAmount { user, permille } => {
                // Of the balance once gains are paid, which may exceed the one shown.
                let settled = model.settled(0);
                let displayed = settled.displayed(settled.senior[user]);
                let Some(amount) = positive(portion(displayed, permille)) else {
                    return false;
                };
                let shares = settled.shares_for(user, amount);
                let expected = model.trade(0, |model| model.redeem_senior(user, shares));
                let actual =
                    vault.try_redeem_senior_amount(&users[user], &amount, &users[user], &0);
                assert_eq!(actual.ok().map(Result::unwrap), expected);
                expected.is_some()
            }
            Op::MintJunior { user, weusd } => {
                let expected = model.positive_wallet(user, weusd).and_then(|weusd| {
                    model.trade(model.usd(weusd), |model| model.mint_junior(user, weusd))
                });
                let actual = vault.try_mint_junior(&users[user], &weusd, &0);
                assert_eq!(actual.ok().map(Result::unwrap), expected);
                expected.is_some()
            }
            Op::RedeemJunior { user, permille } => {
                let Some(xbasket) = positive(portion(model.junior[user], permille)) else {
                    return false;
                };
                let expected = model.trade(0, |model| model.redeem_junior(user, xbasket));
                let actual = vault.try_redeem_junior(&users[user], &xbasket, &users[user], &0);
                assert_eq!(actual.ok().map(Result::unwrap), expected);
                if expected.is_some() {
                    assert!(Model::is_covered(model.total_nav(), model.senior_nav));
                }
                expected.is_some()
            }
            Op::TransferSenior { from, to, permille } => {
                let displayed = model.displayed(model.senior[from]);
                let Some(amount) = positive(portion(displayed, permille)) else {
                    return false;
                };
                let shares = model.shares_for(from, amount);
                vault.transfer(&users[from], &users[to], &amount);
                model.senior[from] -= shares;
                model.senior[to] += shares;
                false
            }
            Op::TransferSeniorShares { from, to, permille } => {
                let Some(shares) = positive(portion(model.senior[from], permille)) else {
                    return false;
                };
                vault.transfer_shares(&users[from], &users[to], &shares);
                model.senior[from] -= shares;
                model.senior[to] += shares;
                false
            }
            Op::TransferJunior { from, to, permille } => {
                let Some(xbasket) = positive(portion(model.junior[from], permille)) else {
                    return false;
                };
                world.xbasket.transfer(&users[from], &users[to], &xbasket);
                model.junior[from] -= xbasket;
                model.junior[to] += xbasket;
                false
            }
            Op::Donate { user, weusd } => {
                let Some(weusd) = model.positive_wallet(user, weusd) else {
                    return false;
                };
                world.weusd.transfer(&users[user], &vault.address, &weusd);
                model.deposit(user, weusd);
                false
            }
            Op::MoveEquities { bps } => {
                let factor = self.equity_factor * (10_000 + i128::from(bps)) / 10_000;
                if !(100..=1_000_000).contains(&factor) {
                    return false;
                }
                self.equity_factor = factor;
                world.move_equities(bps);
                model.eusd = (world.eusd.total_supply(), world.eusd.total_shares());
                false
            }
            Op::SyncEpoch => {
                let preview = vault.preview_sync_epoch();
                let outcome = vault.sync_epoch();
                assert_eq!(outcome, model.sync_epoch());
                assert_eq!(preview.outcome, outcome);
                assert_eq!(preview.senior_nav_usd, model.senior_nav);
                assert_eq!(preview.hwm_rate, model.high_water);
                true
            }
        }
    }

    /// Every ledger matches the model, and nothing was created or lost.
    fn check(&self) -> TrancheState {
        let Self {
            world,
            users,
            model,
            ..
        } = self;
        let vault = &world.vault;
        let state = vault.tranche_state();
        assert_eq!(state.weusd_balance, model.collateral);
        assert_eq!(state.total_nav_usd, model.total_nav());
        assert_eq!(state.senior_nav_usd, model.senior_nav);
        assert_eq!(state.eff_senior_nav_usd, model.senior_worth());
        assert_eq!(state.junior_nav_usd, model.junior_nav());
        assert_eq!(state.total_senior_shares, model.senior_supply());
        assert_eq!(state.total_junior_shares, model.junior_supply());
        assert_eq!(state.hwm_rate, model.high_water);
        assert_eq!(state.current_weusd_rate, model.usd(DOLLAR));

        // Guarded trades have room above the limit, counting what sUSD is yet to be paid.
        let claim = model.senior_nav + model.owed_to_senior(state.current_weusd_rate);
        let has_room =
            BigInt::from(state.total_nav_usd) * 100 > BigInt::from(claim) * LIMIT_PERCENT;
        assert_eq!(state.underlying_status, ValuationStatus::Live);
        assert_eq!(state.redeem_junior_allowed, has_room);
        assert_eq!(state.mint_senior_allowed, has_room && model.senior_nav > 0);
        if has_room && claim > model.senior_nav {
            // All of it can be paid at once, so it never holds up a mint.
            assert_eq!(vault.preview_sync_epoch().senior_nav_usd, claim);
        }

        assert_eq!(
            state.eff_senior_nav_usd + state.junior_nav_usd,
            state.total_nav_usd
        );
        assert_eq!(vault.total_supply(), state.eff_senior_nav_usd);
        assert_eq!(world.weusd.balance(&vault.address), model.collateral);
        assert_eq!(
            model.collateral + model.wallets.iter().sum::<i128>(),
            self.total_weusd
        );

        let mut displayed = model.displayed(model.locked_senior);
        for (user, address) in users.iter().enumerate() {
            let balance = vault.balance(address);
            assert_eq!(balance, model.displayed(model.senior[user]));
            assert_eq!(vault.shares_of(address), model.senior[user]);
            assert_eq!(world.xbasket.balance(address), model.junior[user]);
            assert_eq!(world.weusd.balance(address), model.wallets[user]);
            displayed += balance;
        }
        let holders = USERS as i128 + 1;
        assert!((0..holders).contains(&(state.eff_senior_nav_usd - displayed)));
        state
    }
}

impl Model {
    /// `weusd`, if `user` can pay it.
    fn positive_wallet(&self, user: usize, weusd: i128) -> Option<i128> {
        positive(weusd).filter(|&weusd| weusd <= self.wallets[user])
    }
}

/// Once gains are paid, trades never dilute anyone. Junior NAV per share cannot
/// fall at all, and all sUSD together cannot lose a whole stroop to rounding.
fn assert_no_dilution(before: &Model, after: &Model) {
    let product = |a: i128, b: i128| BigInt::from(a) * b;
    assert!(
        product(after.junior_nav(), before.junior_supply())
            >= product(before.junior_nav(), after.junior_supply())
    );
    assert!(
        product(after.senior_nav + 1, before.senior_supply())
            > product(before.senior_nav, after.senior_supply())
    );
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 48,
        failure_persistence: None,
        ..ProptestConfig::default()
    })]

    #[test]
    fn random_sequences_match_the_reference_model(ops in prop::collection::vec(ops(), 1..32)) {
        let mut harness = Harness::new();
        harness.check();
        for op in &ops {
            let pays_senior = harness.apply(op);
            let state = harness.check();
            if pays_senior {
                // Rounding holds back at most the last step of the rate.
                prop_assert!(state.current_weusd_rate <= state.hwm_rate + 1, "{state:?}");
            }
        }
        // Whatever happened, every sUSD holder can still leave, in full.
        for (user, address) in harness.users.iter().enumerate() {
            let shares = harness.model.senior[user];
            if harness.model.displayed(shares) > 0 {
                let model = &mut harness.model;
                let expected = model.trade(0, |model| model.redeem_senior(user, shares));
                let expected = expected.unwrap();
                let paid = harness.world.vault.redeem_senior_all(address, address, &expected);
                prop_assert_eq!(paid, expected);
            }
        }
        harness.check();
    }

    /// Entering and at once leaving either tranche never returns more USD than
    /// went in, at any price and pool size, even after a donation.
    #[test]
    fn round_trips_never_profit(
        prices in prop::array::uniform2(1i128..1_000 * USD),
        raw in DOLLAR / 10..10 * DOLLAR,
        seed in 1i128..1_000_000_000,
        junior_percent in 200i128..1_000,
        donated in 0i128..1_000 * DOLLAR,
        weusd in prop_oneof![1i128..100_000_000, 1i128..1_000_000 * DOLLAR],
    ) {
        let world = ScriptedWorld::new(prices[0], raw);
        // Enough weUSD for $50 of senior plus `seed`, at the opening price.
        let senior = ceil_div(500_000_001 + seed, raw, prices[0]);
        let junior = senior * junior_percent / 100;
        world.weusd.faucet(&world.admin, &(senior + junior));
        if floor_div(DOLLAR, prices[0], raw) == 0 {
            return Ok(());
        }
        world.vault.initialize(&senior, &junior);
        world.weusd.faucet(&world.vault.address, &(donated + 1));
        world.weusd.set_price(&prices[1], &raw);
        world.vault.sync_epoch();

        let value = |weusd: i128| floor_div(weusd, prices[1], raw);
        let user = world.funded_user(weusd);
        if matches!(world.vault.try_mint_senior(&user, &weusd, &0), Ok(Ok(_))) {
            if let Ok(Ok(paid)) = world.vault.try_redeem_senior_all(&user, &user, &0) {
                prop_assert!(value(paid) <= value(weusd));
            }
        }
        let user = world.funded_user(weusd);
        if let Ok(Ok(xbasket)) = world.vault.try_mint_junior(&user, &weusd, &0) {
            if let Ok(Ok(paid)) = world.vault.try_redeem_junior(&user, &xbasket, &user, &0) {
                prop_assert!(value(paid) <= value(weusd));
            }
        }
    }
}

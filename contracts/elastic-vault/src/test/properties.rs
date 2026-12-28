//! Randomized sequences checked against an independent `BigInt` model.
//!
//! The model restates the vault's share and rounding math from scratch. It shares no code
//! with `math.rs`, so a rounding mistake there cannot hide here.

use num_bigint::BigInt;
use proptest::prelude::*;
use soroban_sdk::Address;
use std::vec::Vec as StdVec;

use super::common::*;
use crate::SyncOutcome;

const USERS: usize = 3;
/// Index of the wrapper in the model's share ledger.
const WRAPPER: usize = USERS;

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

struct Model {
    decimals: StdVec<u32>,
    pool: StdVec<i128>,
    reserved: StdVec<i128>,
    prices: StdVec<i128>,
    frozen: StdVec<bool>,
    locked_seed: i128,
    total_shares: i128,
    /// NAV as of the last mint, redeem or sync.
    nav: i128,
    shares: [i128; USERS + 1],
    weusd: [i128; USERS],
    claims: [StdVec<i128>; USERS],
}

impl Model {
    fn revalue(&mut self) {
        self.nav = (0..self.pool.len())
            .map(|i| floor_div(self.pool[i], self.prices[i], 10i128.pow(self.decimals[i])))
            .sum();
    }

    fn displayed(&self, shares: i128) -> i128 {
        floor_div(shares, self.nav, self.total_shares)
    }

    fn shares_for(&self, holder: usize, amount: i128) -> i128 {
        if amount == self.displayed(self.shares[holder]) {
            self.shares[holder]
        } else {
            ceil_div(amount, self.total_shares, self.nav)
        }
    }

    fn mint(&mut self, user: usize, shares: i128) -> StdVec<i128> {
        let total = self.total_shares;
        let amounts: StdVec<i128> = self
            .pool
            .iter()
            .map(|&quantity| ceil_div(quantity, shares, total))
            .collect();
        for (quantity, amount) in self.pool.iter_mut().zip(&amounts) {
            *quantity += amount;
        }
        self.shares[user] += shares;
        self.total_shares += shares;
        self.revalue();
        amounts
    }

    fn quote_redeem(&self, shares: i128) -> StdVec<i128> {
        self.pool
            .iter()
            .map(|&quantity| floor_div(quantity, shares, self.total_shares))
            .collect()
    }

    fn redeem(&mut self, user: usize, shares: i128) -> StdVec<i128> {
        let amounts = self.quote_redeem(shares);
        for (i, &amount) in amounts.iter().enumerate() {
            self.pool[i] -= amount;
            if self.frozen[i] {
                self.reserved[i] += amount;
                self.claims[user][i] += amount;
            }
        }
        self.shares[user] -= shares;
        self.total_shares -= shares;
        self.revalue();
        amounts
    }
}

#[derive(Clone, Debug)]
enum Op {
    Mint {
        user: usize,
        shares: i128,
    },
    RedeemShares {
        user: usize,
        permille: u32,
    },
    RedeemAmount {
        user: usize,
        permille: u32,
    },
    Transfer {
        from: usize,
        to: usize,
        permille: u32,
    },
    TransferShares {
        from: usize,
        to: usize,
        permille: u32,
    },
    Wrap {
        user: usize,
        permille: u32,
    },
    Unwrap {
        user: usize,
        permille: u32,
    },
    StrayShares {
        user: usize,
        permille: u32,
    },
    Donate {
        asset: usize,
        permille: u32,
    },
    ToggleFreeze {
        asset: usize,
    },
    Claim {
        user: usize,
        asset: usize,
    },
    Sync {
        asset: usize,
        move_bps: i128,
    },
}

const ASSETS: usize = 5;

fn ops() -> impl Strategy<Value = Op> {
    let user = 0..USERS;
    let asset = 0..ASSETS;
    // Weighted towards "everything", where dust and exact-max bugs live.
    let permille = prop_oneof![3 => 1u32..1_000, 2 => Just(1_000u32)];
    let by_user = (user.clone(), permille.clone());
    let between = (user.clone(), user.clone(), permille.clone());
    prop_oneof![
        4 => (user.clone(), 1i128..200 * DOLLAR_OF_SHARES)
            .prop_map(|(user, shares)| Op::Mint { user, shares }),
        2 => by_user.clone().prop_map(|(user, permille)| Op::RedeemShares { user, permille }),
        2 => by_user.clone().prop_map(|(user, permille)| Op::RedeemAmount { user, permille }),
        2 => between.clone()
            .prop_map(|(from, to, permille)| Op::Transfer { from, to, permille }),
        1 => between
            .prop_map(|(from, to, permille)| Op::TransferShares { from, to, permille }),
        2 => by_user.clone().prop_map(|(user, permille)| Op::Wrap { user, permille }),
        2 => by_user.clone().prop_map(|(user, permille)| Op::Unwrap { user, permille }),
        1 => by_user.prop_map(|(user, permille)| Op::StrayShares { user, permille }),
        1 => (asset.clone(), 1u32..3_000)
            .prop_map(|(asset, permille)| Op::Donate { asset, permille }),
        1 => asset.clone().prop_map(|asset| Op::ToggleFreeze { asset }),
        1 => (user, asset.clone()).prop_map(|(user, asset)| Op::Claim { user, asset }),
        // Within every asset's own limit; the breaker has its own tests.
        2 => (asset, -190i128..=190)
            .prop_map(|(asset, move_bps)| Op::Sync { asset, move_bps }),
    ]
}

struct Harness {
    world: World,
    users: StdVec<Address>,
    model: Model,
}

impl Harness {
    /// The demo basket with 6-, 7- and 18-decimal tokens.
    fn new() -> Self {
        let mut specs = demo_basket();
        specs[USDC].decimals = 6;
        specs[USDC].seed = 25_000_000;
        specs[AAPL].decimals = 18;
        specs[AAPL].seed = 100_000_000_000_000_007;
        let world = World::with_basket(specs);
        let users = (0..USERS).map(|_| world.funded_user(1_000_000)).collect();
        let total_shares = world.vault.total_shares();
        let mut model = Model {
            decimals: world.specs.iter().map(|spec| spec.decimals).collect(),
            pool: world.specs.iter().map(|spec| spec.seed).collect(),
            reserved: std::vec![0; ASSETS],
            prices: world.specs.iter().map(|spec| spec.price).collect(),
            frozen: std::vec![false; ASSETS],
            locked_seed: total_shares,
            total_shares,
            nav: 0,
            shares: [0; USERS + 1],
            weusd: [0; USERS],
            claims: core::array::from_fn(|_| std::vec![0; ASSETS]),
        };
        model.revalue();
        Self {
            world,
            users,
            model,
        }
    }

    /// Runs `op` on both sides. Operations the current state cannot satisfy
    /// (redeeming nothing, transferring from an empty account) are skipped.
    fn apply(&mut self, op: Op) {
        let Self {
            world,
            users,
            model,
        } = self;
        let vault = &world.vault;
        let weusd = &world.weusd;
        match op {
            Op::Mint { user, shares } => {
                if model.frozen.contains(&true) {
                    return;
                }
                let paid = vault.mint_shares(&users[user], &shares, &world.no_max());
                assert_eq!(paid.iter().collect::<StdVec<_>>(), model.mint(user, shares));
            }
            Op::RedeemShares { user, permille } => {
                let shares = portion(model.shares[user], permille);
                if model.quote_redeem(shares).iter().all(|&out| out == 0) {
                    return;
                }
                let owed =
                    vault.redeem_shares(&users[user], &shares, &users[user], &world.no_min());
                assert_eq!(
                    owed.iter().collect::<StdVec<_>>(),
                    model.redeem(user, shares)
                );
            }
            Op::RedeemAmount { user, permille } => {
                let amount = portion(model.displayed(model.shares[user]), permille);
                if amount == 0 {
                    return;
                }
                let shares = model.shares_for(user, amount);
                if model.quote_redeem(shares).iter().all(|&out| out == 0) {
                    return;
                }
                let owed =
                    vault.redeem_amount(&users[user], &amount, &users[user], &world.no_min());
                assert_eq!(
                    owed.iter().collect::<StdVec<_>>(),
                    model.redeem(user, shares)
                );
            }
            Op::Transfer { from, to, permille } => {
                let amount = portion(model.displayed(model.shares[from]), permille);
                if amount == 0 {
                    return;
                }
                let shares = model.shares_for(from, amount);
                vault.transfer(&users[from], &users[to], &amount);
                model.shares[from] -= shares;
                model.shares[to] += shares;
            }
            Op::TransferShares { from, to, permille } => {
                let shares = portion(model.shares[from], permille);
                if shares == 0 {
                    return;
                }
                vault.transfer_shares(&users[from], &users[to], &shares);
                model.shares[from] -= shares;
                model.shares[to] += shares;
            }
            Op::Wrap { user, permille } => {
                let shares = portion(model.shares[user], permille);
                if shares == 0 {
                    return;
                }
                weusd.wrap_shares(&users[user], &shares);
                model.shares[user] -= shares;
                model.shares[WRAPPER] += shares;
                model.weusd[user] += shares;
            }
            Op::Unwrap { user, permille } => {
                let shares = portion(model.weusd[user], permille);
                if shares == 0 {
                    return;
                }
                weusd.unwrap(&users[user], &shares);
                model.weusd[user] -= shares;
                model.shares[WRAPPER] -= shares;
                model.shares[user] += shares;
            }
            Op::StrayShares { user, permille } => {
                let shares = portion(model.shares[user], permille);
                if shares == 0 {
                    return;
                }
                vault.transfer_shares(&users[user], &weusd.address, &shares);
                model.shares[user] -= shares;
                model.shares[WRAPPER] += shares;
            }
            Op::Donate { asset, permille } => {
                let amount = portion(model.pool[asset], permille).max(1);
                world.tokens[asset].faucet_mint(&vault.address, &amount);
                model.pool[asset] += amount;
            }
            Op::ToggleFreeze { asset } => {
                model.frozen[asset] = !model.frozen[asset];
                world.tokens[asset].set_fail_transfers(&model.frozen[asset]);
            }
            Op::Claim { user, asset } => {
                let amount = model.claims[user][asset];
                if amount == 0 || model.frozen[asset] {
                    return;
                }
                let token = &world.tokens[asset].address;
                assert_eq!(vault.claim(&users[user], token, &users[user]), amount);
                model.claims[user][asset] = 0;
                model.reserved[asset] -= amount;
            }
            Op::Sync { asset, move_bps } => {
                world.advance(60);
                model.prices[asset] = model.prices[asset] * (10_000 + move_bps) / 10_000;
                for (index, &price) in model.prices.iter().enumerate() {
                    world.set_price(index, price);
                }
                assert_eq!(vault.sync_rebase(), SyncOutcome::Applied);
                model.revalue();
            }
        }
    }

    /// Every ledger matches the model, and section 4.4's invariants hold.
    fn check(&self) {
        let Self {
            world,
            users,
            model,
        } = self;
        let vault = &world.vault;
        let weusd = &world.weusd;

        assert_eq!(vault.total_shares(), model.total_shares);
        assert_eq!(vault.total_supply(), model.nav);
        assert_eq!(
            model.locked_seed + model.shares.iter().sum::<i128>(),
            model.total_shares
        );
        for (user, address) in users.iter().enumerate() {
            assert_eq!(vault.shares_of(address), model.shares[user]);
            assert_eq!(vault.balance(address), model.displayed(model.shares[user]));
            assert_eq!(weusd.balance(address), model.weusd[user]);
        }

        let wrapped: i128 = model.weusd.iter().sum();
        assert_eq!(weusd.total_supply(), wrapped);
        assert_eq!(vault.shares_of(&weusd.address), model.shares[WRAPPER]);
        assert!(model.shares[WRAPPER] >= wrapped);
        assert_eq!(weusd.total_assets(), model.displayed(wrapped));

        for (asset, state) in vault.basket_state().iter().enumerate() {
            assert_eq!(state.pool_balance, model.pool[asset]);
            assert_eq!(state.reserved_claims, model.reserved[asset]);
            let claims: i128 = users
                .iter()
                .map(|user| vault.claim_of(user, &state.token))
                .sum();
            assert_eq!(claims, state.reserved_claims);
            let custody = world.tokens[asset].balance(&vault.address);
            assert_eq!(custody, model.pool[asset] + model.reserved[asset]);
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 48,
        failure_persistence: None,
        ..ProptestConfig::default()
    })]

    #[test]
    fn random_sequences_match_the_reference_model(ops in prop::collection::vec(ops(), 1..24)) {
        let mut harness = Harness::new();
        harness.check();
        for op in ops {
            harness.apply(op);
            harness.check();
        }
    }

    /// Minting and at once redeeming returns `o_i <= a_i`, short by at most one
    /// raw unit, for any pool sizes, prices and share count.
    #[test]
    fn round_trips_conserve_every_asset(
        whole_tokens in prop::array::uniform5(1i128..1_000_000_000),
        dust in prop::array::uniform5(0i128..1_000_000),
        decimals in prop::array::uniform5(6u32..=18),
        prices in prop::array::uniform5(100 * USD..100_000 * USD),
        shares in prop_oneof![1i128..1_000_000, 1i128..1_000_000 * DOLLAR_OF_SHARES],
    ) {
        let mut specs = demo_basket();
        for (i, spec) in specs.iter_mut().enumerate() {
            spec.decimals = decimals[i];
            spec.seed = whole_tokens[i] * 10i128.pow(decimals[i]) + dust[i];
            spec.price = prices[i];
        }
        let world = World::with_basket(specs);
        let user = world.user();
        let paid = world.vault.preview_mint_shares(&shares);
        for (token, amount) in world.tokens.iter().zip(paid.iter()) {
            token.faucet_mint(&user, &amount);
        }
        prop_assert_eq!(&world.vault.mint_shares(&user, &shares, &paid), &paid);

        let owed = world.vault.preview_redeem_shares(&shares);
        for (owed, paid) in owed.iter().zip(paid.iter()) {
            prop_assert!((0..=1).contains(&(paid - owed)));
        }
        if owed.iter().any(|amount| amount > 0) {
            world.vault.redeem_all(&user, &user, &owed);
            prop_assert_eq!(
                world.holdings(&user),
                owed.iter().collect::<StdVec<_>>()
            );
            world.assert_consistent();
        }
    }
}

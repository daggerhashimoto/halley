use soroban_sdk::{contract, contractimpl, contracttype, token::TokenClient, Address, Env, U256};

use crate::{cp_amount_in, cp_amount_out, extend_instance};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OracleHints {
    pub checkpoint: u32,
    pub checkpoint_min: u32,
    pub slot: u128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SwapResult {
    pub amount0: i128,
    pub amount1: i128,
    pub liquidity: u128,
    pub sqrt_price_x96: U256,
    pub tick: i32,
}

#[contracttype]
#[derive(Clone)]
enum SushiKey {
    Token0,
    Token1,
    FeeBps,
}

#[contract]
pub struct MockSushiV3Pool;

#[contractimpl]
impl MockSushiV3Pool {
    pub fn __constructor(env: Env, token0: Address, token1: Address, fee_bps: u32) {
        env.storage().instance().set(&SushiKey::Token0, &token0);
        env.storage().instance().set(&SushiKey::Token1, &token1);
        env.storage().instance().set(&SushiKey::FeeBps, &fee_bps);
        extend_instance(&env);
    }

    pub fn token0(env: Env) -> Address {
        env.storage().instance().get(&SushiKey::Token0).unwrap()
    }

    pub fn token1(env: Env) -> Address {
        env.storage().instance().get(&SushiKey::Token1).unwrap()
    }

    pub fn fee(env: Env) -> u32 {
        env.storage().instance().get(&SushiKey::FeeBps).unwrap()
    }

    pub fn get_oracle_hints(env: Env) -> OracleHints {
        OracleHints {
            checkpoint: 17,
            checkpoint_min: 0,
            slot: u128::from(env.ledger().sequence()),
        }
    }

    pub fn quote_exact_output(
        env: Env,
        zero_for_one: bool,
        amount_out: i128,
        _sqrt_price_limit_x96: U256,
    ) -> SwapResult {
        assert!(amount_out > 0, "amount_out must be positive");
        let (r0, r1, fee) = reserves(&env);
        let (res_in, res_out) = if zero_for_one { (r0, r1) } else { (r1, r0) };
        let amt_in = cp_amount_in(&env, res_in, res_out, amount_out as u128, fee) as i128;
        let (amount0, amount1) = if zero_for_one {
            (amt_in, -amount_out)
        } else {
            (-amount_out, amt_in)
        };
        SwapResult {
            amount0,
            amount1,
            liquidity: 1_000_000,
            sqrt_price_x96: U256::from_u128(&env, 1u128 << 96),
            tick: 0,
        }
    }

    pub fn quote_exact_input(
        env: Env,
        zero_for_one: bool,
        amount_in: i128,
        _sqrt_price_limit_x96: U256,
    ) -> SwapResult {
        assert!(amount_in > 0, "amount_in must be positive");
        let (r0, r1, fee) = reserves(&env);
        let (res_in, res_out) = if zero_for_one { (r0, r1) } else { (r1, r0) };
        let amt_out = cp_amount_out(&env, res_in, res_out, amount_in as u128, fee) as i128;
        let (amount0, amount1) = if zero_for_one {
            (amount_in, -amt_out)
        } else {
            (-amt_out, amount_in)
        };
        SwapResult {
            amount0,
            amount1,
            liquidity: 1_000_000,
            sqrt_price_x96: U256::from_u128(&env, 1u128 << 96),
            tick: 0,
        }
    }

    pub fn swap(
        env: Env,
        sender: Address,
        recipient: Address,
        zero_for_one: bool,
        amount_specified: i128,
        _sqrt_price_limit_x96: U256,
        hints: OracleHints,
    ) -> SwapResult {
        sender.require_auth();
        assert_eq!(
            hints.slot,
            u128::from(env.ledger().sequence()),
            "stale oracle hints"
        );
        let t0 = Self::token0(env.clone());
        let t1 = Self::token1(env.clone());
        let (in_tok, out_tok) = if zero_for_one { (&t0, &t1) } else { (&t1, &t0) };
        let (r0, r1, fee) = reserves(&env);
        let (res_in, res_out) = if zero_for_one { (r0, r1) } else { (r1, r0) };

        let (amt_in, amt_out) = if amount_specified < 0 {
            let want_out = (-amount_specified) as u128;
            let need_in = cp_amount_in(&env, res_in, res_out, want_out, fee) as i128;
            (need_in, want_out as i128)
        } else {
            assert!(amount_specified > 0, "zero amount_specified");
            let give_in = amount_specified as u128;
            let get_out = cp_amount_out(&env, res_in, res_out, give_in, fee) as i128;
            (give_in as i128, get_out)
        };

        let pool = env.current_contract_address();
        TokenClient::new(&env, in_tok).transfer(&sender, &pool, &amt_in);
        TokenClient::new(&env, out_tok).transfer(&pool, &recipient, &amt_out);
        extend_instance(&env);

        let (amount0, amount1) = if zero_for_one {
            (amt_in, -amt_out)
        } else {
            (-amt_out, amt_in)
        };
        SwapResult {
            amount0,
            amount1,
            liquidity: 1_000_000,
            sqrt_price_x96: U256::from_u128(&env, 1u128 << 96),
            tick: 0,
        }
    }
}

fn reserves(env: &Env) -> (u128, u128, u32) {
    let pool = env.current_contract_address();
    let t0: Address = env.storage().instance().get(&SushiKey::Token0).unwrap();
    let t1: Address = env.storage().instance().get(&SushiKey::Token1).unwrap();
    let fee: u32 = env.storage().instance().get(&SushiKey::FeeBps).unwrap();
    let r0 = TokenClient::new(env, &t0).balance(&pool) as u128;
    let r1 = TokenClient::new(env, &t1).balance(&pool) as u128;
    (r0, r1, fee)
}

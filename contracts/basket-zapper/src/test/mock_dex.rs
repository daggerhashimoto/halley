//! Faithful Soroban mock implementations of the live Stellar Mainnet pools:
//!
//! * [`MockSushiV3Pool`]: matches `CD7ZJUQE...3U3T5` / `CDMJRRH5...BVCT`
//!   (`token0`, `token1`, `get_oracle_hints`, `quote_exact_output`,
//!   `quote_exact_input`, `swap` pulling exact input from `sender`).
//! * [`MockAquariusPool`]: matches `CCKGQSQG...L2AD` (`get_tokens`,
//!   `estimate_swap`, `estimate_swap_strict_receive`, `swap`, and
//!   `swap_strict_receive` pulling `in_max` upfront and refunding change).

use soroban_sdk::{
    contract, contractimpl, contracttype, token::TokenClient, vec, Address, Env, Vec, U256,
};

use crate::interfaces::{OracleHints, SwapResult};

// ---- Constant-product U256 math (safe for 18-dec tokens × 7-dec USDC) ----

const BPS_DENOM: u128 = 10_000;

fn mul_u256(env: &Env, a: u128, b: u128) -> U256 {
    U256::from_u128(env, a).mul(&U256::from_u128(env, b))
}

/// Exact-in constant product with `fee_bps` fee taken from input.
fn cp_amount_out(env: &Env, res_in: u128, res_out: u128, amt_in: u128, fee_bps: u32) -> u128 {
    assert!(
        amt_in > 0 && res_in > 0 && res_out > 0,
        "empty pool or zero"
    );
    let eff_in = mul_u256(env, amt_in, BPS_DENOM - u128::from(fee_bps));
    let num = eff_in.mul(&U256::from_u128(env, res_out));
    let den = mul_u256(env, res_in, BPS_DENOM).add(&eff_in);
    num.div(&den).to_u128().expect("amount_out fits u128")
}

/// Exact-out constant product with `fee_bps` fee (rounded up so k never drops).
fn cp_amount_in(env: &Env, res_in: u128, res_out: u128, amt_out: u128, fee_bps: u32) -> u128 {
    assert!(
        amt_out > 0 && amt_out < res_out && res_in > 0,
        "bad exact_out"
    );
    let num = mul_u256(env, res_in, amt_out).mul(&U256::from_u128(env, BPS_DENOM));
    let den = mul_u256(env, res_out - amt_out, BPS_DENOM - u128::from(fee_bps));
    let q = num.div(&den).to_u128().expect("amount_in fits u128");
    q + 1
}

// ============================================================================
// MockSushiV3Pool
// ============================================================================

#[contracttype]
#[derive(Clone)]
enum SushiKey {
    Token0,
    Token1,
    FeeBps,
    PartialFill,
}

#[contract]
pub struct MockSushiV3Pool;

#[contractimpl]
impl MockSushiV3Pool {
    pub fn __constructor(env: Env, token0: Address, token1: Address, fee_bps: u32) {
        env.storage().instance().set(&SushiKey::Token0, &token0);
        env.storage().instance().set(&SushiKey::Token1, &token1);
        env.storage().instance().set(&SushiKey::FeeBps, &fee_bps);
        env.storage().instance().set(&SushiKey::PartialFill, &false);
    }

    pub fn set_partial_fill(env: Env, enabled: bool) {
        env.storage()
            .instance()
            .set(&SushiKey::PartialFill, &enabled);
    }

    pub fn token0(env: Env) -> Address {
        env.storage().instance().get(&SushiKey::Token0).unwrap()
    }

    pub fn token1(env: Env) -> Address {
        env.storage().instance().get(&SushiKey::Token1).unwrap()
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
        let (r0, r1, fee) = sushi_reserves(&env);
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
        let (r0, r1, fee) = sushi_reserves(&env);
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
        let (r0, r1, fee) = sushi_reserves(&env);
        let (res_in, res_out) = if zero_for_one { (r0, r1) } else { (r1, r0) };
        let partial: bool = env
            .storage()
            .instance()
            .get(&SushiKey::PartialFill)
            .unwrap_or(false);

        let (amt_in, amt_out) = if amount_specified < 0 {
            let mut want_out = (-amount_specified) as u128;
            if partial && want_out > 1 {
                want_out -= 1;
            }
            let need_in = cp_amount_in(&env, res_in, res_out, want_out, fee) as i128;
            (need_in, want_out as i128)
        } else {
            assert!(amount_specified > 0, "zero amount_specified");
            let mut give_in = amount_specified as u128;
            if partial && give_in > 1 {
                give_in -= 1;
            }
            let get_out = cp_amount_out(&env, res_in, res_out, give_in, fee) as i128;
            (give_in as i128, get_out)
        };

        let pool = env.current_contract_address();
        TokenClient::new(&env, in_tok).transfer(&sender, &pool, &amt_in);
        TokenClient::new(&env, out_tok).transfer(&pool, &recipient, &amt_out);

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

fn sushi_reserves(env: &Env) -> (u128, u128, u32) {
    let pool = env.current_contract_address();
    let t0: Address = env.storage().instance().get(&SushiKey::Token0).unwrap();
    let t1: Address = env.storage().instance().get(&SushiKey::Token1).unwrap();
    let fee: u32 = env.storage().instance().get(&SushiKey::FeeBps).unwrap();
    let r0 = TokenClient::new(env, &t0).balance(&pool) as u128;
    let r1 = TokenClient::new(env, &t1).balance(&pool) as u128;
    (r0, r1, fee)
}

// ============================================================================
// MockAquariusPool
// ============================================================================

#[contracttype]
#[derive(Clone)]
enum AquaKey {
    Tokens,
    FeeBps,
}

#[contract]
pub struct MockAquariusPool;

#[contractimpl]
impl MockAquariusPool {
    pub fn __constructor(env: Env, token0: Address, token1: Address, fee_bps: u32) {
        env.storage()
            .instance()
            .set(&AquaKey::Tokens, &vec![&env, token0, token1]);
        env.storage().instance().set(&AquaKey::FeeBps, &fee_bps);
    }

    pub fn get_tokens(env: Env) -> Vec<Address> {
        env.storage().instance().get(&AquaKey::Tokens).unwrap()
    }

    pub fn estimate_swap(env: Env, in_idx: u32, out_idx: u32, in_amount: u128) -> u128 {
        let (_, _, res_in, res_out, fee) = aqua_pair(&env, in_idx, out_idx);
        cp_amount_out(&env, res_in, res_out, in_amount, fee)
    }

    pub fn estimate_swap_strict_receive(
        env: Env,
        in_idx: u32,
        out_idx: u32,
        out_amount: u128,
    ) -> u128 {
        let (_, _, res_in, res_out, fee) = aqua_pair(&env, in_idx, out_idx);
        cp_amount_in(&env, res_in, res_out, out_amount, fee)
    }

    pub fn swap(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        in_amount: u128,
        out_min: u128,
    ) -> u128 {
        user.require_auth();
        let (in_tok, out_tok, res_in, res_out, fee) = aqua_pair(&env, in_idx, out_idx);
        let out_amount = cp_amount_out(&env, res_in, res_out, in_amount, fee);
        assert!(out_amount >= out_min, "OutMinNotSatisfied");

        let pool = env.current_contract_address();
        TokenClient::new(&env, &in_tok).transfer(&user, &pool, &(in_amount as i128));
        TokenClient::new(&env, &out_tok).transfer(&pool, &user, &(out_amount as i128));
        out_amount
    }

    /// Pulls `in_max` upfront and refunds `in_max - actual_in`, matching live
    /// Mainnet Aquarius `CCKGQSQG...L2AD`.
    pub fn swap_strict_receive(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        out_amount: u128,
        in_max: u128,
    ) -> u128 {
        user.require_auth();
        let (in_tok, out_tok, res_in, res_out, fee) = aqua_pair(&env, in_idx, out_idx);
        let actual_in = cp_amount_in(&env, res_in, res_out, out_amount, fee);
        assert!(actual_in <= in_max, "InMaxNotSatisfied");

        let pool = env.current_contract_address();
        let in_client = TokenClient::new(&env, &in_tok);
        in_client.transfer(&user, &pool, &(in_max as i128));
        let refund = in_max - actual_in;
        if refund > 0 {
            in_client.transfer(&pool, &user, &(refund as i128));
        }
        TokenClient::new(&env, &out_tok).transfer(&pool, &user, &(out_amount as i128));
        actual_in
    }
}

fn aqua_pair(env: &Env, in_idx: u32, out_idx: u32) -> (Address, Address, u128, u128, u32) {
    assert_ne!(in_idx, out_idx, "same token");
    let tokens: Vec<Address> = env.storage().instance().get(&AquaKey::Tokens).unwrap();
    let fee: u32 = env.storage().instance().get(&AquaKey::FeeBps).unwrap();
    let in_tok = tokens.get(in_idx).expect("in_idx");
    let out_tok = tokens.get(out_idx).expect("out_idx");
    let pool = env.current_contract_address();
    let res_in = TokenClient::new(env, &in_tok).balance(&pool) as u128;
    let res_out = TokenClient::new(env, &out_tok).balance(&pool) as u128;
    (in_tok, out_tok, res_in, res_out, fee)
}

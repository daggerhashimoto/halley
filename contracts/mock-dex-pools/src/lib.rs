#![no_std]
//! Testnet-only constant-product mock pools implementing the exact live Stellar
//! Mainnet ABIs of SushiSwap V3 (`CD7ZJUQE...3U3T5`) and Aquarius (`CCKGQSQG...L2AD`).
//! None of this belongs on Mainnet.

#[cfg(all(
    target_family = "wasm",
    any(
        all(feature = "sushi", feature = "aquarius"),
        not(any(feature = "sushi", feature = "aquarius")),
    )
))]
compile_error!(
    "a WASM build needs exactly one of the features `sushi` or `aquarius` \
     (see `make build-wasm`)"
);

use soroban_sdk::{Env, U256};

#[cfg(any(feature = "aquarius", not(target_family = "wasm")))]
pub mod aquarius;
#[cfg(any(feature = "sushi", not(target_family = "wasm")))]
pub mod sushi;

const DAY_IN_LEDGERS: u32 = 17_280;
const EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const EXTEND_THRESHOLD: u32 = EXTEND_TO - DAY_IN_LEDGERS;
const BPS_DENOM: u128 = 10_000;

pub(crate) fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(EXTEND_THRESHOLD, EXTEND_TO);
}

fn mul_u256(env: &Env, a: u128, b: u128) -> U256 {
    U256::from_u128(env, a).mul(&U256::from_u128(env, b))
}

/// Exact-in constant product with `fee_bps` taken from input.
pub(crate) fn cp_amount_out(
    env: &Env,
    res_in: u128,
    res_out: u128,
    amt_in: u128,
    fee_bps: u32,
) -> u128 {
    assert!(
        amt_in > 0 && res_in > 0 && res_out > 0,
        "empty pool or zero"
    );
    let eff_in = mul_u256(env, amt_in, BPS_DENOM - u128::from(fee_bps));
    let num = eff_in.mul(&U256::from_u128(env, res_out));
    let den = mul_u256(env, res_in, BPS_DENOM).add(&eff_in);
    num.div(&den).to_u128().expect("amount_out fits u128")
}

/// Exact-out constant product with `fee_bps` (rounded up so invariant `k` never drops).
pub(crate) fn cp_amount_in(
    env: &Env,
    res_in: u128,
    res_out: u128,
    amt_out: u128,
    fee_bps: u32,
) -> u128 {
    assert!(
        amt_out > 0 && amt_out < res_out && res_in > 0,
        "bad exact_out"
    );
    let num = mul_u256(env, res_in, amt_out).mul(&U256::from_u128(env, BPS_DENOM));
    let den = mul_u256(env, res_out - amt_out, BPS_DENOM - u128::from(fee_bps));
    let q = num.div(&den).to_u128().expect("amount_in fits u128");
    q + 1
}
